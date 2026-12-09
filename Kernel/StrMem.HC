U8 *MemSet(U8 *dst,I64 val,I64 cnt)
{//Returns the byte following the filled range, as REP_STOSB does.
  __memfill(dst,val,cnt);
  return dst+cnt;
}

U8 *MemCpy(U8 *dst,U8 *src,I64 cnt)
{//Native REP_MOVSB copies forward, including overlapping ranges.
  I64 i;
  if (src<dst<src+cnt)
    for (i=0;i<cnt;i++) dst[i]=src[i];
  else
    __memcopy(dst,src,cnt);
  return dst+cnt;
}

I64 MemCmp(U8 *a,U8 *b,I64 cnt)
{//Compare unsigned bytes in address order. Equal blocks can be skipped.
  U8 *end=a+cnt,c,d;
  if (cnt<=0) return 0;
  for (;cnt>=64;cnt-=64) {
    if (*a(U64 *)^*b(U64 *)|
	  *(a+8)(U64 *)^*(b+8)(U64 *)|
	  *(a+16)(U64 *)^*(b+16)(U64 *)|
	  *(a+24)(U64 *)^*(b+24)(U64 *)|
	  *(a+32)(U64 *)^*(b+32)(U64 *)|
	  *(a+40)(U64 *)^*(b+40)(U64 *)|
	  *(a+48)(U64 *)^*(b+48)(U64 *)|
	  *(a+56)(U64 *)^*(b+56)(U64 *)) goto different;
    a+=64;b+=64;
  }
  for (;cnt>=8;cnt-=8) {
    if (*a(U64 *)!=*b(U64 *)) goto different;
    a+=8;b+=8;
  }
  if (cnt&4) {
    if (*a(U32 *)!=*b(U32 *)) goto different;
    a+=4;b+=4;
  }
  if (cnt&2) {
    if (*a(U16 *)!=*b(U16 *)) goto different;
    a+=2;b+=2;
  }
  if (!(cnt&1) || *a==*b) return 0;
different:
  while (a<end) {
    c=*a++;d=*b++;
    if (c<d) return -1;
    if (c>d) return 1;
  }
  return 0;
}
I64 StrLen(U8 *s) { I64 n=0; while (s[n]) n++; return n; }
