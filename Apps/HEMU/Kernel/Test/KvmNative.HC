#define MMIO_HPET 0xFED00000
//Linux supplies memory and the host calls. Exercise its HolyC device profile
//under the original compiler with a deterministic clock and small guest RAM.
U8 mem[155648];
I64 mem_size=sizeof(mem),kvm_dbg,kvm_resets,kvm_frames;
class CKvmProbeAddr
{
  U64 ms_hard_installed,winmgr_last_refresh_tS,ms_irq,gr_dc1,gr_zoomed_dc,gr_zoom,hpet_freq,hpet_initial;
} guest;

U64 GuestU64(U64 addr)
{
  return *(mem+addr)(U64 *);
}

Bool GuestNamesFind(U64 task)
{
  guest.ms_hard_installed=400;guest.winmgr_last_refresh_tS=408;
  guest.ms_irq=401;guest.gr_dc1=704;guest.gr_zoomed_dc=712;guest.gr_zoom=720;
  guest.hpet_freq=728;guest.hpet_initial=736;
  return task==1;
}

I64 GuestMember(U8 *,U8 *member)
{
  if (!StrCmp(member,"body")) return 8;
  return 24;
}

Bool GuestMembersGet(U8 *,U8 *,I64 *_res,U8 *,Bool)
{//Only blkdev.let_to_drv is asked for.
  *_res=512;
  return TRUE;
}

U0 KvmReset() {kvm_resets++;}
U0 KvmDebug(U8 ch) {kvm_dbg=ch;}
U0 KvmPresent() {kvm_frames++;}

#include "VideoPlanes"
#include "../Linux/KvmDevices"

I64 kvm_divisors[5]={1000,0,187,1,59};

U0 KvmProbe()
{
  U64 *pix=CAlloc(307200),base=0x100000000,sum=0;
  U8 samples[240];
  I64 i,j;
  kvm_dbg=kvm_resets=kvm_frames=0;
  MemSet(mem,0,mem_size);
  DevInit;
  DevRst;
  *(mem+408)(F64 *)=2.5;
  *(mem+512+19*8)(U64 *)=1000;*(mem+1024)(U32 *)=0xCAFE;
  *(mem+704)(U64 *)=800;*(mem+808)(U64 *)=2048;
  *(mem+712)(U64 *)=824;*(mem+832)(U64 *)=2048;
  *(mem+720)(U64 *)=1;*(mem+728)(U64 *)=10000000;
  *(mem+736)(U64 *)=base;
  if (KvmDevicesInit(0) || !KvmDevicesInit(1) ||
	!mem[400] || !mem[401] || GuestU64(1024)) throw('KvmInit');
  tsc+=1250000000;
  if (KvmMmioRead(0xFED000F0)!=base+37500000 ||
	KvmMmioRead(0xFED000F4)!=1 || KvmMmioRead(1)) throw('KvmHpet');
  mem[2048]=1;mem[2048+115200]=2;
  if (!KvmVideo(pix) || pix[0]!=0x801 || KvmVideo(pix)) throw('KvmVideo');
  KvmPortOut(0x3C4,2,1);KvmPortOut(0x3C5,1,1);
  KvmPortOut(0xE9,'Z',4);KvmPortOut(0x92,1,1);
  if (kvm_frames!=1 || kvm_dbg!='Z' || kvm_resets!=1) throw('KvmPorts');
  KvmPortOut(0x1F2,1,1);KvmPortOut(0x1F3,3,1);KvmPortOut(0x1F7,0x29,1);
  "%016X %016X %016X\n",IsaIn(0x1F7,1),IsaIn(0x1F0,4),pix[0];
  KvmPortOut(0x64,0x20,1);KvmPortOut(0x70,9,1);
  "%016X %016X %016X\n",IsaIn(0x60,1),IsaIn(0x71,1),KvmMmioRead(0xFED000F0);
  for (i=0;i<5;i++) {
    KvmSpeaker(samples,sizeof(samples),kvm_divisors[i],i!=2);
    for (j=0;j<sizeof(samples);j++) sum=sum*33+samples[j];
  }
  "%016X\n",sum;
  Free(pix);Free(ata_buf);
}
KvmProbe;
