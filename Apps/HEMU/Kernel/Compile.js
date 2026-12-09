import {HemuPath} from "./Paths.js";
import { readFileSync,existsSync } from "node:fs";
import { resolve,extname } from "node:path";
import { fileURLToPath } from "node:url";
import { compileHolyC } from "../../../src/compiler.js";
import {createHash} from "node:crypto";
import {STOCK_SECTION,StockManifestCheck,StockModuleRecord} from "./Stock.js";

const here = fileURLToPath(HemuPath("Kernel"));
export const HEMU_SRC = process.env.HEMU_SRC ? resolve(process.env.HEMU_SRC) : here;
export const JIT_EXPORTS = ["RdMem", "WrMem", "Step", "RenderTry"];
//What Kernel/GuestExec.js and the workers call: injected guest calls, the
//guest's names (Sym.HC), and an application core's attach and run.
export const GUEST_EXPORTS = ["CpuFault", "WinSurfaceActive", "GuestCallPost", "GuestCallTry", "GuestCallAck", "GuestInfo",
  "GuestFun", "GuestArgCnt", "GuestCacheDrop", "GuestVar", "GuestMember", "CoreAttach", "KbdRptSet", "WinRateSet", "RenderFastSet", "SnapshotResume", "TscRead"];
export const HEMU_EXPORTS = [...JIT_EXPORTS, ...GUEST_EXPORTS];

export function hemuFile(name) { return readFileSync(resolve(HEMU_SRC,extname(name)?name:name+".HC"), "latin1"); }
//The SMP engine takes the 4-core capture where Snapshot.HC includes "SnapRegs".
export function hemuIncludeResolver(p,smp=false) { try { return hemuFile(smp&&p==="SnapRegs"?"SnapRegsSmp":p); } catch { return null; } }

// compileHemu({ smp, exports, extraSource, defines, source, filename }) -> the compileHolyC result.
//   smp:true     shared (imported) memory + the multi-core snapshot regs + RunCore (the SMP engine);
//                sharedMemory alone (no SMP snapshot) is a separate switch for the smpboot experiment
//   stock       specialize the uniprocessor build for its single boot CPU
//   exports      extra function names to export (test probes); extraSource is appended to the entry file
//   source       compile this text instead of reading filename from HEMU_SRC (includes still resolve there)
export function compileHemu({ smp = false, sharedMemory = smp, stock = false, exports = [], extraSource = "", defines = {}, source, filename = "Snapshot.HC" } = {}) {
  const src = (source ?? hemuFile(filename)) + extraSource;
  const cpuDefines=stock && !sharedMemory?{MyCore:"0"}:{};
  const result=compileHolyC(src, {
    filename, lenient: false,
    sharedMemory, defines:{...cpuDefines,...defines},
    exports: [...new Set([...JIT_EXPORTS, ...(smp ? ["RunCore","CoreRelease"] : []), ...GUEST_EXPORTS, ...exports])],
    includeResolver: p=>hemuIncludeResolver(p,smp),
  });
  const path=resolve(HEMU_SRC,"../stock.json");
  if(filename==="Snapshot.HC"&&existsSync(path)) {
    const meta=StockManifestCheck(JSON.parse(readFileSync(path,"utf8"))),capture=meta.captures.find(c=>c.cores===(smp?4:1)),
      registers=readFileSync(resolve(HEMU_SRC,smp?"SnapRegsSmp.HC":"SnapRegs.HC"));
    if(createHash("sha256").update(registers).digest("hex")!==capture.sourceSha256)
      throw Error("Stock captured-register source differs from its manifest");
    const leb=n=>{const bytes=[];do{let b=n&127;n>>>=7;if(n)b|=128;bytes.push(b);}while(n);return bytes;},
      name=new TextEncoder().encode(STOCK_SECTION),record=new TextEncoder().encode(JSON.stringify(StockModuleRecord(capture,meta))),
      section=new Uint8Array([...leb(name.length),...name,...record]),
      bytes=new Uint8Array([...result.bytes,0,...leb(section.length),...section]);
    result.bytes=bytes;
  }
  return result;
}
