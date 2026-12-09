import {lex,parse,preprocess} from "../../../src/compiler.js";
import {compile} from "../../../src/codegen.js";
import {Module,VT} from "../../../src/wasm/emitter.js";
import {readFileSync} from "node:fs";

//Block locals 0, 1, 2 hold the ALU operands and result. Locals 45..47
//carry the width mask, sign-bit position and incoming carry for flag math.
const bindings={X86Div:[6,1,0,45,46,2,1],MulHigh:[0,1,47],X86MulFlags:[2,1,46,45],X86ZSP:[2,45,46],
  X86AddBits:[0,1,2,45,46,47],X86SubBits:[0,1,2,45,46,47],
  X86ShiftValue:[0,47,46,45,1],X86ShiftCarry:[0,2,47,46],X86ShiftOverflow:[0,2,46,1],
  X86EvenCond:[45],X86AluValue:[0,1,45,6],
  FCompare:[5,36],FTestBits:[2],FIntBits:[36,5,45,46],
  FIntRound:[36,0],FArith:[36,5]};
const scratch=48;

function Fragment(fn,params,firstOutput,calls) {
  const body=fn.body.bytes,code=[],nlocal=fn.locals.reduce((n,l)=>n+l.count,0);
  const type=fn.results[0],tail=type===0x7c?[0x44,0,0,0,0,0,0,0,0]:[0x42,0];
  if(fn.params.length!==params.length||(type!==0x7e&&type!==0x7c)||
      fn.params.some((t,i)=>t!==(params[i]===5||params[i]===36?0x7c:0x7e))||
      fn.locals.some(l=>l.vt!==0x7e)||scratch+nlocal>128)
    throw Error(fn.name+" requires matching block operands and integer scratch locals");
  let depth=0,early=false;
  for(let i=0;i<body.length;) {
    const op=body[i++];
    if(op===0x0f) {
      if(!depth && body.length===i+tail.length && tail.every((b,n)=>body[i+n]===b))
        return {code:early?[0x02,type,...code,0x0b]:code,nlocal};
      //An inlined return leaves its result on the enclosing block's stack.
      code.push(0x0c,depth);early=true;continue;
    }
    code.push(op);
    if(op>=0x20&&op<=0x22) {
      const local=body[i++];
      if(local>=params.length+nlocal||local<firstOutput&&op!==0x20)
        throw Error(fn.name+" writes a borrowed operand or addresses an unknown local");
      code.push(local<params.length?params[local]:scratch+local-params.length);
    } else if(op===0x10) {
      const callee=calls[body[i++]];
      if(callee===undefined||callee<0||callee>=128) throw Error(fn.name+" calls a non-arithmetic import");
      code.push(callee);
    } else if(op>=0x02&&op<=0x04) {
      const type=body[i++];
      if(![0x40,0x7e,0x7f,0x7c].includes(type)) throw Error(fn.name+" has an invalid block result");
      code.push(type);depth++;
    } else if(op===0x0b) {
      if(--depth<0) throw Error(fn.name+" closed a block outside its body");
    } else if(op===0x0e) {
      const n=body[i++]; //Structured switches here have fewer than 128 arms and labels.
      const labels=body.slice(i,i+n+1);
      if(n>=128||labels.length!==n+1||labels.some(label=>label>=128||label>=depth))
        throw Error(fn.name+" has an unsupported switch label");
      code.push(n,...labels);i+=n+1;
    } else if(op===0x44) {
      code.push(...body.slice(i,i+8));i+=8;
    } else if(op===0x42||op===0x41||op===0x0c||op===0x0d) {
      let byte;
      do {byte=body[i++];code.push(byte);} while(byte&128);
    } else if(op!==0x05&&op!==0x0b&&op!==0x1a&&op!==0x1b&&!(0x45<=op&&op<=0xc4))
      throw Error(fn.name+" is not a pure arithmetic expression (opcode "+op+")");
  }
  throw Error(fn.name+" must end with one return");
}

// A decoded opcode selects one return arm of a HolyC switch. Compile that
// arm with the original parameter types, so hot blocks contain no dispatcher.
function Arms(fn) {
  const [select,fallback]=fn.body.stmts;
  if(select.kind!=="Switch") return [fn];
  if(select.disc.name!==fn.params[0].name||fn.body.stmts.length!==2||fallback.kind!=="Return")
    throw Error(fn.name+" must switch on its first parameter");
  const arms=[],labels=[],arm=(label,stmt)=>({...fn,name:fn.name+"_"+label,
    params:fn.params.slice(1),body:{...fn.body,stmts:[stmt]}});
  for(const item of select.items) {
    if(item.type==="case"&&item.lo?.kind==="IntLit"&&!item.hi) labels.push(Number(item.lo.value));
    else if(item.type==="stmt"&&item.stmt.kind==="Return"&&labels.length) {
      for(const label of labels.splice(0)) arms[label]=arm(label,item.stmt);
    } else throw Error(fn.name+" requires literal cases ending in a return");
  }
  if(!arms.length||labels.length)
    throw Error(fn.name+" is missing an opcode");
  //The slot after the last case holds the default (e.g. reverse x87 divide).
  arms.push(arm(arms.length,fallback));
  return Array.from(arms,(fn,i)=>fn??arm(i,fallback));
}

//A scalar output is assigned exactly once at the end, so the block can
//receive its value directly in a local instead of allocating a stack slot.
function LocalOutputs(fn) {
  const first=fn.params.findIndex(p=>p.type.kind==="ptr");
  if(first<0) return fn.params.length;
  const stmts=fn.body.stmts;
  for(let i=first;i<fn.params.length;i++) {
    const param=fn.params[i],index=stmts.length-1-fn.params.length+i,expr=stmts[index]?.expr;
    if(param.type.kind!=="ptr"||expr?.kind!=="Assign"||expr.op!=="="||
        expr.target.op!=="*"||expr.target.operand?.name!==param.name)
      throw Error(fn.name+" must finish by assigning each scalar output");
    param.type=param.type.to;
    expr.target=expr.target.operand;
  }
  return first;
}

export function JitFragments(root) {
  const filename="X86Math.HC",src=[filename,"X86Float.HC"].map(n=>readFileSync(new URL(n,root),"utf8")).join("\n"),
    runtime=new URL("../../../Kernel/RuntimeA.HC",import.meta.url),
    wrappers=parse(preprocess(lex(readFileSync(runtime,"latin1"),"RuntimeA.HC")),"RuntimeA.HC").decls,
    defines={};
  for (const fn of wrappers) {
    const stmt=fn.body?.stmts;
    if(stmt?.length===1&&stmt[0].kind==="Return"&&stmt[0].expr?.kind==="Call") {
      const call=stmt[0].expr;
      if(call.callee.name?.startsWith("__")&&fn.params.length===1&&call.args.length===1&&
          call.args[0].name===fn.params[0].name) defines[fn.name]=call.callee.name;
    }
  }
  const program=parse(preprocess(lex(src,filename),{filename,defines}),filename),
    groups=[],outputs=new Map(),
    blockImports=parse(lex(readFileSync(new URL("JitLink.HH",root),"latin1"),"JitLink.HH"),"JitLink.HH").decls
      .filter(fn=>fn.storage.includes("import")),
    decls=blockImports.filter(fn=>fn.name==="X86DivHigh");
  for(const fn of program.decls) {
    if(!Object.hasOwn(bindings,fn.name)) continue;
    const arms=Arms(fn);
    groups.push({name:fn.name,arms});
    for(const arm of arms) {
      outputs.set(arm.name,{params:bindings[fn.name],firstOutput:LocalOutputs(arm)});
      decls.push(arm);
    }
  }
  const result=compile({...program,decls,items:decls},{noPrelude:true,lenient:false,
    exports:[...outputs.keys()],onLinkedFunction(fn) {
      const out=outputs.get(fn.name);
      if(out) out.fn=fn;
    }});
  if(result.warnings.length||groups.length!==Object.keys(bindings).length)
    throw Error("Incomplete HolyC JIT expressions: "+result.warnings.join("\n"));
  const calls=WebAssembly.Module.imports(new WebAssembly.Module(result.bytes)).filter(i=>i.kind==="function")
    .map(i=>blockImports.findIndex(d=>d.name===i.name));
  let locals=0,source="";
  for(const {name,arms} of groups) {
    const code=[],offsets=[0],symbol="jit_expr_"+name;
    for(const arm of arms) {
      const bind=outputs.get(arm.name),out=Fragment(bind.fn,bind.params,bind.firstOutput,calls);
      code.push(...out.code);locals=Math.max(locals,out.nlocal);offsets.push(code.length);
    }
    if(arms.length>1) source+="I64 "+symbol+"_off["+offsets.length+"]={"+offsets.join(",")+"};\n";
    else source+="#define "+symbol+"_SIZE "+code.length+"\n";
    source+="U8 "+symbol+"["+code.length+"]={"+code.join(",")+"};\n";
  }
  return "#define JIT_FIRST_LOCAL "+(scratch+locals)+"\n"+source;
}


function BlockHeader(source,filename) {
  const {decls}=parse(lex(source,filename),filename);
  function integer(type) {
    if (type.kind==="int" && (type.bits===32 || type.bits===64)) return VT["i"+type.bits];
    throw Error("Unsupported raw WebAssembly signature in "+filename);
  }
  return [false,true].map(shared=>{
    const module=new Module(),symbols=[];
    module.importMemory("env","mem",1,shared?8192:undefined,shared);
    for (const fn of decls) {
      const params=fn.params.map(p=>integer(p.type)),result=fn.retType.kind==="void"?[]:[integer(fn.retType)];
      if (fn.storage.includes("import")) {
        const index=module.importFunc("env",fn.name,params,result);
        if (!shared) symbols.push("#define JIT_CALL_"+fn.name+" "+index);
      } else if (fn.storage.includes("extern")) {
        module.exportFunc(fn.name,module.func(params,result,fn.name).index);
      } else throw Error("Expected an import or export declaration in "+filename);
    }
    const bytes=module.emit({headerOnly:true}),name=shared?"jit_head_shared":"jit_head";
    return [...symbols,"U8 "+name+"["+bytes.length+"]={"+bytes.join(",")+"};"].join("\n");
  }).join("\n");
}

export function JitInclude(root,name) {
  if (name==="X86Math") return JitFragments(root);
  const read=path=>readFileSync(new URL(path.includes(".")?path:path+".HC",root),"latin1"),
    source=read(name);
  if (name==="JitLink.HH") return BlockHeader(source,name);
  if (name!=="JitChain") return source;
  //Each entry can follow its table layout without testing the mode for every block.
  const filename="JitChain.HC",entries=[];
  let common;
  for (const layout of ["Legacy","Packed","Private"]) for (const render of [false,true]) {
    const defines={["JIT_"+layout.toUpperCase()]:"1"};
    if (render) defines.JIT_RENDER="1";
    const program=parse(preprocess(lex(source,filename),{filename,defines,includeResolver:read}),filename),
      run=program.decls.find(d=>d.name==="JitChainRun");
    common??=program.decls.filter(d=>d!==run);
    entries.push({...run,name:"Jit"+layout+(render?"Render":"")});
  }
  const decls=[...common,...entries];
  return [false,true].map(shared=>{
    const {bytes,warnings}=compile({kind:"Program",decls,items:decls},{noPrelude:true,lenient:false,
      memory:{imported:true,initial:1,maximum:shared?8192:null,shared},tableMinimum:262144,
      exports:["JitChainForget",...entries.map(fn=>fn.name)]});
    if (warnings.length) throw Error(warnings.join("\n"));
    return "U8 jit_chain"+(shared?"_shared":"")+"["+bytes.length+"]={"+bytes.join(",")+"};";
  }).join("\n");
}
