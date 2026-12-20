'use strict';
const modes=[['fixed1','단일 고정','fixed1-09'],['ptz1','단일 PTZ','ptz1-09'],['fixedX','교차 고정','fixedX-3-09'],['ptzX','교차 PTZ','ptzX-3-09']];
function showScope(scope){
 const isFlight=scope==='flight';
 if(!isFlight&&scope!=='pilot')return;
 const data=window.researchResults[scope];
 for(const b of document.querySelectorAll('[data-scope]'))b.setAttribute('aria-pressed',String(b.dataset.scope===scope));
 document.querySelector('#sample-note').textContent=isFlight?'드론 9대 · 30초 · 30Hz · 전체 8,109건':'후보 12개 · 비행별 30초 · 10Hz · 전체 32,508건';
 document.querySelector('#interpretation').textContent=isFlight?'12개 후보 중 두 지표 모두 교차 PTZ가 1위인 조건은 2개였습니다. 이 가운데 선정한 비행을 30Hz로 다시 녹화한 결과입니다.':'후보 전체에서는 교차 PTZ가 가장 자주 검출했고, 단일 PTZ가 3m 이내 위치를 가장 자주 추정했습니다. 위치 파악률의 분모에는 미검출 기체도 포함됩니다.';
 document.querySelector('#stats').replaceChildren(...modes.map(([key,label,slug])=>{
  const tr=document.createElement('tr'),th=document.createElement('th');th.scope='row';th.textContent=label;tr.append(th);
  for(const metric of ['seen','within3']){
   const td=document.createElement('td');td.textContent=data[key][metric].toFixed(2)+'%';
   if(data[key][metric]===Math.max(...Object.values(data).map(row=>row[metric])))td.className='best';
   tr.append(td);
  }
  const td=document.createElement('td');
  if(isFlight){
   const a=document.createElement('a');a.href='demo/index.html?scene='+slug+'-joint';a.textContent='재생';a.setAttribute('aria-label',label+' 발표 비행 재생');td.append(a);
  }
  tr.append(td);return tr;
 }));
}
for(const b of document.querySelectorAll('[data-scope]'))b.onclick=()=>showScope(b.dataset.scope);
showScope('flight');
for(const v of document.querySelectorAll('.why-video video'))v.addEventListener('play',()=>{
 const r=v.closest('figure').getBoundingClientRect();
 if(r.top<0||r.bottom>innerHeight)scrollTo({top:scrollY+r.top-Math.max(0,(innerHeight-r.height)/2),behavior:'smooth'});
});
