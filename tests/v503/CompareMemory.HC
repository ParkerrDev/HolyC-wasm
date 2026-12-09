U8 a[8]={0,127,128,255,0,254,2,1},
      b[8]={0,127,128,255,0,255,1,2};

U0 CompareMemory()
{
  I64 i,j;
  for (i=0;i<8;i++) {
    for (j=0;j<=8-i;j++)
      "%d,%d ",MemCmp(a+i,b+i,j),MemCmp(b+i,a+i,j);
    '\n';
  }
  "%d %d %d\n",MemCmp(a,b,0),MemCmp(a,a,8),MemCmp(a+2,a+1,1);
}

CompareMemory;

U0 CompareBlocks()
{//Compare unaligned blocks, including two differences in opposite directions.
  U8 left[139],right[141],*p,*q;
  I64 len,i,off,expected,errors=0;
  for (off=0;off<8;off++) {
    p=left+off;
    q=right+7-off;
    MemSet(p,0x80,131);
    MemSet(q,0x80,131);
    for (i=0;i<130;i++) {
      q[i]=0xFF;q[i+1]=0;
      for (len=0;len<=131;len++) {
	if (i<len) expected=-1;
	else expected=0;
	if (MemCmp(p,q,len)!=expected || MemCmp(q,p,len)!=-expected)
	  errors++;
      }
      q[i]=q[i+1]=0x80;
    }
  }
  "Unaligned comparisons: %d errors\n",errors;
}

CompareBlocks;
