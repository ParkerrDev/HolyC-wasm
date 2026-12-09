class CGrDepthSpan
{
  I64 first,last,cross,z1,z2,z,dz;
};

U0 GrSpanExtents(I64 a,I64 b,I64 c,I64 *amin,I64 *amax,I64 *cmin,I64 *cmax)
{
  if (a<*amin) *amin=a;
  if (a>*amax) *amax=a;
  if (b<*amin) *amin=b;
  if (b>*amax) *amax=b;
  if (c<*cmin) *cmin=c;
  if (c>*cmax) *cmax=c;
}

U0 GrSpanNearest(CGrDepthSpan *s,I64 a,I64 c,I64 *nearest)
{
  I64 dist=SqrI64(ClampI64(a,s->first,s->last)-a)+SqrI64(s->cross-c);
  if (dist<*nearest) *nearest=dist;
}

Bool GrSpanClip(CGrDepthSpan *s,I64 width,I64 height,Bool screen,
	I64 left,I64 right,I64 top,I64 bottom)
{//Clip in window coordinates first. Depth keeps the unclipped slope.
  I64 lo=0,hi=0,dx;
  if (s->cross<0) return FALSE;
  if (s->last<s->first) {
    SwapI64(&s->first,&s->last);
    SwapI64(&s->z1,&s->z2);
  }
  if (s->last<0) return FALSE;
  if (s->first<0) {
    lo=-s->first;s->first=0;
  }
  if (screen) {
    s->first+=left;s->last+=left;
    if (s->first>right) return FALSE;
    if (s->last>right) {
      hi=s->last-right;s->last=right;
    }
    s->cross+=top;
    if (!(0<=s->cross<=bottom) || s->last<0) return FALSE;
  }
  if (s->first>=width || s->cross>=height) return FALSE;
  dx=s->last+hi-(s->first-lo);
  s->dz=0;
  if (dx) s->dz=(s->z2-s->z1)<<32/dx;
  s->z=s->z1<<32+lo*s->dz;
  if (s->last>=width) s->last=width-1;
  return TRUE;
}

I64 GrDepthSolid(U8 *dst,I32 *depth,I64 cnt,I64 z,I64 dz,I64 color,I64 step=1)
{//Paint a solid color wherever the depth test passes.
  I64 res=0,cur_z;
  U8 *end=dst+cnt*step;
  while (dst<end) {
    cur_z=z>>32;
    if (0<=cur_z<=*depth) {
      *depth=cur_z;*dst=color;
      res++;
    }
    dst+=step;depth+=step;z+=dz;
  }
  return res;
}

class CGrLineTask
{//The window coverage and random source belonging to a drawing task.
  U16 *cover,win_z;
  U64 *seed,*counter;
  U32 *flags;
  U16 (*rand)();
  Bool (*visible)(CDC *,CTask *,Bool,I64,I64);
};

U16 GrDitherRoll(U64 *seed,U32 *flags,U64 *counter,U16 (*next)())
{
  U64 v;
  if (!counter) return (*next)();
  v=RandSeedMix(*seed);
  if (!(*flags&1<<TASKf_NONTIMER_RAND)) v^=*counter;
  *seed=v;
  return v&0xFFFF;
}

U0 GrSpanPut(U8 *dst,I64 mode,U8 color,U8 bg,I64 *collisions)
{
  switch (mode) {
    case ROPB_XOR: *dst^=color; break;
    case ROPB_COLLISION:
      if (*dst!=TRANSPARENT && *dst!=bg) (*collisions)++;
      break;
    case ROPB_EQU: case ROPB_MONO: *dst=color; break;
  }
}

I64 GrDepthPixels(CGrDepthSpan *s,U8 *dst,I32 *depth,I64 step,U32 color,U8 bg,
      I64 *collisions,U64 *prob,CGrLineTask *task,I64 cell_step,CDC *live,I64 idx,Bool vert)
{//The coverage pointer starts at the first cell crossed by the span.
  I64 first=s->first,last=s->last,z=s->z,dz=s->dz,cur_z,i,res=0;
  CTask *win=NULL;
  U64 *seed=task->seed,*counter=task->counter;
  U32 *flags=task->flags;
  U16 (*next)();
  U16 w1=color,w2=color>>16,w=w1,*cover=task->cover,win_z=task->win_z;
  U8 mode=w1>>8;
  Bool dither=color&(ROPF_DITHER|ROPF_PROBABILITY_DITHER)!=0,
	probability=color&ROPF_PROBABILITY_DITHER!=0,clear=!cover,plot=TRUE;
  next=task->rand;
  if (live) {win=live->win_task;clear=(*task->visible)(live,win,vert,first,s->cross);}
  if (cover) {
    if (vert) cover+=first>>3*TEXT_COLS+s->cross>>3;
    else cover+=s->cross>>3*TEXT_COLS+first>>3;
    clear=win_z>=*cover;
  }
  if (dither) {
    w2=w2&255|w1&0xFF00;
    if (probability) {
      if (GrDitherRoll(seed,flags,counter,next)<*prob) w=w2;
    } else if ((first^s->cross)&1) w=w2;
  }
  if (!live && !mode && !cover && !dither)
    return GrDepthSolid(dst,depth,last-first+1,z,dz,w,step);
  if (!live && !cover && (!mode && dither || mode==ROPB_XOR)) {
    for (i=first;i<=last;i++) {
      cur_z=z>>32;
      if (0<=cur_z<=*depth) {
	*depth=cur_z;
	if (mode==ROPB_XOR) *dst^=w;
	else *dst=w;
	res++;
      }
      if (probability) {
	if (GrDitherRoll(seed,flags,counter,next)<*prob) w=w2;
	else w=w1;
      } else if (dither) w^=w1^w2;
      dst+=step;depth+=step;z+=dz;
    }
    return res;
  }
  if (live) {
    for (i=first;i<=last;i++) {
      if (clear) {
	if (depth) {
	  cur_z=z>>32;plot=0<=cur_z<=*depth;
	  if (plot) *depth=cur_z;
	}
	if (plot) {
	  dst=live->body+idx;
	  GrSpanPut(dst,mode,w,bg,collisions);
	  res++;
	}
      }
      if (probability) {
	if (GrDitherRoll(seed,flags,counter,next)<*prob) w=w2;
	else w=w1;
      } else if (dither) w^=w1^w2;
      if (vert) step=live->width_internal;
      idx+=step;
      if (!((i+1)&7) && i<last) clear=(*task->visible)(live,win,vert,i+1,s->cross);
      if (depth) depth+=step;
      z+=dz;
    }
    return res;
  }
  for (i=first;i<=last;i++) {
    cur_z=z>>32;
    if (clear && 0<=cur_z<=*depth) {
      *depth=cur_z;
      GrSpanPut(dst,mode,w,bg,collisions);
      res++;
    }
    if (probability) {
      if (GrDitherRoll(seed,flags,counter,next)<*prob) w=w2;
      else w=w1;
    } else if (dither) w^=w1^w2;
    if (cover && !((i+1)&7) && i<last) {
      cover+=cell_step;clear=win_z>=*cover;
    }
    dst+=step;depth+=step;z+=dz;
  }
  return res;
}

I64 GrDepthPlain(U8 *body,I32 *depth,I64 stride,Bool vert,I64 a,I64 b,
	I64 c,I64 z1,I64 z2,U8 color)
{//A fully visible solid span can start directly at its first pixel.
  I64 step=1,idx,tmp,dz=0;
  if (a>b) {
    tmp=a;a=b;b=tmp;
    tmp=z1;z1=z2;z2=tmp;
  }
  if (b>a && z1!=z2) dz=(z2-z1)<<32/(b-a);
  if (vert) {idx=a*stride+c;step=stride;}
  else idx=c*stride+a;
  return GrDepthSolid(body+idx,depth+idx,b-a+1,z1<<32,dz,color,step);
}

class CGrLineDC
{//Member offsets of the drawing surface.
  I64 size[2],width_internal,color,bkcolor,dither_probability_u16,
	cur[2],collision_cnt,nearest_dist,min[2],max[2];
};

class CGrLineWin
{//Window bounds in pixel coordinates and its three scroll offsets.
  I64 lo[2],hi[2],scroll[3];
};

I64 GrLineDraw(U8 *dc,CGrLineDC *d,U8 *win,CGrLineWin *w,U8 *body,I32 *depth,
      CGrLineTask *task,U32 flags,Bool vert,I64 a,I64 b,I64 c,I64 z1,I64 z2)
{//Draw a span on a surface with the supplied memory layout.
  CGrDepthSpan s;
  I64 j=!vert,width=*(dc+d->size[vert])(I32 *),height=*(dc+d->size[j])(I32 *),
	stride=*(dc+d->width_internal)(I32 *),
	color=*(dc+d->color)(U32 *),bg=*(dc+d->bkcolor)(U8 *),
	idx,step=1,cell_step=1,last,off,left=0,right=0,top=0,bottom=0;
  I32 *db;
  U8 *dst;
  CDC *live=NULL;
  if (vert) {step=stride;cell_step=TEXT_COLS;}
  if (!(flags&(DCF_RECORD_EXTENTS|DCF_LOCATE_NEAREST|DCF_DONT_DRAW|DCF_SCRN_BITMAP)) &&
	!(color&(ROPF_DITHER|ROPF_PROBABILITY_DITHER|0xFF00)) &&
	0<=a<width && 0<=b<width && 0<=c<height && step>0) {
    if (!task->visible) return GrDepthPlain(body,depth,stride,vert,a,b,c,z1,z2,color);
    if (vert) last=stride*width;
    else last=stride*height;
    if ((body+last<=dc || body>=dc+sizeof(CDC)) &&
	  (depth+last<=dc || depth>=dc+sizeof(CDC)))
      return GrDepthPlain(body,depth,stride,vert,a,b,c,z1,z2,color);
  }
  if (flags&DCF_SCRN_BITMAP) {
    left=*(win+w->lo[vert])(I64 *);right=*(win+w->hi[vert])(I64 *);
    top=*(win+w->lo[j])(I64 *);bottom=*(win+w->hi[j])(I64 *);
    off=*(win+w->scroll[vert])(I64 *);a+=off;b+=off;
    c+=*(win+w->scroll[j])(I64 *);
    off=*(win+w->scroll[2])(I64 *);z1+=off;z2+=off;
  }
  if (flags&DCF_RECORD_EXTENTS)
    GrSpanExtents(a,b,c,dc+d->min[vert],dc+d->max[vert],dc+d->min[j],dc+d->max[j]);
  s.first=a;s.last=b;s.cross=c;s.z1=z1;s.z2=z2;
  if (!GrSpanClip(&s,width,height,flags&DCF_SCRN_BITMAP!=0,
	left,right,top,bottom)) return 0;
  if (flags&DCF_LOCATE_NEAREST)
    GrSpanNearest(&s,*(dc+d->cur[vert])(I32 *),*(dc+d->cur[j])(I32 *),dc+d->nearest_dist);
  if (flags&DCF_DONT_DRAW) return 0;
  if (vert) idx=stride*s.first+s.cross;
  else idx=stride*s.cross+s.first;
  db=depth+idx;dst=body+idx;last=(s.last-s.first)*step;
  if (task->visible && (flags&DCF_SCRN_BITMAP || color>>8&255>ROPB_MONO || step<=0 ||
	dst+last>=dc && dst<dc+sizeof(CDC) || db+last+1>dc && db<dc+sizeof(CDC))) live=dc;
  return GrDepthPixels(&s,dst,db,step,color,bg,dc+d->collision_cnt,
	dc+d->dither_probability_u16,task,cell_step,live,idx,vert);
}
