import {BIT_SCAN_SRC,STR_MEM_SRC} from "../../../src/runtime-source.js";
import {JitInclude} from "./JitFragments.mjs";
import {HemuPath} from "./Paths.js";
import {readFileSync,writeFileSync} from "node:fs";
import {compileHolyC} from "../../../src/compiler.js";

//The emitter uses fixed buffers and an unshared shadow stack.
const pages=16,pageBytes=65536;
const root=HemuPath("Kernel/"),source=BIT_SCAN_SRC+STR_MEM_SRC+readFileSync(new URL("JitCore.HC",root),"utf8"),
  result=compileHolyC(source,{filename:"JitCore.HC",noPrelude:true,lenient:false,
    memory:{initial:pages,maximum:pages},defines:{TRUE:"1",FALSE:"0",JIT_WEB:"1"},
    exports:["X86DivHigh","JitConfig","JitInput","JitOutput","JitBuild","JitDispatch","JitSlotRip","JitCodeMatches","JitReset","JitBoundSlot","JitBlockCnt","JitBlockBind","JitBlockWarm"],includeResolver:path=>JitInclude(root,path)}),
  output=new URL("JitCore.wasm",import.meta.url);
if (result.dataEnd>(pages-1)*pageBytes) throw Error("HolyC JIT needs at least one free stack page");
if (result.warnings.length) throw Error(result.warnings.join("\n"));
if (process.argv.includes("--check")) {
  if (!readFileSync(output).equals(Buffer.from(result.bytes))) throw Error("Rebuild HolyC JIT with node holyc-wasm/Apps/HEMU/Kernel/JitBuild.mjs");
} else writeFileSync(output,result.bytes);
console.log("HolyC JIT: "+result.bytes.length+" bytes");
