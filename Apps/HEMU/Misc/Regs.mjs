// QEMU's stopped long-mode register text is the input contract, not a saved task's FXSAVE area.
import {createHash} from "node:crypto";

const names=["RAX","RCX","RDX","RBX","RSP","RBP","RSI","RDI",
  "R8","R9","R10","R11","R12","R13","R14","R15"];
const hex=n=>"0x"+BigInt("0x"+n).toString(16).toUpperCase();

export function RegsRead(raw,count)
{
  if (count!==1 && count!==4) throw Error("Stock captures support one or four CPUs");
  const headers=[...raw.matchAll(/CPU#(\d+)/g)];
  if (headers.length!==count || headers.some((m,i)=>Number(m[1])!==i))
    throw Error("Missing, reordered or unsupported CPU topology");
  const cores=headers.map((header,index)=>{
    const text=raw.slice(header.index+header[0].length,headers[index+1]?.index);
    const match=re=>{const m=text.match(re);if(!m)throw Error(`CPU${index}: missing ${re}`);return m;};
    const value=name=>hex(match(new RegExp(`\\b${name}\\s*=([0-9a-f]+)\\b`,"i"))[1]);
    const segment=name=>{
      const m=match(new RegExp(`\\b${name}\\s*=([0-9a-f]+)\\s+([0-9a-f]+)\\s+`,"i"));
      return {selector:hex(m[1]),base:hex(m[2])};
    };
    const table=name=>{
      const m=match(new RegExp(`\\b${name}=\\s+([0-9a-f]+)\\s+([0-9a-f]+)`,"i"));
      return {base:hex(m[1]),limit:hex(m[2])};
    };
    const fpu=match(/FCW=([0-9a-f]+) FSW=([0-9a-f]+) \[ST=(\d+)\] FTW=([0-9a-f]+) MXCSR=([0-9a-f]+)/i);
    const cw=parseInt(fpu[1],16),sw=parseInt(fpu[2],16),top=Number(fpu[3]),tags=parseInt(fpu[4],16),mxcsr=parseInt(fpu[5],16);
    if (cw>65535 || sw>65535 || top>7 || top!==(sw>>11&7)) throw Error("Inconsistent x87 control/status/TOP");
    // HEMU has F64 slots, not architectural 80-bit slots or a tag register.
    // Only an empty live stack can be resumed without losing occupied values.
    if (tags!==0) throw Error("Occupied x87 stack is not representable by this stock capture format");
    if (sw&0x8080) throw Error("Pending x87 exception is not a quiescent capture");
    if (mxcsr!==0x1F80) throw Error("Unsupported MXCSR state");
    const fpr=Array.from({length:8},(_,i)=>{
      const m=match(new RegExp(`\\bFPR${i}=([0-9a-f]{16}) ([0-9a-f]{4})\\b`,"i"));
      return {significand:hex(m[1]),signExponent:hex(m[2])};
    });
    const xmm=Array.from({length:16},(_,i)=>{
      const m=match(new RegExp(`\\bXMM${String(i).padStart(2,"0")}=([0-9a-f]{16}) ([0-9a-f]{16})\\b`,"i"));
      return {hi:hex(m[1]),lo:hex(m[2])};
    });
    const core={regs:names.map(value),rip:value("RIP"),rfl:value("RFL"),
      cr0:value("CR0"),cr3:value("CR3"),cr4:value("CR4"),efer:value("EFER"),
      fs:segment("FS"),gs:segment("GS"),cs:segment("CS"),ss:segment("SS"),
      gdt:table("GDT"),idt:table("IDT"),cw:hex(fpu[1]),sw:hex(fpu[2]),top,tags,mxcsr,fpr,xmm};
    if (!/CPL=0\b/.test(text) || !/CS64\b/.test(text) || !/HLT=1\b/.test(text) ||
        !/II=0\b/.test(text) || !/SMM=0\b/.test(text) || !/A20=1\b/.test(text))
      throw Error("Capture requires halted ring-zero long mode without an interrupt shadow");
    if (!(BigInt(core.efer)&0x400n) || core.cs.base!=="0x0" || core.ss.base!=="0x0")
      throw Error("Unsupported non-flat long-mode state");
    return core;
  });
  for(const core of cores.slice(1)) for(const field of ["cr0","cr3","cr4","efer","cs","ss","gdt","idt"])
    if(JSON.stringify(core[field])!==JSON.stringify(cores[0][field])) throw Error(`Per-core ${field} is not shared`);
  return {cores,registerSha256:createHash("sha256").update(raw).digest("hex")};
}

export function RegsSource(capture)
{
  const {cores,registerSha256}=capture;
  const lines=["//Stopped native registers SHA-256:",`//${registerSha256}`,
    '#include "SnapInit"',"",`U64 snap_regs[${cores.length*16}]={`];
  for (const c of cores)
    for (let i=0;i<16;i+=4)
      lines.push("  "+c.regs.slice(i,i+4).join(",")+",");
  lines[lines.length-1]=lines.at(-1).slice(0,-1)+"};";
  lines.push("","U0 SetSnapRegs()","{");
  cores.forEach((c,k)=>{
    const cpu=`  g_cpu_st[${k}].f_`;
    lines.push(`  SnapCoreSet(${k},snap_regs+${k*16},${c.fs.base},${c.gs.base},${c.sw});`);
    //SnapInit holds the stock captures' values. Others are set after it.
    for (const [field,value,dft] of [["rip",c.rip,"0xCC3A"],["rfl",c.rfl,"0x246"],
        ["x87_cw",c.cw,"0x37F"],["fsp",String(c.top),"0"]])
      if (value!==dft) lines.push(`${cpu}${field}=${value};`);
    c.xmm.forEach(({lo,hi},i)=>{
      if (BigInt(lo)) lines.push(`${cpu}xmm[0][${i}]=${lo};`);
      if (BigInt(hi)) lines.push(`${cpu}xmm[1][${i}]=${hi};`);
    });
  });
  const c=cores[0];
  lines.push(`  SnapDevSet(${cores.length});`);
  for (const [name,value,dft] of [["cr0",c.cr0,"0x80000031"],["cr3",c.cr3,"0x10B000"],
      ["cr4",c.cr4,"0xB0"],["msr_efer",c.efer,"0x500"],["gdtr_base",c.gdt.base,"0x8020"],
      ["gdtr_limit",c.gdt.limit,"0x107F"],["idtr_base",c.idt.base,"0x15E82C28"],
      ["idtr_limit",c.idt.limit,"0xFFF"],["g_cs",c.cs.selector,"0x40"],["g_ss",c.ss.selector,"0x60"]])
    if (value!==dft) lines.push(`  ${name}=${value};`);
  lines.push("}","");
  return lines.join("\n");
}
