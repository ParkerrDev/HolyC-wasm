#define LIN_CONGRUE_A	6364136223846793005
#define LIN_CONGRUE_C	1442695040888963407

U64 RandSeedMix(U64 seed)
{//V5.03 Kernel/KMathB.HC, before mixing the timer into the next seed.
  return (LIN_CONGRUE_A*seed^(seed&0xFFFFFFFF0000)>>16)+LIN_CONGRUE_C;
}
