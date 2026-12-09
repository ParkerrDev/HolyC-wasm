import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import { compileHemu } from "./Compile.js";
import {DiskBuild} from "./DiskBuild.mjs";
import {STOCK_SECTION} from "./Stock.js";
function StockRequired(bytes) {
  if(WebAssembly.Module.customSections(new WebAssembly.Module(bytes),STOCK_SECTION).length!==1)
    throw Error("A deployable stock engine requires its captured CPU/RAM/disk manifest");
}

const out = resolve(process.argv[2] || "build");
execFileSync(process.execPath,[fileURLToPath(new URL(
  "../../../Misc/RuntimeMk.mjs",import.meta.url)),"--check"],{stdio:"inherit"});
execFileSync(process.execPath,[fileURLToPath(new URL(
  "../../../Misc/HeapMk.mjs",import.meta.url)),"--check"],{stdio:"inherit"});
execFileSync(process.execPath,[fileURLToPath(new URL(
  "./JitBuild.mjs",import.meta.url)),"--check"],{stdio:"inherit"});
mkdirSync(out, { recursive: true });
DiskBuild(out);

const r = compileHemu({stock:true});
StockRequired(r.bytes);
writeFileSync(resolve(out, "hemu.wasm"), Buffer.from(r.bytes));
console.log(`hemu.wasm: ${r.bytes.length} bytes, ${r.warnings.length} warnings`);
for (const w of r.warnings) console.log("  warn:", w);

const smp = compileHemu({stock:true,smp:true});
StockRequired(smp.bytes);
writeFileSync(resolve(out, "hemu-smp.wasm"), Buffer.from(smp.bytes));
console.log(`hemu-smp.wasm: ${smp.bytes.length} bytes (shared memory, SMP), ${smp.warnings.length} warnings`);
// Older workers read this sidecar. Current engines clear their mailboxes in CoreRelease.
const sidecar = { globals: { g_ipi_pending: Number(smp.globals.get("g_ipi_pending").addr) } };
writeFileSync(resolve(out, "hemu-smp.json"), JSON.stringify(sidecar, null, 1));
console.log(`hemu-smp.json: the SMP IPI mailbox address`);
