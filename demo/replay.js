'use strict';

// The same presentation instant drives camera pixels, annotations and the map.
// RGB and model measurements remain accessible at every native frame.
function sourceRate(clip) {
  const frames=clip.frames;
  return Math.round((frames.length-1)/(frames.at(-1).t-frames[0].t));
}
function displayRate(clip){return sourceRate(clip)>=30?60:30}
function observationCounts(f){
  let boxes=0,points=0;
  for(const c of f.cams)for(const o of c.obs){
    boxes++;
    for(const p of o.kps||[])if(p&&p.length>2&&p[2]>=visibilityThreshold)points++;
  }
  const measured=flightMap.estimates.get(f)||[];
  return {boxes,points,bodies:measured.length,means:measured.filter(isCameraMean).length};
}
const rotorColors = ['#50efff','#ffb255','#ee87ff','#9af07a'];
const visibilityThreshold = .5;
const add3=(a,b)=>a.map((v,k)=>v+b[k]);
const sub3=(a,b)=>a.map((v,k)=>v-b[k]);
const dot3=(a,b)=>a.reduce((s,x,k)=>s+x*b[k],0);
const cross3=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const scale3=(a,s)=>a.map(v=>v*s);
const unit3=a=>scale3(a,1/(Math.hypot(...a)||1));
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
function sensorBasis(cam) {
  const forward=unit3(cam.dir), [tl,tr,,bl]=cam.frustum.map(r=>scale3(r,1/dot3(r,forward)));
  return {tl, x:sub3(tr,tl), y:sub3(bl,tl), forward};
}
function reprojectUV(uv,a,b) {
  const ray=add3(a.tl,add3(scale3(a.x,uv[0]),scale3(a.y,uv[1])));
  const delta=sub3(scale3(ray,1/dot3(ray,b.forward)),b.tl);
  return [dot3(delta,b.x)/dot3(b.x,b.x),dot3(delta,b.y)/dot3(b.y,b.y)];
}
function matchedObservations(a,b) {
  const next=new Map(b.obs.map(o=>[o.local,o]));
  const matches=new Map();
  for(const o of a.obs){
    const n=next.get(o.local);
    if(o.local==null||!n||n.id!=null&&o.id!=null&&n.id!==o.id)continue;
    if(Math.hypot(...[0,1].map(k=>(o.box[k]+o.box[k+2]-n.box[k]-n.box[k+2])/2))>.28)continue;
    matches.set(o,n);
  }
  return matches;
}
function insideCircumcircle(p,a,b,c) {
  const ax=a[0]-p[0],ay=a[1]-p[1],bx=b[0]-p[0],by=b[1]-p[1],cx=c[0]-p[0],cy=c[1]-p[1];
  const det=(ax*ax+ay*ay)*(bx*cy-by*cx)-(bx*bx+by*by)*(ax*cy-ay*cx)+(cx*cx+cy*cy)*(ax*by-ay*bx);
  return det*((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))>1e-12;
}
function triangulate(coords) {
  const n=coords.length,p=[...coords,[-12,-8],[12,-8],[0,14]];
  let faces=[[n,n+1,n+2]];
  for(let i=0;i<n;i++){
    const kept=[],edges=new Map();
    for(const tri of faces){
      if(!insideCircumcircle(p[i],...tri.map(j=>p[j]))){kept.push(tri);continue}
      for(let k=0;k<3;k++){
        const a=tri[k],b=tri[(k+1)%3],key=Math.min(a,b)+'/'+Math.max(a,b);
        if(edges.has(key))edges.delete(key);else edges.set(key,[a,b]);
      }
    }
    for(const [a,b] of edges.values())kept.push([a,b,i]);
    faces=kept;
  }
  return faces.filter(f=>f.every(j=>j<n));
}
function warpTriangle(ctx,img,source,target) {
  const [a,b,c]=source,[A,B,C]=target;
  const u=sub3(b,a),v=sub3(c,a),U=sub3(B,A),V=sub3(C,A);
  const det=u[0]*v[1]-u[1]*v[0];if(Math.abs(det)<.0001)return;
  const xx=(U[0]*v[1]-V[0]*u[1])/det,xy=(V[0]*u[0]-U[0]*v[0])/det;
  const yx=(U[1]*v[1]-V[1]*u[1])/det,yy=(V[1]*u[0]-U[1]*v[0])/det;
  const center=A.map((v,k)=>(v+B[k]+C[k])/3);
  ctx.save();ctx.beginPath();
  target.forEach((p,i)=>{const d=sub3(p,center),l=Math.max(1,Math.hypot(...d));const x=p[0]+d[0]*.75/l,y=p[1]+d[1]*.75/l;if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y)});
  ctx.closePath();ctx.clip();ctx.transform(xx,yx,xy,yy,A[0]-xx*a[0]-xy*a[1],A[1]-yx*a[0]-yy*a[1]);
  ctx.drawImage(img,0,0);ctx.restore();
}
function canvasOf(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
class CameraReplay {
  constructor(desc){this.w=desc.w;this.h=desc.h;this.src=[0,1].map(()=>canvasOf(this.w,this.h));this.layers=[0,1].map(()=>canvasOf(this.w,this.h));this.output=canvasOf(this.w,this.h);this.index=-1}
  bind(ci,index,a,b) {
    const atlas=images[ci],imgs=[atlas.get(index),atlas.get(index+1)];
    if(imgs.some(v=>!v))return false;
    const {w,h}=this;
    imgs.forEach((img,i)=>{const [x,y]=atlas.region(index+i);this.src[i].getContext('2d').drawImage(img,x,y,w,h,0,0,w,h)});
    const first=sensorBasis(a),second=sensorBasis(b);
    const A=[[-.15,-.15],[1.15,-.15],[1.15,1.15],[-.15,1.15]],B=A.map(v=>reprojectUV(v,first,second));
    this.matches=matchedObservations(a,b);
    for(const [o,n] of this.matches){
      const boxUV=(box,x,y)=>[box[0]*(1-x)+box[2]*x,box[1]*(1-y)+box[3]*y];
      for(const xy of [[.5,.5],[0,0],[1,0],[1,1],[0,1]]){
        const p=boxUV(o.box,...xy),q=boxUV(n.box,...xy);
        if(A.some((v,i)=>Math.hypot((v[0]+B[i][0]-p[0]-q[0])*w/2,(v[1]+B[i][1]-p[1]-q[1])*h/2)<2))continue;
        A.push(p);B.push(q);
      }
    }
    this.tris=triangulate(A.map((p,i)=>mix(p,B[i],.5)));
    this.coords=[A,B].map(set=>set.map(([x,y])=>[x*w,y*h]));
    this.index=index;this.alpha=-1;return true;
  }
  rgb(ci,index,a,b,alpha){
    if(this.index!==index&&!this.bind(ci,index,a,b))return null;
    if(this.alpha===alpha)return this.output;
    const dst=this.coords[0].map((p,i)=>mix(p,this.coords[1][i],alpha));
    this.layers.forEach((layer,i)=>{
      const g=layer.getContext('2d');g.clearRect(0,0,this.w,this.h);
      for(const tri of this.tris)warpTriangle(g,this.src[i],tri.map(j=>this.coords[i][j]),tri.map(j=>dst[j]));
    });
    const g=this.output.getContext('2d');g.globalAlpha=1;g.drawImage(this.src[alpha<.5?0:1],0,0);g.drawImage(this.layers[0],0,0);
    g.globalAlpha=alpha;g.drawImage(this.layers[1],0,0);g.globalAlpha=1;
    this.alpha=alpha;return this.output;
  }
}
function drawKeypoints(ctx,obs,w,h,rect,large=false) {
  if(!obs.kps)return;
  const [x,y,X,Y]=rect||[0,0,1,1];
  for(const [i,p] of obs.kps.entries()){
    if(!p||p[2]<visibilityThreshold||!p.every(Number.isFinite))continue;
    const u=(p[0]-x)/(X-x),v=(p[1]-y)/(Y-y);
    if(u<0||u>1||v<0||v>1)continue;
    const r=large?2.6:1.45;
    ctx.beginPath();ctx.arc(u*w,v*h,r,0,Math.PI*2);ctx.fillStyle=rotorColors[i%4];ctx.fill();ctx.strokeStyle='#102028';ctx.lineWidth=large?.9:.45;ctx.stroke();
  }
}
function blendedObservation(o,n,alpha){
  if(!n||!alpha)return o;
  const kps=o.kps?.map((v,i)=>v&&n.kps?.[i]&&v[2]>=visibilityThreshold&&n.kps[i][2]>=visibilityThreshold?mix(v,n.kps[i],alpha):null);
  return {...o,box:mix(o.box,n.box,alpha),kps};
}
