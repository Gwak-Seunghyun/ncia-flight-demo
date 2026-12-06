'use strict';

const estimateLayers = ['position-layer','pose-layer','trails','forecast-layer'];
let previousMapLayers = null;

function anyEstimateLayer() {
  return estimateLayers.some(id => byId(id).checked);
}

function syncMapLayers() {
  byId('truth-only').checked = byId('truth-trails').checked && !anyEstimateLayer();
  byId('forecast-seconds').disabled = !byId('forecast-layer').checked;
  byId('forecast-status').hidden = byId('forecast-help').hidden = !byId('forecast-layer').checked;
}

function setTruthOnly(enable) {
  const truth = byId('truth-trails');
  if (enable) {
    previousMapLayers = {truth:truth.checked, estimates:estimateLayers.map(id => byId(id).checked)};
    truth.checked = true;
    estimateLayers.forEach(id => {byId(id).checked=false});
  } else {
    truth.checked = previousMapLayers?.truth ?? true;
    const comparison = previousMapLayers?.estimates.some(Boolean) ? previousMapLayers.estimates : [true,true,true,false];
    estimateLayers.forEach((id,i) => {byId(id).checked=comparison[i]});
    previousMapLayers = null;
  }
  syncMapLayers();
}

function refreshMapLayers() {
  syncMapLayers();
  if (state.clip) {refresh();renderInstant()}
}

// The forecast overlay reads only raw positions up to the selected native replay frame.
// It deliberately bypasses sub-frame interpolation and retrospective display stabilization.
function recordedProjections() {
  const i=state.frame, frames=flightMap.clip.frames, now=frames[i].t;
  const cache=flightMap.projections[flightMap.meansOnly ? 1 : 0];
  if (cache.has(frames[i])) return cache.get(frames[i]);
  const result=[];
  for (const [id,current] of flightMap.tracks[i].pred) {
    if (flightMap.meansOnly && !isCameraMean(current)) continue;
    let last=current, count=1, sumT=0, sumTT=0, span=0;
    const sumD=[0,0,0], sumTD=[0,0,0];
    for (let j=i-1;j>=0;j--) {
      const t=frames[j].t-now, dt=frames[j+1].t-frames[j].t;
      if (t < -1.001 || dt>1.6*flightMap.sampleInterval) break;
      const prior=flightMap.tracks[j].pred.get(id);
      if (!continuousSegment(prior,last,dt,'pred')) break;
      count++; sumT+=t; sumTT+=t*t; span=-t;
      for (let k=0;k<3;k++) {
        const d=prior.xyz[k]-current.xyz[k];
        sumD[k]+=d;
        sumTD[k]+=t*d;
      }
      last=prior;
    }
    if (span<.999 || count<3) continue;
    const denom=count*sumTT-sumT*sumT;
    const velocity=sumD.map((d,k)=>(count*sumTD[k]-sumT*d)/denom);
    result.push({row:current,origin:current.xyz,velocity});
  }
  cache.set(frames[i],result);
  return result;
}

const forecastInk='#f2c981';
function drawRecordedProjections(ctx,pj) {
  const seconds=Number(byId('forecast-seconds').value);
  const projections=recordedProjections();
  ctx.save();
  for (const {row,origin,velocity} of projections) {
    const start=pj(origin), end=pj(origin.map((v,k)=>v+seconds*velocity[k]));
    ctx.globalAlpha=matchesFocus(row)? .96 : .28;
    line(ctx,start,end,forecastInk,1.8,[8,3,2,3]);
    ctx.strokeStyle=forecastInk;
    point(ctx,start[0],start[1],2.5,forecastInk,false);
    ctx.fillStyle=trackColor(row.id);
    ctx.lineWidth=1.6;
    ctx.beginPath();ctx.moveTo(end[0],end[1]-4);ctx.lineTo(end[0]+4,end[1]);
    ctx.lineTo(end[0],end[1]+4);ctx.lineTo(end[0]-4,end[1]);ctx.closePath();ctx.fill();ctx.stroke();
    if (projections.length===1 || (state.selected!==null || state.inspected!==null) && matchesFocus(row))
      text(ctx,gid(row.id)+' +'+seconds+'초',end[0]+7,end[1]-3,forecastInk,11);
  }
  ctx.restore();
  const note=projections.length ? '예상 '+projections.length+'개' : '연속 관측 1초 대기';
  const status=byId('forecast-status');
  if (status.textContent!==note) status.textContent=note;
}
