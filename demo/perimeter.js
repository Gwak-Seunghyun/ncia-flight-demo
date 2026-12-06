'use strict';
function refreshPerimeter() {
  const study=state.clip?.perimeterStudy, panel=byId('perimeter-panel');
  panel.hidden=!study;
  if(!study)return;
  const mask=study.outsideMasks[state.frame];
  const outside=Array.from({length:9},(_,i)=>i).filter(i=>(mask & (1<<i))!==0);
  const current=frame(),detected=new Set();
  for(const cam of current.cams){
    const visible=new Set(cam.truth.map(o=>o.gt));
    for(const o of cam.obs)if(visible.has(o.gt))detected.add(o.gt);
  }
  const label=outside.map(droneID).join(' · ');
  byId('perimeter-now').textContent=outside.length
    ?'원 밖 '+outside.length+'대　'+label+'　·　현재 검출 '+outside.filter(i=>detected.has(i)).length+'대'
    :'원 밖 0대';
}
function drawInstallationCircle(ctx,pj) {
  const site=state.clip?.perimeterStudy;
  if(!site||!byId('installation-circle').checked)return;
  ctx.save();ctx.strokeStyle='#d4b57f';ctx.lineWidth=1.5;ctx.setLineDash([6,5]);ctx.beginPath();
  const [cx,cy]=site.centerXY;
  for(let i=0;i<=120;i++){
    const a=i*2*Math.PI/120,p=pj([cx+site.radiusM*Math.cos(a),cy+site.radiusM*Math.sin(a),0]);
    if(i===0)ctx.moveTo(...p);else ctx.lineTo(...p);
  }
  ctx.stroke();
  if(byId('truth-trails').checked){
    const mask=site.outsideMasks[state.frame];
    ctx.setLineDash([2,5]);ctx.lineWidth=1;
    for(const {gt,xyz} of frame().truth){
      if(!(mask&(1<<gt)))continue;
      const floor=pj([xyz[0],xyz[1],0]);
      ctx.beginPath();ctx.moveTo(...pj(xyz));ctx.lineTo(...floor);ctx.stroke();
      ctx.beginPath();ctx.arc(...floor,2.8,0,Math.PI*2);ctx.stroke();
    }
  }
  ctx.restore();
}
function jumpPerimeter(eventNumber) {
  const study=state.clip?.perimeterStudy;
  if(!study||![1,2].includes(eventNumber))return;
  state.selected=null;state.inspected=null;
  jumpToFrame(study.jumpFrames[eventNumber-1]);
}

function setPerimeterMotion(item) {
  const panel=byId('perimeter-motion');
  panel.hidden=!item.perimeterMotion;
  if(panel.hidden)return;
  byId('perimeter-motion-list').replaceChildren(...item.perimeterMotion.map(({camera,oldPan,newPan})=>
    el('li',null,'C'+camera+'　'+oldPan.toFixed(0)+'° → '+newPan.toFixed(0)+'°')));
}
