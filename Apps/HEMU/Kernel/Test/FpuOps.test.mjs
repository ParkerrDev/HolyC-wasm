import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {compileHemu} from "../Compile.js";
import {createHemuHost} from "../Host.js";
import * as jit from "../Jit.js";

const c=compileHemu({exports:["InitMem","OpsBegin","OpsState"],extraSource:`
U0 OpsBegin(I64 op,I64 mod_rm,U64 flags,I64 top,F64 arg1,F64 arg2,I64 value,U64 sw)
{
  rip=4096;halted=0;g_badop=0;rfl=flags;fsp=top;x87_sw=sw;x87_cw=0x37F;
  FPU_ST0=arg1;FPU_ST1=arg2;reg[0]=8192;reg[3]=8192;
  mem[4096]=op;mem[4097]=mod_rm;mem[4098]=0xF4;WrMem(8192,8,value);
}
U64 OpsState(I64 n)
{
  switch (n) {
    case 0:return mem;case 1:return &reg[0];case 2:return &rfl;
    case 3:return &rip;case 4:return &fpr[0];case 5:return &fsp;
    case 6:return &x87_sw;case 7:return &x87_cw;
    case 8:return rfl;case 9:return fsp;case 10:return FSwGet;
    case 11:return FPU_ST0(U64);case 12:return halted;case 13:return g_badop;
    case 14:return reg[0];case 15:return RdMem(8192,8);
  }
  return 0;
}`});
assert.deepEqual(c.warnings,[]);
let output="";
const host=createHemuHost({onText:s=>output+=s}),{instance}=await WebAssembly.instantiate(c.bytes,{env:host.env}),ex=instance.exports;
host.attach(instance);ex.__rt_init();ex.InitMem(16384n);
const Get=i=>BigInt.asUintN(64,ex.OpsState(BigInt(i))),base=Number(Get(0)),bytes=new Uint8Array(ex.memory.buffer);
jit.jitState(Get(1),Get(2),Get(3),Get(0),ex.memory,ex.RdMem,ex.WrMem);
jit.jitX87(Get(4),Get(5),Get(6));jit.jitSeg(0,0,0,Get(7));
let cases=0;
function Run(code,useJit) {
  bytes.set([...code,0xF4],base+4096);jit.jitReset();let turns=0;
  while(!Get(12)) {
    assert.ok(turns++<16,"short instruction stream must stop");
    const pc=Number(new DataView(ex.memory.buffer).getBigUint64(Number(Get(3)),true));
    if(useJit&&jit.jitCompile(pc)&&jit.jitRun(pc))continue;
    ex.Step();
  }
}
const rows=readFileSync(new URL("./FpuOpsOracle.txt",import.meta.url),"utf8").trim().split("\n").filter(x=>!x.startsWith("#"));
for(const useJit of [false,true])for(const row of rows) {
  const [kind,...a]=row.split(" "),label=`${useJit?"JIT":"interpreter"} ${row}`;
  assert.equal(kind,"STATUS");
  const [top,before,after]=a,code=[0xDF,0xE0,0x66,0x89,0x03,0xDB,0xE2,0xDF,0xE0];
  ex.OpsBegin(0n,0n,0xAD7n,BigInt(top),1.25,-3.5,0x1122334455667788n,1n);
  Run(code,useJit);
  assert.equal(Get(15),0x1122334455660000n|BigInt("0x"+before),label+" FNSTSW AX");
  assert.equal(Get(14)&0xFFFFn,BigInt("0x"+after),label+" FNCLEX");
  assert.equal(Get(8),0xAD7n,label+" flags");assert.equal(Get(13),0n,label+" supported");cases++;
}
for(const useJit of [false,true])for(const code of [[0xD9,0xD1],[0xDB,0xF8],[0xDF,0xE1],
  [0xDE,0xD8],[0xDD,0xF8],[0xD9,0x08],[0xDB,0x28],[0xDB,0x38],[0xDD,0x20],[0xD9,0x30],[0xD9,0xF5],
  [0xDA,0xC1],[0xDA,0x10],[0xDE,0x18],[0xD9,0xC9],[0xDF,0x20],[0xD9,0xF6],[0xDD,0x38],[0xD9,0x00],
  [0xDB,0xE9],[0xD9,0xF4],[0xD9,0xFB]]) {
  ex.OpsBegin(...code.map(BigInt),0xAD7n,3n,1.25,-3.5,0x1122334455667788n,0x4500n);
  const start=output.length;
  Run(code,useJit);
  assert.equal(output.slice(start),`BADOPX87 op=${(code[0]*256+code[1]).toString(16).toUpperCase()} rip=1002\n`);
  assert.equal(Get(12),2n,"unsupported encoding must stop");
  assert.equal(Get(13),BigInt(code[0]*256+code[1]),"report both opcode bytes");
  assert.equal(Get(11),0x3FF4000000000000n,"unsupported opcode cannot change ST0");
  assert.equal(Get(8),0xAD7n);assert.equal(Get(9),3n);
  assert.equal(Get(15),0x1122334455667788n);cases++;
}
assert.equal((output.match(/BADOPX87/g)||[]).length,44,"every unsupported instruction is diagnosed");
console.log(`${cases} x87 dispatch checks: status/clear and explicit stops for every form V5.03 never uses.`);
