import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {compileHemu,HEMU_SRC} from "../Compile.js";
import {createHemuHost} from "../Host.js";
import {SnapshotRead} from "./Fixtures.mjs";
import {RegsRead} from "../../Misc/Regs.mjs";
import * as jit from "../Jit.js";
for(const smp of [false,true]) {
 const extraSource=`
U64 CpuInitProbe(I64 core,I64 field)
{
  switch (field) {
    case 0:return g_cpu_st[core].f_x87_cw;
    case 1:return g_cpu_st[core].f_x87_sw;
    case 2:return g_cpu_st[core].f_fsp;
    case 3:return g_cpu_st[core].f_msr_fsbase;
  }
  return 0;
}
`;
 const compiled=compileHemu({smp,stock:true,extraSource,exports:['HemuInit','CpuInitProbe','GuestU64','GuestU32','GuestCallRet']});
 assert.deepEqual(compiled.warnings,[]);
 const imports=WebAssembly.Module.imports(new WebAssembly.Module(compiled.bytes)).map(i=>i.name);
 for(const name of ["__task_require","__jit_exe","__gr_plot"])
   assert.ok(!imports.includes(name),"Machine diagnostics must run before Adam is available: "+name);
 const raw=SnapshotRead(smp);let base,inst;
 const host=createHemuHost({snapLoad(a,u8){base=a;u8.set(raw,a);},onText:s=>{if(s.includes('BADOP'))throw Error(s);}});
 if(smp)host.env.mem=new WebAssembly.Memory({initial:8192,maximum:8192,shared:true});
 Object.assign(host.env,{
  __host_ns:()=>16000000n,__host_budget:()=>12000000n,
  ...jit.jitImports(()=>inst.exports)
 });
 ({instance:inst}=await WebAssembly.instantiate(compiled.bytes,{env:host.env}));host.attach(inst);
 const ex=inst.exports;ex.__rt_init();ex.HemuInit();
 const bytes=new Uint8Array(ex.memory.buffer),view=new DataView(ex.memory.buffer);
 //Both word sizes and a five-byte CALL can end on the final RAM byte.
 const end=ex.GuestInfo(0n),last=base+Number(end)-8,tail=bytes.slice(last,last+8);
 try {
   view.setBigUint64(last,0x0123456789ABCDEFn,true);
   assert.equal(ex.GuestU64(end-8n),0x0123456789ABCDEFn);
   assert.equal(ex.GuestU32(end-4n),0x01234567n);
   for(const addr of [end-3n,end,-1n]) assert.equal(ex.GuestU32(addr),0n);
   for(const addr of [end-7n,end,-1n]) assert.equal(ex.GuestU64(addr),0n);
   bytes[last+3]=0xE8;view.setInt32(last+4,-9,true);
   assert.equal(ex.GuestCallRet(end-5n,end-9n,64n),end);
   assert.equal(ex.GuestCallRet(-1n,1n,64n),0n);
 } finally {bytes.set(tail,last);}
 const word=a=>view.getUint16(base+a,true),qword=a=>Number(view.getBigUint64(base+a,true));
 const str=a=>{let s='';for(let i=0;i<64&&bytes[base+a+i];i++)s+=String.fromCharCode(bytes[base+a+i]);return s;};
 const Name=(name,off)=>{const at=base+402653184+off;bytes.set(new TextEncoder().encode(name+'\0'),at);return BigInt(at);};
 const offsets={};for(const name of ['task_name','fpu_mmx','next_task'])offsets[name]=Number(ex.GuestMember(Name('CTask',256),Name(name,384)));
 const cpus=Array.from({length:smp?4:1},(_,core)=>({core,cw:Number(ex.CpuInitProbe(BigInt(core),0n)),sw:Number(ex.CpuInitProbe(BigInt(core),1n)),top:Number(ex.CpuInitProbe(BigInt(core),2n)),task:Number(ex.CpuInitProbe(BigInt(core),3n))}));
 function Tasks(){const out=[];let task=cpus[0].task;
  do {const fpu=qword(task+offsets.fpu_mmx);out.push({task,name:str(task+offsets.task_name),fpu,cw:word(fpu),sw:word(fpu+2)});task=qword(task+offsets.next_task);}while(task&&task!==cpus[0].task&&out.length<32);
  const variable=Number(ex.GuestVar(Name('sys_winmgr_task',512)));
  assert.ok(variable>0,"native window manager task symbol");
  task=qword(variable);
  if(!out.some(t=>t.task===task)) {
   const fpu=qword(task+offsets.fpu_mmx);
   out.push({task,name:str(task+offsets.task_name),fpu,cw:word(fpu),sw:word(fpu+2)});
  }
  return out;
 }
 //Temporarily substitute a two-entry LRU in guest scratch. The head and
 //links must survive invalidation, including when a malformed tail is seen.
 const cache=Number(ex.GuestVar(Name("blkdev",256)))+
   Number(ex.GuestMember(Name("CBlkDevGlbls",256),Name("cache_ctrl",384)));
 const member=name=>Number(ex.GuestMember(Name("CCacheBlk",256),Name(name,384)));
 const next=member("next_lru"),drive=member("dv"),original=qword(cache);
 assert.ok(cache>0&&next>=0&&drive>=0&&drive!==next);
 const head=402653184+2048,first=head+1024,second=first+1024;
 const put=(a,v)=>view.setBigUint64(base+a,BigInt(v),true);
 try {
   put(cache,head);put(head+next,first);put(head+drive,7);
   for(const tail of [head,0,0xFFFFFFFFFFFFn]) {
     put(first+next,second);put(second+next,tail);
     put(first+drive,11);put(second+drive,22);
     ex.GuestCacheDrop();
     assert.deepEqual([qword(head+next),qword(first+next),qword(head+drive),
       qword(first+drive),qword(second+drive)],[first,second,7,0,0]);
     assert.equal(view.getBigUint64(base+second+next,true),BigInt(tail));
   }
 } finally {put(cache,original);}
 const captured=RegsRead(readFileSync(resolve(HEMU_SRC,"..",smp?"capture-smp.txt":"capture.txt"),"utf8"),smp?4:1);
 for(const [i,cpu] of cpus.entries())assert.deepEqual([cpu.cw,cpu.sw,cpu.top],
   [Number(BigInt(captured.cores[i].cw)),Number(BigInt(captured.cores[i].sw)),captured.cores[i].top],"HemuInit preserves the actual stopped CPU FPU state before executing any guest instruction");
 const before=Tasks();
 assert.equal(before.find(t=>t.name==="Window Mgr")?.cw,0x37F);
 for(let i=0;i<10;i++)ex.__main();
 const after=Tasks();
 assert.equal(after.find(t=>t.name==="Window Mgr")?.cw,0x37F,"scheduler context saves do not poison the native window manager control word");
 if(smp) {
   const addr=Number(compiled.globals.get("g_ipi_pending").addr),
     ipi=new BigUint64Array(ex.memory.buffer,addr,4);
   ipi.set([0x12n,0x34n,0x56n,0x78n]);
   assert.equal(ex.CoreRelease(),BigInt(addr));
   assert.deepEqual([...ipi],[0x12n,0n,0n,0n],"Release discards only boot IPIs for the waiting application cores");
 }
 console.log(`${smp?4:1}-core captured FPU state matches native registers; Window Mgr remains037f after10 BSP frames.`);
}
