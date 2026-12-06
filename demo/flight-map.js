'use strict';

const cameraColors = ['#f2b669', '#76c8ff', '#ab99ed', '#f58d9d', '#84dccb'];
const flightMap = {clip:null, tracks:[], meansOnly:false, focusCamera:null, estimates:new WeakMap(), centerCache:[], displayCenters:null, projections:[], sampleInterval:0};

function isCameraMean(p) {
  return p.fusion==='mean' && p.sourceCams?.length>=2;
}
function mapPredictions(f) {
  const rows=flightMap.estimates.get(f)||[];
  return flightMap.meansOnly ? rows.filter(isCameraMean) : rows;
}
function recordedPositions(index) {
  const rows=Array.from(flightMap.tracks[index].pred.values());
  return flightMap.meansOnly ? rows.filter(isCameraMean) : rows;
}
function hasMeasuredPose(p) {
  return p.rotors?.length>=3 && !['propagated','ambiguous','unavailable'].includes(p.poseStatus)
    && (p.poseCams==null || p.poseCams.length>0);
}
function syncMeanFilter() {
  const box=byId('mean-only');
  box.disabled=state.clip.cameras<2;
  flightMap.meansOnly=!box.disabled && box.checked;
}
function syncDisplayTrajectory() {
  flightMap.displayCenters=null;
  if(!byId('stabilize-position').checked || !flightMap.clip)return;
  const slot=flightMap.meansOnly?1:0;
  flightMap.centerCache[slot]??=estimateDisplayCenters(flightMap.clip.frames,flightMap.tracks,flightMap.meansOnly);
  flightMap.displayCenters=flightMap.centerCache[slot];
}
function displayCenter(entity,source){
  return source==='pred'&&flightMap.displayCenters ? flightMap.displayCenters.get(entity)||entity.xyz : entity.xyz;
}
function bindFlightMap(clip) {
  syncMeanFilter();
  flightMap.clip = clip;
  flightMap.focusCamera = null;
  flightMap.estimates = new WeakMap();
  flightMap.tracks = clip.frames.map(f => {
    const observedByCam=f.cams.map(cam=>new Set(cam.obs.filter(o=>o.id!=null).map(o=>String(o.id))));
    const positions=f.pred.filter(p=>{
      const cameras=p.sourceCams||p.cams||[];
      return p.id!=null && p.xyz?.length===3 && p.xyz.every(Number.isFinite) && p.fusion!=='propagated'
        && cameras.some(i=>observedByCam[i]?.has(String(p.id)));
    });
    flightMap.estimates.set(f,positions.filter(hasMeasuredPose));
    return {truth:new Map(f.truth.map(o=>[o.gt,o])),pred:new Map(positions.map(o=>[String(o.id),o]))};
  });
  flightMap.sampleInterval=clip.frames.length>1 ? clip.frames[1].t-clip.frames[0].t : 0;
  flightMap.projections=[new WeakMap(),new WeakMap()];
  flightMap.centerCache=[];
  syncDisplayTrajectory();
  const controls = byId('lens-cameras');
  controls.replaceChildren();
  clip.origins.forEach((_,i) => {
    const button = el('button',null,'C'+(i+1));
    button.style.setProperty('--cam-color',cameraColors[i]);
    button.title='카메라 '+(i+1)+' 시야만 보기 / 전체 복원';
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-pressed','false');
    button.onclick=() => {
      flightMap.focusCamera=flightMap.focusCamera===i?null:i;
      byId('frusta').checked=true;
      syncFrustumControls();
      redraw=true;
    };
    controls.append(button);
  });
  syncFrustumControls();
}

function syncFrustumControls() {
  const enabled=byId('frusta').checked;
  [...byId('lens-cameras').children].forEach((button,i)=>{
    button.disabled=!enabled;
    button.setAttribute('aria-pressed',String(enabled&&flightMap.focusCamera===i));
  });
}

function continuousSegment(a,b,dt,source) {
  return !!a&&!!b&&dt>0&&(source!=='pred'||!flightMap.meansOnly||(isCameraMean(a)&&isCameraMean(b)))&&(source==='truth'||Math.hypot(...a.xyz.map((v,k)=>v-b.xyz[k]))<Math.max(6,45*dt));
}

// Shape-preserving cubic interpolation through the recorded samples. Gaps and
// track reinitializations terminate the curve; the inputs stay unmodified.
function smoothPosition(entity, source, index, fraction) {
  const center=displayCenter(entity,source);
  if(fraction<=0)return center;
  const records=state.clip.frames, id=source==='truth'?entity.gt:String(entity.id);
  const at=j=>flightMap.tracks[j]?.[source].get(id);
  const next=at(index+1);
  if(!next)return center;
  const dt=records[index+1].t-records[index].t;
  if(!continuousSegment(entity,next,dt,source))return center;
  const before=at(index-1),after=at(index+2);
  const dt0=index>0?records[index].t-records[index-1].t:0;
  const dt2=index+2<records.length?records[index+2].t-records[index+1].t:0;
  const prevOK=continuousSegment(before,entity,dt0,source),afterOK=continuousSegment(next,after,dt2,source);
  // PCHIP interior slopes, including non-uniform output timestamps.
  function tangent(a,b,h1,h2) {
    if(a*b<=0)return 0;
    const w1=2*h2+h1,w2=h2+2*h1;
    return (w1+w2)/(w1/a+w2/b);
  }
  const t=fraction, t2=t*t,t3=t2*t;
  const nextCenter=displayCenter(next,source);
  const prevCenter=prevOK?displayCenter(before,source):null;
  const laterCenter=afterOK?displayCenter(after,source):null;
  return center.map((v,k)=>{
    const n=nextCenter[k],slope=(n-v)/dt;
    const m0=prevOK?tangent((v-prevCenter[k])/dt0,slope,dt0,dt):slope;
    const m1=afterOK?tangent(slope,(laterCenter[k]-n)/dt2,dt,dt2):slope;
    return (2*t3-3*t2+1)*v+(t3-2*t2+t)*dt*m0+(-2*t3+3*t2)*n+(t3-t2)*dt*m1;
  });
}

function drawFootprints(ctx,pj,frame,next,alpha) {
  if(!byId('frusta').checked)return;
  const focal=flightMap.focusCamera;
  for(let i=0;i<state.clip.cameras;i++){
    if(focal!==null&&focal!==i)continue;
    const cam=frame.cams[i], from=state.clip.origins[i], rays=cam.frustum;
    if(rays?.length!==4)continue;
    const newer=next?.cams[i]?.frustum;
    const dirs=rays.map((ray,k)=>{
      const v=interpolated(ray,newer?.[k],alpha),length=Math.hypot(...v);
      return v.map(x=>x/length);
    });
    const center=dirs.reduce((acc,v)=>acc.map((x,k)=>x+v[k]),[0,0,0]);
    const norm=Math.hypot(...center);for(let k=0;k<3;k++)center[k]/=norm;
    const depth=bounds.frustumDepth;
    const apex=pj(from);
    const corners=dirs.map(ray=>{
      const z=ray.reduce((s,x,k)=>s+x*center[k],0);
      return pj(from.map((x,k)=>x+ray[k]*depth/Math.max(.12,z)));
    });
    ctx.save();
    ctx.fillStyle=cameraColors[i];ctx.strokeStyle=cameraColors[i];
    for(let k=0;k<4;k++){
      const a=corners[k],b=corners[(k+1)%4];
      ctx.globalAlpha=focal===null?.034:.079;
      ctx.beginPath();ctx.moveTo(...apex);ctx.lineTo(...a);ctx.lineTo(...b);ctx.closePath();ctx.fill();
      ctx.globalAlpha=focal===null?.38:.85;
      ctx.lineWidth=focal===null?.85:1.55;
      ctx.beginPath();ctx.moveTo(...apex);ctx.lineTo(...a);ctx.lineTo(...b);ctx.stroke();
    }
    ctx.restore();
  }
}

// Signed plane normal of a rotor polygon, expressed in world coordinates.
// Pick the upward hemisphere for a consistent convention across model exports.
function planeNormal(vertices) {
  let n=[0,0,0];
  for(let i=0;i<vertices.length;i++)n=add3(n,cross3(vertices[i],vertices[(i+1)%vertices.length]));
  if(Math.hypot(...n)<1e-8)return null;
  return unit3(n[2]<0?scale3(n,-1):n);
}
function rotateOffset(v,q,inverse=false){
  const axis=scale3(q.slice(0,3),inverse?-1:1),t=scale3(cross3(axis,v),2);
  return add3(v,add3(scale3(t,q[3]),cross3(axis,t)));
}
function slerpOrientation(a,b,t){
  let cos=clamp(dot3(a,b),-1,1);
  if(cos<0){b=scale3(b,-1);cos=-cos}
  if(cos>.9995)return unit3(mix(a,b,t));
  const theta=Math.acos(cos),s=Math.sin(theta);
  return add3(scale3(a,Math.sin((1-t)*theta)/s),scale3(b,Math.sin(t*theta)/s));
}
function rotorVectors(obj,source,alpha) {
  if(obj.rotors?.length>=3){
    const id=source==='truth'?obj.gt:String(obj.id);
    const next=state.clip.frames[state.frame+1],neighbor=flightMap.tracks[state.frame+1]?.[source].get(id);
    const canBlend=next&&continuousSegment(obj,neighbor,next.t-frame().t,source)&&(source==='truth'||hasMeasuredPose(neighbor))&&neighbor.rotors?.length===obj.rotors.length;
    const offsets=obj.rotors.map(p=>sub3(p,obj.xyz));
    if(!canBlend||!alpha)return offsets;
    const nextOffsets=neighbor.rotors.map(p=>sub3(p,neighbor.xyz));
    if(obj.quat?.length!==4||neighbor.quat?.length!==4)return offsets.map((a,k)=>mix(a,nextOffsets[k],alpha));
    const q0=unit3(obj.quat),q1=unit3(neighbor.quat),orientation=slerpOrientation(q0,q1,alpha);
    return offsets.map((a,k)=>rotateOffset(mix(rotateOffset(a,q0,true),rotateOffset(nextOffsets[k],q1,true),alpha),orientation));
  }
  const counts=state.clip.rotorCounts||[];
  const n=obj.rotorCount||(source==='truth'?counts[obj.gt]:(counts.length&&counts.every(c=>c===counts[0])?counts[0]:0));
  return Number.isInteger(n)&&n>=3?Array.from({length:n},(_,k)=>[Math.cos((k+.5)*2*Math.PI/n),Math.sin((k+.5)*2*Math.PI/n),0]):[];
}
function drawAirframe(ctx,pj,obj,pos,source,color,focused,alpha) {
  const v=rotorVectors(obj,source,alpha);if(v.length<3)return;
  const center=pj(pos),origin=v.reduce((s,p)=>add3(s,scale3(p,1/v.length)),[0,0,0]);
  const rel=v.map(p=>sub3(p,origin)),raw=rel.map(p=>sub3(pj(add3(pos,p)),center));
  const radius=focused?16:source==='truth'?10:12;
  const scale=radius/Math.max(.001,...raw.map(p=>Math.hypot(...p)));
  const verts=raw.map(p=>add3(center,scale3(p,scale)));
  const normal=obj.rotors?.length>=3?planeNormal(rel):null;
  ctx.save();ctx.lineWidth=source==='truth'?1.35:(focused?3:2.6);ctx.strokeStyle=color;ctx.fillStyle=color;
  ctx.beginPath();verts.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();
  if(source==='pred'){ctx.save();ctx.globalAlpha*=.32;ctx.fill();ctx.restore()}
  ctx.setLineDash(source==='truth'?[3,3]:[]);ctx.stroke();
  if(normal){
    const length=Math.max(...rel.map(p=>Math.hypot(...p)))*1.55;
    const d=scale3(sub3(pj(add3(pos,scale3(normal,length))),center),scale);
    const end=add3(center,d),ln=Math.hypot(...d);
    line(ctx,center,end,color,source==='truth'?1.15:2.2,source==='truth'?[2,2]:[]);
    if(ln>3&&source==='pred'){
      const u=scale3(d,1/ln),back=sub3(end,scale3(u,Math.min(4,ln*.37))),side=scale3([-u[1],u[0]],1.9);
      ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(...add3(back,side));ctx.lineTo(...end);ctx.lineTo(...sub3(back,side));ctx.stroke();
    }
  }
  ctx.restore();
}
function drawCameraMount(ctx,pj,ci,pos,cam,newer,alpha,detail=false){
  const color=cameraColors[ci],ptz=state.mode.startsWith('ptz');
  const dir=unit3(interpolated(cam.dir,newer?.dir,alpha));
  const up=[0,0,1],right=unit3(cross3(dir,up)),vertical=unit3(cross3(right,dir));
  // Housings use a fixed display scale; the pole and frustum meet at the surveyed lens.
  const anchor=pj(pos),base=pj([pos[0],pos[1],bounds.groundZ]);
  const projUnit=Math.max(1e-4,Math.hypot(...sub3(pj(add3(pos,[1,0,0])),anchor)),Math.hypot(...sub3(pj(add3(pos,[0,1,0])),anchor)));
  const symbolSize=detail?16:9.5;
  const local=p=>add3(anchor,scale3(sub3(pj(add3(pos,p)),anchor),symbolSize/projUnit));
  const body=scale3(dir,-.78),mast=add3(body,scale3(right,-.86)),head=add3(mast,scale3(up,.95));
  const top=local(head),stem=add3(base,sub3(local(mast),anchor));
  ctx.save();
  ctx.fillStyle='#101b22';ctx.beginPath();ctx.ellipse(stem[0],stem[1]+1,5,2.3,0,0,2*Math.PI);ctx.fill();
  line(ctx,stem,top,'#293b47',4.6);line(ctx,[stem[0]-.65,stem[1]],[top[0]-.65,top[1]],'#aec0c8',2.1);
  line(ctx,top,local(add3(body,scale3(up,.95))),'#aebec7',3.2);
  line(ctx,local(add3(body,scale3(up,.95))),local(add3(body,scale3(up,.45))),'#586c78',3);
  const polygon=(verts,fill,stroke='#304752')=>{ctx.beginPath();verts.forEach((v,i)=>i?ctx.lineTo(...v):ctx.moveTo(...v));ctx.closePath();ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=stroke;ctx.lineWidth=.8;ctx.stroke()};
  if(ptz){
    const [x,y]=local(body),r=symbolSize*.68,g=ctx.createRadialGradient(x-r*.4,y-r*.55,.3,x,y,r);g.addColorStop(0,'#f6faf9');g.addColorStop(.52,'#bccbd1');g.addColorStop(1,'#516575');
    ctx.fillStyle=g;ctx.beginPath();ctx.ellipse(x,y,r*.94,r,0,0,2*Math.PI);ctx.fill();
    for(const s of [-1,1]){
      const arm=add3(body,scale3(right,s*.54));
      line(ctx,local(add3(arm,scale3(up,.6))),local(arm),'#a8b8c0',2);
    }
  }else{
    const vert=(d,x,y)=>local(add3(scale3(dir,d),add3(scale3(right,x),scale3(vertical,y))));
    polygon([vert(-1.2,-.48,.44),vert(-1.2,.48,.44),vert(0,.48,.44),vert(0,-.48,.44)],'#dce7e8');
    polygon([vert(-1.2,.48,.44),vert(-1.2,.48,-.42),vert(0,.48,-.42),vert(0,.48,.44)],'#8b9ea9');
    polygon([vert(0,-.48,.44),vert(0,.48,.44),vert(0,.48,-.42),vert(0,-.48,-.42)],'#516674');
  }
  const lens=r=>Array.from({length:14},(_,j)=>{const k=j/14*Math.PI*2;return local(add3(scale3(right,r*Math.cos(k)),scale3(vertical,r*Math.sin(k))))});
  polygon(lens(.43),'#182d3a','#b4c6ca');polygon(lens(.24),'#3d7f92','#316071');
  if(!detail)text(ctx,'C'+(ci+1),anchor[0]+9,Math.min(anchor[1]-6,top[1]-1),color,10);ctx.restore();
}

const truthColor='#a8b8c3';
const trailSeconds=5;

function estimateColor(p) {
  return gtOK(p.gt)?trackColor(p.id):palette.err;
}

// Clip both ends against the displayed replay time, including sub-frame playback.
function drawRecentTrails(ctx,pj,source,alpha) {
  const truth=source==='truth';
  if(!byId(truth?'truth-trails':'trails').checked)return;
  const frames=state.clip.frames, current=state.frame;
  const now=frames[current].t+alpha*((frames[current+1]?.t??frames[current].t)-frames[current].t);
  const cutoff=now-trailSeconds;
  let first=current;
  while(first>0 && frames[first].t>cutoff)first--;
  const paths=new Map();
  const currentMeans=!truth && flightMap.meansOnly?new Set(recordedPositions(current).map(p=>String(p.id))):null;
  for(let i=first;i<=current && i+1<frames.length;i++){
    const t0=frames[i].t,t1=frames[i+1].t;
    const left=Math.max(t0,cutoff),right=Math.min(t1,now);
    if(right<=left)continue;
    const next=flightMap.tracks[i+1][source];
    for(const [id,body] of flightMap.tracks[i][source]){
      if(currentMeans && !currentMeans.has(id))continue;
      const other=next.get(id);
      if(!continuousSegment(body,other,t1-t0,source))continue;
      const focused=matchesFocus(body,source),color=truth?truthColor:estimateColor(body);
      const key=id+'/'+color+'/'+focused;
      let item=paths.get(key);
      if(!item){item={path:new Path2D(),last:-2,focused,color};paths.set(key,item)}
      if(item.last!==i-1){
        const start=left===t0?displayCenter(body,source):smoothPosition(body,source,i,(left-t0)/(t1-t0));
        item.path.moveTo(...pj(start));
      }
      const end=right===t1?displayCenter(other,source):smoothPosition(body,source,i,(right-t0)/(t1-t0));
      item.path.lineTo(...pj(end));
      item.last=i;
    }
  }
  ctx.save();ctx.lineCap=truth?'butt':'round';ctx.lineJoin='round';
  ctx.setLineDash(truth?[4,4]:[]);ctx.lineWidth=truth?1.25:2.6;
  const soloTruth=truth && byId('truth-only').checked;
  for(const {path,color,focused} of paths.values()){
    ctx.strokeStyle=color;
    ctx.globalAlpha=truth ? (focused ? (soloTruth ? .8 : .48) : .22) : (focused ? 1 : .42);
    ctx.stroke(path);
  }
  ctx.restore();
}

function drawMountDetail(ctx,w,fr,next,alpha){
  const ci=flightMap.focusCamera??(state.clip.cameras===1?0:null);
  if(ci===null||w<310)return;
  const cam=fr.cams[ci],other=next?.cams[ci],ptz=state.mode.startsWith('ptz');
  const width=114,height=91,x=w-width-10,y=9;
  ctx.save();ctx.fillStyle='#222c21eb';ctx.strokeStyle='#59654d';ctx.beginPath();ctx.roundRect(x,y,width,height,6);ctx.fill();ctx.stroke();
  text(ctx,'C'+(ci+1)+(ptz?'  PTZ 마운트':'  고정 마운트'),x+8,y+15,cameraColors[ci],10);
  const dir=cam.dir,az=Math.atan2(dir[1],dir[0])-.79,cs=Math.cos(az),sn=Math.sin(az);
  const project=([a,b,c])=>[x+width*.57+14*(-a*sn+b*cs),y+height-8-13*c+2.2*(a*cs+b*sn)];
  drawCameraMount(ctx,project,ci,[0,0,3.05],cam,other,alpha,true);
  ctx.restore();
}

function cameraNames(cameras) {
  return cameras.map(i=>'C'+(i+1)).join(' + ');
}
function trackCaption(p) {
  const pos=p.sourceCams||[],pose=p.poseCams||[];
  const positionText=p.fusion==='propagated'?'관측 공백 · 예측 위치':
    pos.length>1?'위치 평균 '+cameraNames(pos):'위치 '+(cameraNames(pos)||'단일 관측');
  const poseText=p.poseStatus==='ambiguous'?'자세 평균 불확정':pose.length>1&&p.rotors?.length?'자세 평균 '+cameraNames(pose)+(p.poseAmbiguous?' (카메라 간 편차 큼)':''):
    pose.length?'자세 '+cameraNames(pose):(p.fusion==='propagated'||p.poseStatus==='propagated')&&p.rotors?.length?'마지막 관측 자세':'현재 자세 관측 없음';
  return positionText+'　·　'+poseText;
}
function chooseModelTrack(id) {
  state.inspected=id==null?null:String(id);
  const row=frame().pred.find(p=>String(p.id)===state.inspected);
  state.selected=row&&gtOK(row.gt)?row.gt:null;
  refresh();
}
function matchesFocus(obj,source='pred'){
  if(state.inspected!==null&&source==='pred')return key(obj.id)===state.inspected;
  return state.selected==null||obj.gt===state.selected;
}
function updateInspector(f){
  const multi=state.clip.cameras>1, section=byId('model-inspector'),select=byId('track-select');
  section.hidden=!multi || !anyEstimateLayer();
  if(section.hidden)return;
  const selected=state.inspected;
  const visible=recordedPositions(state.frame);
  const records=visible.map(p=>[String(p.id),gid(p.id)]);
  if(selected!==null&&!records.some(([id])=>id===selected))records.push([selected,gid(selected)+' · 관측 공백']);
  const sig=JSON.stringify(records);
  if(select.dataset.options!==sig){
    select.replaceChildren(new Option('3D ID 선택',''),...records.map(([id,name])=>new Option(name,id)));
    select.dataset.options=sig;
  }
  select.value=selected??'';
  const count=visible.filter(isCameraMean).length;
  byId('map-tally').textContent=flightMap.meansOnly?'교차 평균 '+count+'개 표시':'위치 '+visible.length+'개 · 자세 '+visible.filter(hasMeasuredPose).length+'개 · 교차 평균 '+count+'개';
  const row=f.pred.find(p=>key(p.id)===selected),detail=byId('track-evidence');
  detail.hidden=selected===null;
  if(selected!==null){
    if(!row){detail.textContent=gid(selected)+'　현재 3D 추정 없음';return}
    const xyz=row.xyz.map((v,k)=>'XYZ'[k]+' '+v.toFixed(1)).join('　')+' m';
    const truth=byId('ground').checked?f.truth.find(g=>gtOK(row.gt)&&g.gt===row.gt):null;
    const error=truth?'　·　정답과 거리 '+Math.hypot(...sub3(row.xyz,truth.xyz)).toFixed(2)+' m':'';
    const shown=flightMap.displayCenters?.get(row);
    const display=shown?'　·　표시 위치 '+shown.map(v=>v.toFixed(1)).join(', ')+' m':'';
    detail.textContent=gid(row.id)+'　'+trackCaption(row)+'　·　원 추정 '+xyz+error+display;
  }
}
function comparisonDescription(a){
  const samples=a.common_slots.toLocaleString('ko-KR');
  const distance=x=>x==null?'자료 없음':x.toFixed(2)+' m';
  const coverage='전체 기체·시각 중 10 m 이내 위치를 식별한 비율 '+a.before_localized_10m_pct.toFixed(1)+'% → '+a.after_localized_10m_pct.toFixed(1)+'%.';
  if(!a.common_slots)return '두 버전에 공통으로 대응하는 기체·시각이 없습니다. '+coverage;
  const overlap=a.common_multiview_slots?' 이 중 교차 평균 '+a.common_multiview_slots.toLocaleString('ko-KR')+'건의 중앙값은 '+distance(a.before_multiview_median_m)+' → '+distance(a.after_multiview_median_m)+'입니다.':'';
  return '두 버전 모두 한 기체와 한 추정이 대응한 '+samples+'건에서 이전 → 현재 중앙값 '+distance(a.before_median_m)+' → '+distance(a.after_median_m)+', 90백분위 '+distance(a.before_p90_m)+' → '+distance(a.after_p90_m)+'. '+coverage+overlap;
}
