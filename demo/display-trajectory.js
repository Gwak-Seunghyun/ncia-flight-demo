'use strict';

// Retrospective display coordinates. Only already-observed model tracks enter a fit.
function estimateDisplayCenters(frames, tracks, meansOnly=false, radiusSeconds=0.35) {
  const result=new WeakMap();
  if(frames.length<2 || !(radiusSeconds>0))return result;
  const step=(frames.at(-1).t-frames[0].t)/(frames.length-1);
  const active=new Map();

  function finish(samples) {
    if(samples.length<3)return; // The recorded endpoints already define a straight segment.
    let left=0,right=0;
    for(let i=0;i<samples.length;i++){
      const current=samples[i];
      while(current.t-samples[left].t>radiusSeconds)left++;
      while(right+1<samples.length && samples[right+1].t-current.t<=radiusSeconds)right++;
      if(right-left<2)continue;
      const offsets=[],weights=[];
      for(let j=left;j<=right;j++){
        const x=(samples[j].t-current.t)/radiusSeconds;
        offsets.push(x);
        weights.push(Math.exp(-2*x*x));
      }
      // Local linear regression preserves constant velocity even at segment ends.
      function fit(){
        let sw=0,sx=0,sxx=0;
        const sy=[0,0,0],sxy=[0,0,0];
        for(let k=0;k<weights.length;k++){
          const w=weights[k],x=offsets[k],p=samples[left+k].row.xyz;
          sw+=w;sx+=w*x;sxx+=w*x*x;
          for(let axis=0;axis<3;axis++){sy[axis]+=w*p[axis];sxy[axis]+=w*x*p[axis]}
        }
        const determinant=sw*sxx-sx*sx;
        if(determinant<=1e-10)return null;
        return {center:sy.map((v,k)=>(sxx*v-sx*sxy[k])/determinant),
                slope:sy.map((v,k)=>(sw*sxy[k]-sx*v)/determinant)};
      }
      const initial=fit();
      if(!initial)continue;
      const residuals=offsets.map((x,k)=>{
        const p=samples[left+k].row.xyz;
        return Math.hypot(...p.map((v,axis)=>v-initial.center[axis]-x*initial.slope[axis]));
      });
      const sorted=residuals.slice().sort((a,b)=>a-b);
      const limit=Math.max(0.02,1.5*sorted[sorted.length>>1]);
      for(let k=0;k<weights.length;k++){
        if(residuals[k]>limit)weights[k]*=limit/residuals[k];
      }
      result.set(current.row,(fit()||initial).center);
    }
  }

  for(let i=0;i<frames.length;i++){
    const present=tracks[i].pred;
    for(const [id,segment] of active){
      const row=present.get(id),prev=segment.at(-1),dt=frames[i].t-prev.t;
      if(!row || (meansOnly && !(row.fusion==='mean' && row.sourceCams?.length>=2)) ||
         dt<=0 || dt>1.6*step || Math.hypot(...row.xyz.map((v,k)=>v-prev.row.xyz[k]))>=Math.max(6,45*dt)){
        finish(segment);active.delete(id);
      }
    }
    for(const [id,row] of present){
      if(meansOnly && !(row.fusion==='mean' && row.sourceCams?.length>=2))continue;
      if(!active.has(id))active.set(id,[]);
      active.get(id).push({t:frames[i].t,row});
    }
  }
  for(const segment of active.values())finish(segment);
  return result;
}
