/* Actual x86 instructions; the fixtures do not call HEMU. */
#include <stdint.h>
#include <stdio.h>

int main(void)
{
  for(int n=0;n<8;n++) {
    uint16_t before,after;
    __asm__ volatile("fninit; fldz; fldz; fdivp" ::: "st","st(1)");
    for(int i=0;i<n;i++)__asm__ volatile("fincstp");
    __asm__ volatile("fnstsw %0; fnclex; fnstsw %1" : "=m"(before),"=m"(after));
    printf("STATUS %d %x %x\n",(7+n)&7,before,after);
  }
  __asm__ volatile("fninit");
}
