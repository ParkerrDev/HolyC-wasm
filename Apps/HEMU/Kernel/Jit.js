const url=new URL("./JitCore.wasm",import.meta.url),module=typeof process!="undefined" && process.versions?.node?
  new WebAssembly.Module(await (await import("node:fs/promises")).readFile(url)):
  await WebAssembly.compileStreaming(fetch(url));

let core,config,input,output,memory,bytes,guestBase,saved,read,write,table,dispatch,forget,render;
const blocks=new Map(),chainModules=[],noRender=()=>0n;

function Core()
{
  if (core) return;
  core=new WebAssembly.Instance(module,{env:{
    __rt_init_failed:function () {throw Error("HolyC JIT initialization failed");}
  }}).exports;
  core.__main();
  config=new DataView(core.memory.buffer,Number(core.JitConfig()),24*8);
  input=new Uint8Array(core.memory.buffer,Number(core.JitInput()),8192);
  output=Number(core.JitOutput());saved=new Uint8Array(core.memory.buffer,output,8192);
}

function GetConfig(i) {return config.getBigInt64(i*8,true);}
function SetConfig(i,...values) {
  for (const value of values) config.setBigInt64(i++*8,BigInt(value),true);
}
function Clear(view) {
  new Uint8Array(view.buffer,view.byteOffset,view.byteLength).fill(0);
}

function GuestBytes()
{
  if (bytes?.buffer!==memory.buffer) {
    bytes=new Uint8Array(memory.buffer);
  }
  return bytes;
}

export function jitImports(getExports)
{
  return {
    __jit_state(reg,flags,pc) {
      const ex=getExports();
      jitState(reg,flags,pc,ex.RamBase?.()??ex.GuestInfo(18n),ex.memory,ex.RdMem,ex.WrMem);
      return 1n;
    },
    __jit_compile:pc=>BigInt(jitCompile(Number(pc))),
    __jit_run:pc=>BigInt(jitRun(Number(pc))),
    __jit_dispatch:Dispatch,
    __jit_x87:jitX87,
    __jit_slots:(slots,fast,gate)=>SetChain(slots,0n,fast,gate,getExports().RenderTry),
    __jit_chain:(pcs,counts,fast=0,gate=0)=>
      jitChain(pcs,counts,fast,gate,getExports().RenderTry),
    __jit_seg:jitSeg
  };
}

export function jitState(reg,flags,pc,base,mem,rd,wr)
{
  Core();jitReset();Clear(config);
  SetConfig(0,reg,flags,pc,base);
  SetConfig(13,typeof SharedArrayBuffer!=="undefined" &&
    mem.buffer instanceof SharedArrayBuffer);
  memory=mem;guestBase=Number(base);GuestBytes();read=rd;write=wr;
  table=dispatch=forget=render=null;
}

export function jitSeg(fs=0,gs=0,tsc=0,cw=0,xlo=0,xhi=0)
{
  Core();SetConfig(4,fs,gs,tsc,cw,xlo,xhi);
}

export function jitX87(fpr=0,fsp=0,sw=0)
{
  Core();SetConfig(10,fpr,fsp,sw);
}

export function jitReset()
{
  table=dispatch=null;
  blocks.clear();core?.JitReset();
}

export function jitInspect(pc)
{
  const block=blocks.get(pc);
  return {cached:!!block,failed:!!block&&!block.fn,
    ninstr:block?block.ninstr:-1,slotRip:core?Number(core.JitSlotRip(BigInt(pc))):-1};
}

function Compiled(length)
{
  return new WebAssembly.Module(new Uint8Array(core.memory.buffer,output,Number(length)));
}

function Install(module)
{
  return new WebAssembly.Instance(module,
    {env:{mem:memory,RdMem:read,WrMem:write,CodeChanged:CodeChanged,
      RenderTry:render||noRender,JitBlockCnt:core.JitBlockCnt,BlockBind:core.JitBlockBind,X86DivHigh:core.X86DivHigh}}).exports;
}

export function jitChain(pcs,counts,fast=0,gate=0,renderTry=null)
{
  SetChain(pcs&&counts?pcs:0n,pcs&&counts?counts:0n,fast,gate,renderTry);
}

function SetChain(pcs,counts,fast,gate,renderTry)
{
  Core();render=renderTry;SetConfig(14,pcs,counts,fast,gate,!!(fast&&gate&&render));
  SetDispatcher();
}

function SetDispatcher(privateSlots=false)
{
  table=dispatch=null;
  if (!GetConfig(2)||!memory) return;
  const shared=Number(GetConfig(13));
  if (!chainModules[shared]) chainModules[shared]=Compiled(core.JitDispatch());
  const ex=Install(chainModules[shared]);table=ex.__functions;
  forget=ex.JitChainForget.bind(null,GetConfig(14),GetConfig(15));
  const layout=privateSlots||!GetConfig(14)?"Private":GetConfig(15)?"Legacy":"Packed";
  dispatch=ex["Jit"+layout+(GetConfig(18)?"Render":"")].bind(null,
    GetConfig(2),GetConfig(14),GetConfig(15),GetConfig(16),GetConfig(17));
  for (const [pc,block] of blocks) if (block.fn) {
    const slot=Number(core.JitBoundSlot(BigInt(pc),0n));
    if (slot>=0) table.set(slot,block.fn);
  }
}

function CodeChanged(pc)
{
  forget?.(BigInt(pc));blocks.delete(Number(pc));
  const slot=Number(core.JitBoundSlot(BigInt(pc),1n));
  if (slot>=0 && table) table.set(slot,null);
}

function Bind(pc,block)
{
  const slot=Number(core.JitBlockBind(BigInt(pc),BigInt(block.ninstr)));
  if (slot>=0 && table) table.set(slot,block.fn);
}

function Rebind(pc,block)
{
  if (block.probe) {
    const slot=block.probe();
    if (slot>=0 && table) table.set(slot,block.fn);
    return slot!==-2;
  }
  const start=guestBase+pc,size=block.bytes.length;
  input.set(GuestBytes().subarray(start,start+size));saved.set(block.bytes);
  if (!core.JitCodeMatches(BigInt(size))) return false;
  Bind(pc,block);return true;
}

export function jitCompile(pc,noFprCache=false,noTopLoop=false)
{
  const cached=blocks.get(pc);
  if (cached) {
    if (Rebind(pc,cached)) return cached.ninstr;
    CodeChanged(pc);
  }
  const guest=GuestBytes(),start=guestBase+pc;
  const count=Math.min(input.length,guest.length-start);
  if (count<0) return 0;
  input.set(guest.subarray(start,start+count));
  const length=core.JitBuild(BigInt(pc),BigInt(count),BigInt(noFprCache),
    BigInt(noTopLoop),BigInt(!!globalThis.__NOLOOP),BigInt(!!globalThis.__NOREP));
  if (globalThis.__JITSTATS&&GetConfig(22)>=0n) {
    const opcode=Number(GetConfig(22)),key=(opcode&256?"0F ":"")+(opcode&255).toString(16);
    globalThis.__JITSTATS[key]=(globalThis.__JITSTATS[key]||0)+1;
  }
  let fn=null,probe=null,ninstr=0;
  if (length) {
    try {
      ({run:fn,probe}=Install(Compiled(length)));ninstr=Number(GetConfig(21));
    } catch {
      //The interpreter resumes this address if the browser rejects a block.
    }
  }
  //Retain the bytes the emitter decoded. Another core can rewrite guest RAM during compilation.
  const block={fn,ninstr,probe,bytes:fn?null:input.slice(0,Math.min(count,16))};
  if (fn || !length && GetConfig(20)) blocks.set(pc,block);
  Bind(pc,block);
  return ninstr;
}

export function jitRun(pc)
{
  const block=blocks.get(pc);
  return Number(block?.fn?.(0x7FFFFFFFn)||0)&0x3FFFFFFF;
}

function Dispatch(count)
{
  if (!dispatch&&memory) SetDispatcher(true);
  return dispatch?dispatch(count):0n;
}

export function jitDispatch(count)
{
  return Number(Dispatch(BigInt(count|0)));
}

export function jitApRun(pc,budget)
{
  const state=core.JitBlockWarm(pc);
  if (!state) return 0n;
  if (state<0n) jitCompile(Number(pc));
  return Dispatch(budget);
}
