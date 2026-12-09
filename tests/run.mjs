// Compiles and runs each program in tests/v503 and compares what it prints
// with NAME.out, the output TempleOS V5.03 gave for the same file. A program
// with NAME.err must fail to compile, with that text in the message (at run
// time when a statement comes before it, as in V5.03).
//   node tests/run.mjs [NAME...]
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { createHash } from "node:crypto";
import { availableParallelism } from "node:os";
import { compileHolyC } from "../src/compiler.js";
import { createHost } from "../src/runtime/host.js";
import {createTaskHost} from "../src/runtime/tasks.js";

const DIR = new URL("./v503/", import.meta.url).pathname;

if (!isMainThread) {
  //Each worker compiles and runs one program, so programs check in parallel.
  const r=compile(workerData.name);
  if(r.compileError) {parentPort.postMessage({compileError:r.compileError});process.exit(0);}
  parentPort.postMessage({started:true});
  let out = "";
  const module=new WebAssembly.Module(r.bytes),imports=WebAssembly.Module.imports(module);
  const tasks=imports.some(entry=>entry.name==='__task_require');
  const jit=imports.some(entry=>entry.name.startsWith('__jit_'))?r.jit:undefined;
  const host = (tasks?createTaskHost:createHost)({ ansi: false, onText: (s) => { out += s; },jit });
  const instance = new WebAssembly.Instance(module,{ env: host.env });
  host.attach(instance);
  try {
    if(tasks) await host.run();else instance.exports.__main();
  } catch (e) { out += `[trap ${e.message}]\n`; }
  if(tasks) await host.dispose();
  parentPort.postMessage({out});
  process.exit(0);
}

const want = new Set(process.argv.slice(2));
const names = readdirSync(DIR).filter((f) => f.endsWith(".HC")).map((f) => f.slice(0, -3))
  .filter((n) => !want.size || want.has(n)).sort();
for (const name of want)
  if (!names.includes(name)) throw new Error("Unknown test: " + name);
if (!names.length) throw new Error("No compiler tests found");

// Compiles and runs the program in a worker. One that never ends fails 10 s
// after it starts running; compile time does not count.
function run(name) {
  return new Promise((done) => {
    const w = new Worker(new URL(import.meta.url), { workerData: {name} });
    let t;
    w.on("message", (m) => {
      if (m.started) { t = setTimeout(() => { w.terminate(); done({out:"[timeout]\n"}); }, 10000); return; }
      clearTimeout(t); done(m);
    });
    w.on("error", (e) => { clearTimeout(t); done({error:e.message}); });
  });
}

function compile(name) {
  const src = readFileSync(DIR + name + ".HC", "latin1");
  return compileHolyC(src, { filename: name + ".HC", lenient: false });
}

async function check(name) {
  const evidenceFile = DIR + name + ".native.json";
  if (!existsSync(evidenceFile)) return "missing native oracle evidence";
  const evidence = JSON.parse(readFileSync(evidenceFile));
  const hash = bytes => createHash("sha256").update(bytes).digest("hex");
  if (evidence.backend?.engine !== "qemu") return "expected independent QEMU oracle evidence";
  if (hash(readFileSync(DIR + name + ".HC")) !== evidence.sourceSha256)
    return "source changed since native oracle recording";
  const errFile = DIR + name + ".err";
  if (existsSync(errFile)) {
    if (evidence.except !== "Compiler") return "native compiler did not reject this fixture";
    const msg = readFileSync(errFile, "latin1").trim();
    let r;
    try { r=compile(name); } catch (e) {
      return String(e.message).includes(msg) ? null : `wrong error: ${e.message}`;
    }
    //After a statement has run, V5.03 throws 'Compiler' where the error is.
    if (r.compileError) return r.compileError.includes(msg) ? null : `wrong error: ${r.compileError}`;
    return `compiled, expected error: ${msg}`;
  }
  if (evidence.except || hash(readFileSync(DIR + name + ".out")) !== evidence.outputSha256)
    return "expected output changed since native oracle recording";
  const r = await run(name);
  if (r.error) return `compile error: ${r.error}`;
  if (r.compileError) return `compile error: ${r.compileError}`;
  const got = r.out;
  const exp = readFileSync(DIR + name + ".out", "latin1");
  if (got === exp) return null;
  const g = got.split("\n"), x = exp.split("\n");
  let i = 0;
  while (i < g.length && g[i] === x[i]) i++;
  return `line ${i + 1}: got ${JSON.stringify(g[i])}, V5.03 ${JSON.stringify(x[i])}`;
}

const jobs = Math.max(1, Math.min(+process.env.TEST_JOBS || availableParallelism() - 1, names.length));
const results = new Array(names.length);
let next = 0;
await Promise.all(Array.from({length: jobs}, async () => {
  while (next < names.length) { const i = next++; results[i] = await check(names[i]); }
}));
let failed = 0;
names.forEach((n, i) => {
  const why = results[i];
  if (why) failed++;
  console.log(`${why ? "FAIL" : "ok  "} ${n}${why ? ": " + why : ""}`);
});
console.log(`${names.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
