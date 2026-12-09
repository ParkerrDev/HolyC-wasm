import {HemuPath} from "../Paths.js";
import {spawn} from "node:child_process";
import {availableParallelism} from "node:os";
import {realpathSync} from "node:fs";
import {fileURLToPath} from "node:url";

const args=new Set(process.argv.slice(2));
if([...args].some(a=>!["--full","--desktop"].includes(a))) {
  console.error("Usage: sh Misc/Test.sh [--full] [--desktop]");
  process.exit(2);
}
const root=fileURLToPath(HemuPath("")),start=performance.now();
console.log("Compiler:",realpathSync(HemuPath("holyc-wasm")));
const quick=["Machine.test.mjs","GuestRqsts.test.mjs","CpuId.test.mjs","CpuNative.mjs","DiskIOChk.mjs",
  "Atomic.test.mjs","AtomicFlags.test.mjs","AtomSplit.test.mjs","Bit.test.mjs","MulDiv.test.mjs","Divide.test.mjs","Stk.test.mjs","JitStkMem.test.mjs","Time.test.mjs","Rtc.test.mjs","MemNative.mjs","DevNative.mjs","Speaker.test.mjs","SndStamp.test.mjs","Kbd.test.mjs","GuestInput.test.mjs","Capture.test.mjs","WinSurface.test.mjs","Barrier.test.mjs",
  "Bus.test.mjs","BusHemu.test.mjs","SnapshotFmt.test.mjs","Disk.test.mjs","DiskNative.mjs","SnapRegs.test.mjs","Stock.test.mjs","StockInit.test.mjs","JitOwner.test.mjs","JitNative.mjs","JitPrimitives.test.mjs","JitMem.test.mjs","JitLoop.test.mjs","JitBranch.test.mjs","FpuChk.mjs",
  "FpuCvt.test.mjs","FpuCompare.test.mjs","FpuOps.test.mjs","CpuFault.test.mjs","FpuNative.mjs","JitX87.test.mjs","JitX87Mem.test.mjs","Shift.test.mjs","JitZeroShift.test.mjs","JitDiff1.mjs","FrameHeap.test.mjs"],
  full=["GuestCode.test.mjs","GuestWindows.mjs","GuestGui.mjs","GuestFields.mjs","GuestCapture.mjs","MenuClip.test.mjs","ACFlicker.test.mjs","Video.test.mjs","Render.test.mjs","RasterNative.mjs","RasterAlias.mjs","TriangleNative.mjs","Rate.test.mjs","GuestChk.mjs","LargeFile.test.mjs",
    "JitRecycle.mjs","WorkerInput.test.mjs","WorkerExec.test.mjs","WorkerCpuId.test.mjs","WorkerFault.test.mjs","WorkerWinSurface.test.mjs","WorkerLegacyFault.test.mjs","SavedPatch.test.mjs","WorkerClock.test.mjs","WorkerRate.test.mjs","WorkerPause.test.mjs",
    "WorkerInflate.test.mjs","WorkerSnapshot.test.mjs","WorkerBus.test.mjs","Idle.test.mjs","Startup.test.mjs"];
//Checks run side by side, as many as the machine has cores for (HEMU_JOBS
//sets it); each check's output is printed whole when it ends. The build runs
//first, alone, because every check reads what it writes.
const jobs=Math.max(1,+process.env.HEMU_JOBS||Math.floor(availableParallelism()/2));
let count=0,failed=0;
function Run(path,env={}) {
  return new Promise(done=>{
    const t=performance.now(),c=spawn(process.execPath,
      ["--max-old-space-size=3072",fileURLToPath(new URL("../../"+path,import.meta.url))],
      {cwd:root,env:{...process.env,...env},timeout:300000});
    let out="";
    c.stdout.on("data",d=>out+=d);c.stderr.on("data",d=>out+=d);
    c.on("close",(code,signal)=>{
      const ok=code===0,tag=path.replace("Kernel/Test/","")+(Object.keys(env).length?" "+JSON.stringify(env):"");
      console.log(`${ok?"ok  ":"FAIL"} ${tag} (${((performance.now()-t)/1000).toFixed(1)}s)`);
      if(!ok) {failed++;process.stdout.write(out+(signal?"signal "+signal+"\n":""));}
      else count++;
      done();
    });
  });
}
async function Pool(list) {
  let next=0;
  await Promise.all(Array.from({length:Math.min(jobs,list.length)},async ()=>{
    while(next<list.length) {const [path,env]=list[next++];await Run(path,env);}
  }));
}
await Run("Kernel/Build.mjs");
if(failed)process.exit(1);
//The worker checks run real threads against wall clock deadlines, so a loaded
//machine fails them: they run one at a time after the rest.
const list=quick.map(f=>["Kernel/Test/"+f]),alone=[];
if(args.has("--full")) {
  for(const f of full)
    (/^Worker|^(Rate|Idle|Startup)\./.test(f)?alone:list).push(["Kernel/Test/"+f]);
  for(const f of ["WorkerLegacyFault.test.mjs","WorkerSnapshot.test.mjs"])
    alone.push(["Kernel/Test/"+f,{HEMU_BUS_PROTOCOL:"1"}]);
}
await Pool(list);
for(const [path,env] of alone)
  await Run(path,env);
//The desktop checks drive a browser each and measure frame rates, so they run alone.
if(args.has("--desktop")) {
  for(const cores of [1,4])
    await Run("Kernel/Test/Desktop.test.mjs",{HEMU_DESKTOP_CORES:String(cores)});
  for(const f of ["SpeakerAudio.test.mjs","DesktopLifecycle.test.mjs","MachineDisk.test.mjs"])
    await Run("Kernel/Test/"+f);
}
if(failed) {console.log(`${failed} engine checks failed.`);process.exit(1);}
console.log(`${count} engine checks passed in ${((performance.now()-start)/1000).toFixed(1)}s.`);
