public I64 Bsf(I64 bit_field_val)
{//First set bit from the low end; -1 for zero.
  if (!bit_field_val)
    return -1;
  return __ctz(bit_field_val);
}

public I64 Bsr(I64 bit_field_val)
{//First set bit from the high end; -1 for zero.
  if (!bit_field_val)
    return -1;
  return 63-__clz(bit_field_val);
}
