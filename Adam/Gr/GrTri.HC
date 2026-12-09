Bool GrTriVertical(CD3I32 *a,CD3I32 *b,CD3I32 *c)
{
  return AbsI64(a->y-b->y)+AbsI64(a->y-c->y)>
	AbsI64(a->x-b->x)+AbsI64(a->x-c->x);
}

I64 GrTriScan(U64 context,I64 (*span)(U64,Bool,I64,I64,I64,I64,I64),
      I32 *p1,I32 *p2,I32 *p4,Bool vert,I64 min,I64 max)
{//V5.03 integer edge walk. Each span receives both endpoint depths.
  I64 x1,x2,y1,z1,z2,dx1,dy1,dz1,dx2,dy2,dz2,res=0,i;
  I64 col=vert,row=!vert; //Transpose the edge walk for vertical spans.
  if (p4[col]<p2[col])
    SwapI64(&p4,&p2);
  if (p2[col]<p1[col])
    SwapI64(&p2,&p1);

  if (p4[row]<p2[row])
    SwapI64(&p4,&p2);

  if ((dy2=p4[row]-p1[row])<0) {
    dy1=p2[row]-p1[row];
    dx1=(p1[col]-p2[col])<<32/dy1;
    dz1=(p1[2]-p2[2])<<32/dy1;

    dx2=(p1[col]-p4[col])<<32/dy2;
    dz2=(p1[2]-p4[2])<<32/dy2;
    x1=x2=p1[col]<<32; y1=p1[row]; z1=z2=p1[2]<<32;
    if (y1+dy2<min) {
      i=min-(y1+dy2);
      if (i>-dy2) goto ft_done;
      dy2+=i;
    }
    if (y1>=max) {
      i=y1-max+1;
      if (i>-dy2)
	i=-dy2;
      dy2+=i;
      y1-=i;
      x1+=dx1*i;
      x2+=dx2*i;
      z1+=dz1*i;
      z2+=dz2*i;
    }
    while (dy2++) {
      res+=(*span)(context,vert,x1.i32[1],x2.i32[1],y1,z1.i32[1],z2.i32[1]);
      y1--;
      x1+=dx1;
      x2+=dx2;
      z1+=dz1;
      z2+=dz2;
    }
    if (dy2=p2[row]-p4[row]) {
      dx2=(p4[col]-p2[col])<<32/dy2;
      dz2=(p4[2]-p2[2])<<32/dy2;
      if (y1+dy2<min) {
	i=min-(y1+dy2);
	if (i>-dy2) goto ft_done;
	dy2+=i;
      }
      if (y1>=max) {
	i=y1-max+1;
	if (i>-dy2) goto ft_done;
	dy2+=i;
	y1-=i;
	x1+=dx1*i;
	x2+=dx2*i;
	z1+=dz1*i;
	z2+=dz2*i;
      }
    }
    while (dy2++<=0) {
      res+=(*span)(context,vert,x1.i32[1],x2.i32[1],y1,z1.i32[1],z2.i32[1]);
      y1--;
      x1+=dx1;
      x2+=dx2;
      z1+=dz1;
      z2+=dz2;
    }
  } else if ((dy2=p2[row]-p1[row])>0) {
    dy1=p4[row]-p1[row];
    dx1=(p4[col]-p1[col])<<32/dy1;
    dz1=(p4[2]-p1[2])<<32/dy1;

    dx2=(p2[col]-p1[col])<<32/dy2;
    dz2=(p2[2]-p1[2])<<32/dy2;
    x1=x2=p1[col]<<32; y1=p1[row]; z1=z2=p1[2]<<32;
    if (y1+dy2>=max) {
      i=y1+dy2-max+1;
      if (i>dy2) goto ft_done;
      dy2-=i;
    }
    if (y1<min) {
      i=min-y1;
      if (i>dy2)
	i=dy2;
      dy2-=i;
      y1+=i;
      x1+=dx1*i;
      x2+=dx2*i;
      z1+=dz1*i;
      z2+=dz2*i;
    }
    while (dy2--) {
      res+=(*span)(context,vert,x1.i32[1],x2.i32[1],y1,z1.i32[1],z2.i32[1]);
      y1++;
      x1+=dx1;
      x2+=dx2;
      z1+=dz1;
      z2+=dz2;
    }
    if (dy2=p4[row]-p2[row]) {
      dx2=(p4[col]-p2[col])<<32/dy2;
      dz2=(p4[2]-p2[2])<<32/dy2;
      if (y1+dy2>=max) {
	i=y1+dy2-max+1;
	if (i>dy2) goto ft_done;
	dy2-=i;
      }
      if (y1<min) {
	i=min-y1;
	if (i>dy2) goto ft_done;
	dy2-=i;
	y1+=i;
	x1+=dx1*i;
	x2+=dx2*i;
	z1+=dz1*i;
	z2+=dz2*i;
      }
    }
    while (dy2-->=0) {
      res+=(*span)(context,vert,x1.i32[1],x2.i32[1],y1,z1.i32[1],z2.i32[1]);
      y1++;
      x1+=dx1;
      x2+=dx2;
      z1+=dz1;
      z2+=dz2;
    }
  } else {
    if (dy1=p2[row]-p1[row]) {
      dx1=(p2[col]-p1[col])<<32/dy1;
      dz1=(p2[2]-p1[2])<<32/dy1;
      if (dy2=p2[row]-p4[row]) {
	dx2=(p2[col]-p4[col])<<32/dy2;
	dz2=(p2[2]-p4[2])<<32/dy2;
      } else {
	dx2=0;
	dz2=0;
      }
      x1=x2=p2[col]<<32; y1=p2[row]; z1=z2=p2[2]<<32;
      if (y1<min) {
	i=min-y1;
	if (i>-dy1)
	  i=-dy1;
	dy1+=i;
	y1+=i;
	x1+=dx1*i;
	x2+=dx2*i;
	z1+=dz1*i;
	z2+=dz2*i;
      }
      while (dy1++<=0) {
	if (y1<max)
	  res+=(*span)(context,vert,x1.i32[1],x2.i32[1],y1,z1.i32[1],z2.i32[1]);
	y1++;
	x1+=dx1;
	x2+=dx2;
	z1+=dz1;
	z2+=dz2;
      }
    }
    if (dy1=p4[row]-p1[row]) {
      dx1=(p1[col]-p4[col])<<32/dy1;
      dz1=(p1[2]-p4[2])<<32/dy1;
      if (dy2=p4[row]-p2[row]) {
	dx2=(p2[col]-p4[col])<<32/dy2;
	dz2=(p2[2]-p4[2])<<32/dy2;
      } else {
	dx2=0;
	dz2=0;
      }
      x1=x2=p4[col]<<32; y1=p4[row]; z1=z2=p4[2]<<32;
      if (y1-dy1<min) {
	i=min-(y1-dy1);
	if (i>dy1) goto ft_done;
	dy1-=i;
      }
      if (y1>=max) {
	i=y1-max+1;
	if (i>dy1) goto ft_done;
	dy1-=i;
	y1-=i;
	x1+=dx1*i;
	x2+=dx2*i;
	z1+=dz1*i;
	z2+=dz2*i;
      }
      while (dy1-->=0) {
	res+=(*span)(context,vert,x1.i32[1],x2.i32[1],y1,z1.i32[1],z2.i32[1]);
	y1--;
	x1+=dx1;
	x2+=dx2;
	z1+=dz1;
	z2+=dz2;
      }
    }
  }
ft_done:
  return res;
}
