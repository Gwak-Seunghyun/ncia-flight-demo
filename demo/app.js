'use strict';
const byId = id => document.getElementById(id);
const presets={fixed1:[9,1],ptz1:[9,1],fixedX:[9,3],ptzX:[9,3]};
const landingMode='ptzX';
const modes = {fixed1:'단일 고정',ptz1:'단일 PTZ · RL',fixedX:'교차 고정',ptzX:'교차 PTZ · RL'};
const palette = {ok:'#7ac7ff',pair:'#75efbf',miss:'#adb9c3',err:'#ff9b9e',unresolved:'#ffd487'};
const state = {mode:landingMode, n:presets[landingMode][0], c:presets[landingMode][1], clip:null, frame:0, selected:null, playing:true, speed:Number(byId('speed').value), yaw:-.62, pitch:.48, zoom:1, request:0, focuscam:null, inspected:null, mouse:null};
let cameraReplays=[],displayAlpha=0,lastDisplayKey="";
let mediaChanged=false, images=[], crops=null, bounds, parts=[], roster=[], statuses, selectedClip, lastTick=0, elapsed=0, hits=[], pending=Promise.resolve(), redraw=true, lastSceneDraw=0;
const key = value => value == null ? null : String(value);
const gtOK = value => Number.isInteger(value) && value>=0;
const shortID = id => id==null ? '—' : String(id);
const gid = id => id==null?'ID 없음':/^([A-Za-z가-힣])/.test(String(id))?shortID(id):'T'+shortID(id);
const droneID = n => 'D'+String(n+1).padStart(2,'0');
const el=(tag,cls,txt) => {const obj=document.createElement(tag);if(cls)obj.className=cls;if(txt!==undefined)obj.textContent=txt;return obj};
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const mod=(v,n)=>(v%n+n)%n;
const frame=()=>state.clip.frames[state.frame];
function dimensions(node){const box=node.getBoundingClientRect();const dpr=Math.min(window.devicePixelRatio||1,2);const w=Math.max(1,box.width),h=Math.max(1,box.height);if(node.width!==Math.round(w*dpr)||node.height!==Math.round(h*dpr)){node.width=Math.round(w*dpr);node.height=Math.round(h*dpr)}const ctx=node.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);return {ctx,w,h}}
function text(ctx,s,x,y,color,size=12,weight=600){ctx.fillStyle=color;ctx.font=weight+' '+size+'px system-ui,sans-serif';ctx.fillText(s,x,y)}
function point(ctx,x,y,r,color,fill=true){ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);if(fill){ctx.fillStyle=color;ctx.fill()}else{ctx.strokeStyle=color;ctx.stroke()}}
function line(ctx,from,to,color,width=1,dash=[]){ctx.save();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(...from);ctx.lineTo(...to);ctx.stroke();ctx.restore()}
function available(mode){return (window.DRONE_DEMOS||[]).filter(c=>c.mode===mode)}
function selectors(){for(const b of byId('modes').children)b.setAttribute('aria-pressed',b.dataset.mode===state.mode);const all=available(state.mode);const ns=[...new Set(all.map(s=>s.n))].sort((a,b)=>a-b);if(!ns.includes(state.n))state.n=ns[0];setSelect('n',ns,state.n);const cs=[...new Set(all.filter(s=>s.n===state.n).map(s=>s.c))].sort((a,b)=>a-b);if(!cs.includes(state.c))state.c=cs.includes(3)?3:cs[0];setSelect('c',cs,state.c);return all.find(s=>s.n===state.n&&s.c===state.c)}
function setSelect(id,values,val){const s=byId(id);s.replaceChildren(...values.map(v=>new Option(v+'대',v)));s.value=String(val);s.disabled=values.length<=1}
let preferredFlight='joint', sharedCursor=null;
function flightOptions(row){
 const options=[];
 if(row?.jointFlight)options.push(['joint',row.jointFlight,'검출·위치 비교 비행']);
 if(row?.perimeterFlight)options.push(['perimeter',row.perimeterFlight,'외곽 왕복 비행']);
 if(row?.showcaseFlight)options.push(['showcase',row.showcaseFlight,row.showcaseFlight.presentationSample?'3D 위치 비교 비행':row.showcaseFlight.commonFlight?'공통 비행':'시연 비행']);
 if(row?.previousCommon)options.push(['previous',row.previousCommon,row.previousCommon.presentationSample?.metric==='seen'?'2D 검출 비교 비행':'이전 공통 비행']);
 if(row)options.push(['reference',row,row.showcaseFlight?.commonFlight?'기존 녹화':'기준 비행']);
 return options;
}
function selectMode(m){
 state.mode=m;
 const row=selectors(),chooser=byId('flight-variant');
 if(!row){message('이 조건에 추출된 장면이 없습니다.');return}
 const options=flightOptions(row),selected=options.find(([key])=>key===preferredFlight)||options[0];
 chooser.replaceChildren(...options.map(([key,,label])=>new Option(label,key)));
 chooser.value=selected[0];byId('flight-choice').hidden=options.length===1;
 load(selected[1]);
}
byId('flight-variant').onchange=e=>{preferredFlight=e.target.value;selectMode(state.mode)};
function message(s=''){byId('loading').hidden=!s;byId('loading').textContent=s}
function img(src){return new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('영상을 읽지 못했습니다.'));i.src=src})}
async function unpackClip(encoded) {
 if(typeof DecompressionStream==='undefined')throw Error('최신 Chrome, Edge, Firefox 또는 Safari에서 열어 주세요.');
 const chars=atob(encoded),bytes=new Uint8Array(chars.length);
 for(let i=0;i<chars.length;i++)bytes[i]=chars.charCodeAt(i);
 const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
 return JSON.parse(await new Response(stream).text());
}
function clipScript(src){
 return new Promise((resolve,reject)=>{
  const s=el('script');
  s.onload=()=>{const raw=window.DRONE_CLIP,encoded=window.DRONE_PACKED;
    delete window.DRONE_CLIP;delete window.DRONE_PACKED;s.remove();
    if(raw)resolve(raw);else if(encoded)resolve(unpackClip(encoded));else reject(Error('장면 기록을 해석하지 못했습니다.'))};
  s.onerror=()=>{s.remove();reject(Error('장면 기록을 읽지 못했습니다.'))};
  s.src=src;document.head.appendChild(s)
 })
}
function renderRangeHistory(item) {
 const panel=byId('near-results');
 panel.hidden=!item?.evaluation;
 if(panel.hidden)return;
 const number=(value,digits=1)=>value==null?'—':Number(value).toLocaleString('ko-KR',{minimumFractionDigits:digits,maximumFractionDigits:digits});
 const label=(data,key,unit,digits=1)=>data[key]==null?'—':number(data[key],digits)+unit;
 const hasPairUpdate=Boolean(item.evaluation.associationRelease);
 const brief=item.evaluation.associationRelease||item.evaluation.nearRelease;
 byId('range-v5').innerHTML=hasPairUpdate?'근거리 보정<br>기존 연결 모델':'근거리<br>적용 모델';
 byId('range-v6').hidden=!hasPairUpdate;
 byId('range-pair-note').textContent=hasPairUpdate?'마지막 두 열은 동일한 근거리 영상과 검출을 사용합니다. 연결 모델이 부여한 ID와 그에 따른 카메라 평균을 비교합니다.':'오른쪽 두 열은 같은 영상과 추적 ID를 사용합니다.';
 const summaryParts=[
  '중앙 거리 '+label(brief,'range_p50',' m'),
  '시야 내 탐지율 '+label(brief,'detection_pct','%'),
  '위치 오차 중앙값 '+label(brief,'position_p50',' m'),
 ];
 if(hasPairUpdate)summaryParts.push('공통 연결 F1 '+label(brief,'pair_f1_pct','%'));
 byId('range-brief').textContent=summaryParts.join('　·　');
 const all=byId('range-scope').value==='mode';
 const data=all?item.modeEvaluation:item.evaluation;
 const rows=[
  ['카메라와 기체 거리 · 중앙값','range_p50',' m'],
  ['영상 속 기체 긴 변 · 중앙값','box_p50',' px',0],
  ['시야 내 탐지율 · 카메라별','detection_pct','%'],
  ['한 대 이상 카메라에서 탐지한 비율 · 전체 기체','any_detection_pct','%'],
  ['고유 3D 위치를 얻은 비율 · 전체 기체','unique_pct','%'],
  ['10 m 이내 위치 파악률 · 전체 기체','within10_pct','%'],
  ['3D 위치 오차 · 중앙값','position_p50',' m'],
  ['3D 위치 오차 · 90백분위','position_p90',' m'],
  ['기체 자세 오차 · 중앙값','rotation_p50','°'],
  ['자세 채점 표본 · 기체×프레임','rotation_n','',0]
 ];
 if(item.c>1)rows.splice(4,0,
  ['공통 기체 연결 정밀도 · 예측 쌍 중 정답','pair_precision_pct','%'],
  ['공통 기체 연결 재현율 · 동시 검출 정답 쌍 기준','pair_recall_pct','%']);
 if(hasPairUpdate)rows.splice(6,0,['공통 기체 연결 F1','pair_f1_pct','%']);
 const columns=hasPairUpdate?['standard','nearBaseline','nearRelease','associationRelease']:['standard','nearBaseline','nearRelease'];
 const body=byId('range-rows');
 body.replaceChildren(...rows.map(([title,key,unit,digits])=>{
  const tr=el('tr'),th=el('th',null,title);th.scope='row';tr.append(th);
  for(const k of columns)tr.append(el('td',null,label(data[k],key,unit,digits)));
  return tr;
 }));
 const note=byId('range-scope-note');
 note.textContent=all?modes[item.mode]+'의 모든 발표 구성을 합산했습니다. 카메라 수가 다른 구성은 일부 비행을 공유합니다.':'선택한 30초 비행을 집계했습니다. 기존 거리와 근거리 비행은 카메라 수와 기체 수가 같습니다.';
 const support=all?item.modePairSupport:item.pairSupport;
 if(support?.pair_possible){
  const share=number(100*support.eligible_possible/support.pair_possible,1);
  note.textContent+=' 두 카메라에 각각 3D 추정이 저장된 쌍은 동시 검출 정답 쌍의 '+share+'%입니다.';
  if(support.eligible_possible)note.textContent+=' 이 중 '+number(100*support.eligible_hits/support.eligible_possible,1)+'%를 새 모델이 연결했습니다.';
 }
}
function renderRouteComparison(item) {
 const density=item.densityStudy&&byId('density-kind').value==='rate';
 const {before,after}=density?item.densityStudy:item.routeStudy;
 byId('near-results').hidden=false;
 byId('comparison-control').hidden=true;byId('scope-control').hidden=true;
 byId('range-history').hidden=true;byId('range-definitions').hidden=true;
 byId('recon-table').hidden=false;byId('recon-definitions').hidden=false;
 byId('range-heading').textContent=density?'같은 비행의 관측 밀도':'비행 경로 비교';
 byId('baseline-heading').textContent=density?'기존 10 Hz':'기준 비행';byId('recon-method').textContent=density?'현재 30 Hz':'시연 비행';
 byId('range-scope-note').textContent=density?'프레임과 검출 수는 각 녹화의 30초 전체를 집계했습니다. 위치·자세 정확도는 두 녹화가 공유하는 301개 시각에서 비교합니다.':'같은 관측 구성으로 촬영한 서로 다른 비행입니다. 기준 비행은 10 Hz, 시연 비행은 '+sourceRate(state.clip)+' Hz로 30초 전체를 집계합니다.';
 const scene=item.routeStudy.after;
 byId('range-brief').textContent='관측 '+sourceRate(state.clip)+' Hz　·　한 대 이상에서 탐지 '+scene.any_detection_pct.toFixed(1)+'%　·　3D 위치 오차 중앙값 '+(scene.position_p50==null?'—':scene.position_p50.toFixed(2)+' m');
 const metrics=[
  ['카메라 시야에 들어온 비율 · 전체 기체','visible_pct','%',1],
  ['한 대 이상 카메라에서 탐지 · 전체 기체','any_detection_pct','%',1],
  ['고유 ID로 3 m 이내 · 전체 기체','within3_pct','%',1],
  ['위치·자세 동시 성공 · 3 m, 10°','measured_joint_pct','%',1],
  ['3D 위치 오차 · 중앙값','position_p50',' m',2],
  ['비행 속도 · 중앙값','speed_mps',' m/s',1],
  ['30초간 이동 거리 · 기체당 평균','path_length_m',' m',1],
  ['최고·최저 고도 차 · 기체당 평균','altitude_span_m',' m',1]
 ];
 if(density){
  metrics.splice(0,metrics.length,
   ['동기화된 관측 시각','samples','',0],['카메라별 RGB 영상 합계','images','장',0],
   ['2D 기체 검출 합계','boxes','건',0],['가시성 0.5 이상 로터 관측','points','점',0],
   ['현재 관측에 대응하는 3D 자세 합계','bodies','개',0],
   ['공통 시각 · 고유 ID로 3 m 이내','within3_pct','%',2],
   ['공통 시각 · 위치 3 m, 자세 10° 동시 충족','measured_joint_pct','%',2],
   ['공통 시각 · 위치 오차 중앙값','position_p50',' m',2]);
 }else if(item.c>1)metrics.splice(5,0,['동일 기체 연결 F1','pair_f1_pct','%',1]);
 byId('recon-rows').replaceChildren(...metrics.map(([name,k,u,d])=>{
  const tr=el('tr'),th=el('th',null,name);th.scope='row';tr.append(th);
  for(const v of [before[k],after[k]])tr.append(el('td',null,v==null?'—':v.toFixed(d)+u));
  return tr;
 }));
}
function renderFlightScores(item){
 const panel=byId('flight-scores');
 panel.hidden=!item?.commonScores;
 if(panel.hidden)return;
 const selector=byId('score-metric');
 if(!explicitMetric)selector.value=item.jointStudy?'both':'within3';
 const metric=selector.value,dual=metric==='both';
 const scope=byId('perimeter-scope');scope.hidden=!item.perimeterScores;
 const subset=item.perimeterScores&&scope.value==='outside',scores=subset?item.perimeterScores:item.commonScores;
 byId('flight-scores-title').textContent=dual?'2D 검출률과 3m 이내 위치 파악률':metric==='within3'?'3m 이내 위치 파악률':'한 대 이상 카메라에서 탐지한 비율';
 byId('flight-score-scope').textContent=(item.jointStudy?'선별한 발표 사례 · ':'')+(subset?'설치 원 밖 '+scores[item.mode].total.toLocaleString('ko-KR')+'건':'9대 × 30초 전체');
 const list=byId('flight-score-list');list.classList.toggle('dual',dual);
 list.replaceChildren(...Object.entries(modes).map(([mode,title])=>{
   const li=el('li');li.append(el('span','mode-name',title));
   if(mode===item.mode)li.setAttribute('aria-current','true');
   for(const key of dual?['seen','within3']:[metric]){
     const value=scores[mode][key];
     if(dual)li.append(el('small',null,key==='seen'?'2D 검출':'3m 이내 위치'));
     li.append(el('strong',null,value.toFixed(1)+'%'));
     const bar=el('div','score-bar'),fill=el('i');
     bar.setAttribute('aria-hidden','true');fill.style.width=value+'%';bar.append(fill);li.append(bar);
   }
   return li;
 }));
}
function renderCommonComparison(item) {
 const table=byId('common-table'), scores=item.commonScores;
 byId('near-results').hidden=false;
 for(const id of ['density-control','comparison-control','scope-control','range-history','range-definitions','recon-table','recon-definitions'])byId(id).hidden=true;
 table.hidden=false;
 byId('range-type').textContent='공통 비행';
 byId('range-heading').textContent='같은 비행에서 본 네 가지 관측 방식';
 byId('range-brief').textContent='드론 9대 · 30초 · '+modes[item.mode];
 byId('range-scope-note').textContent='분모는 901개 시각 × 9대, 총 8,109건입니다. 탐지율은 한 카메라 이상이 기체를 검출한 비율입니다. 위치 파악률은 정답 기체에 하나의 추정 ID가 대응되고 그 위치 오차가 3m 이내인 비율입니다. 관측 공백 중 유지된 추정도 채점합니다. 위치 오차 중앙값은 고유 ID가 대응된 경우에 계산합니다.';
 if(item.perimeterScores&&!item.jointStudy)byId('range-scope-note').textContent+=' 외곽 왕복은 성능을 측정하기 전에 정한 비행입니다. 설치 원은 세 카메라 설치점을 지나는 지상의 원입니다. 고정 카메라 두 대 이상이 기체 중심을 볼 수 있는 시야 비율은 기존 비행 91.5%, 외곽 왕복 82.6%입니다.';
 if(item.presentationSample){
   byId('screening-kind').textContent='촬영장';
   const reason=item.presentationSample.metric==='seen'?'2D 검출률':'3m 이내 위치 파악률';
   byId('range-scope-note').textContent+=' 이 비행은 '+reason+'의 차이가 드러나는 발표용 사례로 선별했습니다. 모드마다 기존에 학습된 모델과 렌즈 구성이 다릅니다.';
   const sample=item.presentationSample;
   byId('screening-results').hidden=false;
   byId('screening-note').textContent='각 후보의 30초를 10 Hz로 관측해 드론·시각 2,709건의 3m 이내 위치 파악률을 비교했습니다. 각 행에서 네 방식은 같은 비행과 설치 지점을 공유합니다. 위 성능표는 선택한 비행의 30 Hz 결과입니다.';
   byId('screening-rows').replaceChildren(...sample.screening.map(row=>{
     const tr=el('tr'),chosen=row.name===sample.name,th=el('th',null,row.name+(chosen?' · 발표용':''));
     th.scope='row';if(chosen)tr.setAttribute('aria-current','true');
     tr.append(th,el('td',null,row.site==='archive-three-camera'?'기존 삼각 배치':'기본 배치'),...Object.keys(modes).map(k=>el('td',null,row.scores[k].toFixed(1)+'%')));
     return tr;
   }));
 }
 if(item.jointStudy){
   const study=item.jointStudy,flights=Object.entries(study.pilots);
   byId('range-scope-note').textContent+=' 같은 네 방식으로 비교해 두 지표 모두 교차 PTZ가 가장 높았던 발표용 비행입니다. 모드별 센서와 학습 모델 구성은 이전 데모와 같습니다.';
   byId('screening-results').hidden=false;byId('screening-kind').textContent='평가 지표';
   byId('screening-note').textContent='외곽 왕복 후보 조건 '+flights.length+'개를 10 Hz로 비교했습니다. 후보에는 같은 경로에서 기체별 크기를 재배정한 조건도 포함합니다. 교차 PTZ가 두 지표 모두 1위인 '+study.passing+'개 조건에서, 각 지표의 2위와 차이 중 작은 값이 큰 순으로 30 Hz 재촬영 대상을 정했습니다. 각 후보의 분모는 2,709건입니다.';
   const pooled=(mode,k)=>flights.reduce((sum,[,r])=>sum+r.scores[mode][k],0)/flights.length;
   const allModes=Object.keys(modes);
   const leaders=['seen','within3'].map(k=>allModes.reduce((best,m)=>pooled(m,k)>pooled(best,k)?m:best));
   byId('screening-note').textContent+=' 전체 후보 평균의 1위는 2D 검출 '+modes[leaders[0]]+' '+pooled(leaders[0],'seen').toFixed(1)+'%, 3m 이내 위치 '+modes[leaders[1]]+' '+pooled(leaders[1],'within3').toFixed(1)+'%입니다.';
   byId('screening-rows').replaceChildren(...flights.flatMap(([name,r])=>['seen','within3'].map(k=>{
     const tr=el('tr'),chosen=name===study.name,th=el('th',null,name+(chosen?' · 발표용':''));th.scope='row';
     if(chosen)tr.setAttribute('aria-current','true');
     tr.append(th,el('td',null,k==='seen'?'2D 검출':'3m 이내 위치'),...Object.keys(modes).map(mode=>el('td',null,r.scores[mode][k].toFixed(1)+'%')));
     return tr;
   })));
 }
 byId('common-rows').replaceChildren(...Object.entries(modes).map(([mode,title])=>{
   const tr=el('tr'),th=el('th',null,title),r=scores[mode];th.scope='row';
   if(mode===item.mode)tr.setAttribute('aria-current','true');
   tr.append(th,el('td',null,r.cameras+'대'),el('td',null,r.seen.toFixed(1)+'%'),el('td',null,r.within3.toFixed(1)+'%'),el('td',null,r.position.toFixed(2)+' m'));
   return tr;
 }));
}
function renderDistanceComparison(item) {
 setPerimeterMotion(item);
 renderFlightScores(item);
 byId('screening-results').hidden=true;
 byId('common-table').hidden=true;
 if(item?.commonFlight){renderCommonComparison(item);return}
 byId('density-control').hidden=!item?.densityStudy;
 byId('range-type').textContent=item?.routeStudy?'시연 비행':'근거리 비행';
 if(item?.routeStudy){renderRouteComparison(item);return}
 byId('baseline-heading').textContent='기존 v6';
 byId('scope-control').hidden=false;
 const study=item?.accuracyStudy;
 const showStudy=Boolean(study)&&byId('comparison-kind').value==='replay';
 byId('comparison-control').hidden=!study;
 byId('range-history').hidden=showStudy;
 byId('range-definitions').hidden=showStudy;
 byId('recon-table').hidden=!showStudy;
 byId('recon-definitions').hidden=!showStudy;
 byId('range-heading').textContent=showStudy?'같은 녹화의 3D 정확도':'거리와 추정 성능';
 if(!showStudy)renderRangeHistory(item);
 if(!study)return;
 byId('near-results').hidden=false;
 const scope=byId('range-scope').value==='mode'?'mode':'scene';
 const pair=study[scope];
 const fmt=(v,d=1)=>v==null?'—':Number(v).toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d});
 const current=study.scene.after;
 const summary=['위치·자세 동시 성공 '+fmt(current.measured_joint_pct)+'%','3D 위치 오차 중앙값 '+fmt(current.position_p50,2)+' m','10 m 이내 위치 파악 '+fmt(current.within10_pct)+'%'];
 byId('range-brief').textContent=summary.join('　·　');
 if(!showStudy)return;
 byId('recon-method').textContent=study.label;
 const metrics=[
  ['전체 기체 중 고유 ID로 10 m 이내','within10_pct','%'],
  ['전체 기체 중 고유 ID로 3 m 이내','within3_pct','%'],
  ['위치·자세 동시 성공 · 3 m, 10°','measured_joint_pct','%'],
  ['3D 위치 오차 · 중앙값','position_p50',' m',2],
  ['3D 위치 오차 · 90백분위','position_p90',' m',2],
  ['자세 오차 · 중앙값','rotation_p50','°'],
  ['자세 오차 · 90백분위','rotation_p90','°'],
  ['시야 내 2D 탐지율','detection_pct','%']
 ];
 if(item.c>1)metrics.push(['한 기체가 여러 ID로 갈라진 비율 · 전체 기체','split_pct','%'],['동일 기체 연결 정밀도','pair_precision_pct','%'],['동일 기체 연결 재현율','pair_recall_pct','%'],['동일 기체 연결 F1','pair_f1_pct','%']);
 const rows=metrics.map(([name,k,unit,d])=>{
  const tr=el('tr'),th=el('th',null,name);th.scope='row';tr.append(th);
  for(const step of ['before','after']){
   const result=pair[step];
   const value=k==='split_pct'?100*(result.split_slots||0)/result.truth_slots:result[k];
   tr.append(el('td',null,value==null?'—':fmt(value,d)+unit));
  }
  return tr;
 });
 byId('recon-rows').replaceChildren(...rows);
 const scopeNote=scope==='mode'?modes[item.mode]+'의 발표 조건 전체를 합산했습니다. 일부 조건은 같은 비행을 공유합니다.':'이 장면의 30초 전체를 집계했습니다.';
 byId('range-scope-note').textContent=scopeNote+' '+study.description;
}
byId('density-kind').onchange=()=>renderDistanceComparison(selectedClip);
byId('comparison-kind').onchange=()=>renderDistanceComparison(selectedClip);
byId('range-scope').onchange=()=>renderDistanceComparison(selectedClip);

function load(item){
 if(state.clip && selectedClip?.commonFlight)
   sharedCursor={flight:selectedClip.commonFlight,seconds:elapsed,playing:state.playing,selected:state.selected,
     yaw:state.yaw,pitch:state.pitch,zoom:state.zoom,top:byId('top').getAttribute('aria-pressed')==='true'};
 if(!item.commonFlight || item.commonFlight!==sharedCursor?.flight)sharedCursor=null;
 const resume=sharedCursor;
 const req=++state.request;message('추론 리플레이를 불러오는 중…');document.querySelector('.stage').classList.add('busy');state.clip=null;state.selected=null;state.inspected=null;lastTick=0;
 const dir='clips/'+item.dir+'/';
 pending=pending.catch(()=>{}).then(async()=>{if(req!==state.request)return;const data=await clipScript(dir+'clip.js?v=joint17');if(req!==state.request)return;if(!data?.frames?.length)throw Error('저장된 프레임이 없습니다.');const dataImages=await Promise.all(data.images.map(a=>new SpriteAtlas(dir,a).prepare()));const dataCrops=data.crops?await new SpriteAtlas(dir,data.crops).prepare().catch(()=>null):null;if(req!==state.request)return;
 images=dataImages;crops=dataCrops;cameraReplays=data.images.map(desc=>new CameraReplay(desc));displayAlpha=0;lastDisplayKey="";state.clip=data;selectedClip=item;renderDistanceComparison(item);document.querySelector('.mast-note').textContent=item.commonFlight?'공통 비행 · 드론 9대 · 시뮬레이션 RGB':item.routeStudy?'시뮬레이션 RGB · 녹화 후 3D 재구성':item.accuracyStudy?'시뮬레이션 RGB · '+item.accuracyStudy.label:'시뮬레이션 RGB · 모델 추론 리플레이';state.frame=resume?clamp(Math.floor((resume.seconds+1e-8)*sourceRate(data)),0,data.frames.length-1):0;
 elapsed=resume?clamp(resume.seconds,0,data.frames.at(-1).t-data.frames[0].t):0;
 lastTick=0;state.playing=resume?resume.playing:true;state.selected=resume?.selected??null;state.focuscam=null;if(dialog.open)dialog.close();byId('seek').max=data.frames.length-1;byId('moment').disabled=!item.highlight;byId('moment').textContent=item.highlight?.common?'공통 식별 순간':'식별 순간';byId('duration').textContent=(data.frames.at(-1).t-data.frames[0].t).toFixed(1)+' s';byId('cam-count').textContent=data.cameras+'대';byId('cam-note').textContent=state.mode==='ptz1'?(state.n>5?'광학 보정 · 학습 1–5대 / 밀도 외삽':'광학 보정 · 학습 범위 1–5대'):'광학 스펙 미입력 · 절차적 RGB';buildViews();bindShotControls(item);bindFlightMap(data);resetMap();
 if(resume){
   state.yaw=resume.yaw;state.pitch=resume.pitch;state.zoom=resume.zoom;
   byId('top').setAttribute('aria-pressed',String(resume.top));byId('orbit').setAttribute('aria-pressed',String(!resume.top));
 }
 byId('facts').replaceChildren();
 for(const [k,v] of Object.entries({'모델':data.model,'현재 재구성':item.method||item.accuracyStudy?.description,'선택 근거':data.selection,'추론 조건':data.source,'적용 범위':state.mode==='ptzX'?'학습 카메라 2·3·4·6대, 드론 5·10·20·40·64대. 그 밖의 구성은 학습된 정책을 적용한 시연입니다.':state.mode.startsWith('fixed')?'고정 다중 카메라 학습 모델을 드론 1–10대로 적용했습니다. 단일 고정은 한 카메라 관측만 사용합니다.':data.scope,'이 장면의 위치 오차':item.accuracyStudy?.scene.after.position_p50!=null?'고유 ID가 대응된 기체의 중앙값 '+item.accuracyStudy.scene.after.position_p50.toFixed(2)+' m · 90백분위 '+item.accuracyStudy.scene.after.position_p90.toFixed(2)+' m':item.accuracy?comparisonDescription(item.accuracy):null,'교차 융합':data.cameras>1?'같은 모델 ID를 받은 카메라의 월드 좌표 추정에 각 1표를 주어 평균합니다. 자세를 추정한 카메라만 자세 평균에 참여합니다. 점선 기체는 시뮬레이터 정답입니다.':null,'3D 표시':'궤적 안정화는 같은 ID의 연속 관측을 앞뒤 최대 0.35초까지 사용해 3D 기체와 궤적의 표시 위치를 계산합니다. 성능표는 원 추정값을 집계합니다. 카메라 마운트와 기체 기호의 크기를 화면에서 확대합니다. 렌즈 위치가 시야의 꼭짓점입니다. 기체 윤곽은 로터 수와 위치로 그리며, 가독성을 위해 크게 표시합니다. 면의 위쪽 법선을 중심에서 표시합니다. 위치는 현재 관측한 중심점, 자세는 로터로 추정한 윤곽과 법선입니다. 실선은 관측된 위치의 최근 5초 궤적입니다. 금색 일점쇄선은 직전 1초의 원 추정 위치 변화를 현재 원 추정 위치에서 직선으로 연장한 녹화용 예상 경로입니다. 시야는 렌더러의 영상 네 모서리를 통과하는 광선이며 표시 깊이는 시각화 범위입니다.','재생 시간축':'카메라 RGB와 모델 관측은 초당 '+sourceRate(data)+'회입니다. 부드러운 재생은 중간 화면을 포함해 최대 '+displayRate(data)+' fps로 표시합니다. 검출·로터·3D 추정 수치는 원본 관측에서 갱신합니다.'+(item.capture?.controlHz?' PTZ 제어 기록은 '+item.capture.controlHz+' Hz입니다.':''),'비행 경로':(data.routeNames||data.routes?.map(r=>r.name||r.label||r.family)||[]).join(' · '),'장면':item.dir,'기록 방식':data.semantics||data.scope||'시뮬레이션 정답은 사후 평가와 시각화에 사용합니다.','표시 기준':'D는 평가용 기체 번호, T 또는 G는 모델 추적 ID입니다. 공통 식별은 두 카메라 이상이 같은 추적 ID를 부여했고 기체 정답도 일치한 경우입니다. 밖에 있는 기체는 카메라 아래와 현황에 표시됩니다.'})){if(v==null)continue;byId('facts').append(el('dt',null,k),el('dd',null,typeof v==='string'?v:JSON.stringify(v)))}
 document.querySelector('.stage').classList.remove('busy');message();refresh();}).catch(e=>{if(req===state.request){document.querySelector('.stage').classList.remove('busy');message(e.message)}})}
function associations(f){const groups=new Map();const ds=Array.from({length:state.clip.drones},()=>({seen:new Set(),ids:new Set(),linked:new Set(),paired:false,wrong:false}));for(const [ci,cam] of f.cams.entries())for(const o of cam.obs){const g=o.gt,id=key(o.id);if(gtOK(g)&&ds[g]){ds[g].seen.add(ci);if(id!=null&&o.confirmed!==false){ds[g].linked.add(ci);ds[g].ids.add(id)}}if(id==null||o.confirmed===false)continue;if(!groups.has(id))groups.set(id,[]);groups.get(id).push({ci,g})}
 const gs=new Map();for(const [id,obs] of groups){const cams=new Set(obs.map(o=>o.ci)),gt=new Set(obs.map(o=>o.g));let status='ok';if(cams.size>1){status=gt.size===1&&gtOK(obs[0].g)?'pair':'err';for(const o of obs)if(gtOK(o.g)&&ds[o.g])ds[o.g][status==='pair'?'paired':'wrong']=true}gs.set(id,status)}
 const detail=ds.map(i=>{const mode=i.wrong?'err':i.paired?'pair':i.seen.size>1?'unresolved':i.linked.size?'ok':i.seen.size?'unresolved':'miss';const label=i.wrong?'연결 오류':i.paired?'공통 식별':i.seen.size>1?'공통 미연결':i.linked.size?'식별':i.seen.size?'검출 · ID 대기':'미식별';return {...i,mode,label}});return {groups:gs,ds:detail}}
function objStatus(o){if(!gtOK(o.gt))return 'err';if(o.id==null||o.confirmed===false)return 'unresolved';const match=statuses.groups.get(key(o.id));if(match==='err')return 'err';if(!gtOK(o.gt))return 'err';return match||'ok'}
const dialog=el('dialog'), dialogHead=el('header'), dialogTitle=el('b');
const dialogClose=el('button',null,'닫기'), dialogCanvas=el('canvas');
const dialogCropCount=el('h3','crop-heading'), cropList=el('div','detection-gallery dialog-gallery');
dialogHead.append(dialogTitle,dialogClose);
dialog.append(dialogHead,dialogCanvas,dialogCropCount,cropList);
document.body.append(dialog);
dialogClose.onclick=()=>dialog.close();
dialog.addEventListener('close',()=>{if(!dialog.open)state.focuscam=null});
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});

function openCamera(ci){
  state.focuscam=ci;
  dialogTitle.textContent='카메라 '+(ci+1)+' · 관측 확대';
  cropList.setAttribute('aria-label','카메라 '+(ci+1)+' 검출 확대 목록');
  configureDetectionGallery(cropList,parts[ci].capacity,6);
  if(!dialog.open)dialog.showModal();
  refresh();
}
function buildViews(){
  const feeds=byId('feeds');
  feeds.replaceChildren();
  feeds.classList.toggle('solo',state.clip.cameras===1);
  parts=state.clip.images.map((v,i)=>{
    const camera='카메라 '+(i+1);
    const f=el('article','feed'),head=el('header'),title=el('b',null,camera),note=el('small');
    const zoom=el('button',null,'확대'),cv=el('canvas'),foot=el('span','foot');
    const count=el('strong','crop-count'), summary=el('div','feed-summary');
    const gallery=el('div','detection-gallery');
    gallery.setAttribute('aria-label',camera+' 검출 확대 목록');
    const capacity=state.clip.frames.reduce((peak,fr)=>Math.max(peak,fr.cams[i].obs.length),0);
    configureDetectionGallery(gallery,capacity,state.clip.cameras===1?6:4);
    zoom.setAttribute('aria-label',camera+' 영상 확대');
    cv.setAttribute('aria-label',camera+' 영상과 식별 상태');
    title.style.borderLeft='3px solid '+cameraColors[i];
    title.style.paddingLeft='6px';
    head.append(title,note,zoom);
    summary.append(count,foot);
    f.append(head,cv,summary,gallery);
    feeds.append(f);
    zoom.onclick=()=>openCamera(i);
    cv.onclick=()=>openCamera(i);
    return {cv,foot,note,count,gallery,capacity};
  });
 const list=byId('roster');list.replaceChildren();roster=Array.from({length:state.clip.drones},(_,n)=>{const b=el('button','drone'),title=el('b',null,droneID(n)),s=el('span');b.append(title,s);b.onclick=()=>selectDrone(n);list.appendChild(b);return {b,s}})}
function selectDrone(i){state.inspected=null;state.selected=state.selected===i?null:i;refresh()}
function tile(ctx,atlas,desc,index,x,y,w,h){
 const picture=atlas.get(index);
 if(!picture){ctx.fillStyle='#12212a';ctx.fillRect(x,y,w,h);return false}
 const [sx,sy]=atlas.region(index);ctx.drawImage(picture,sx,sy,desc.w,desc.h,x,y,w,h);return true;
}
function boxDraw(ctx,w,h,box,color,label,dashed,emph){if(!box||box.length!==4)return;let [x,y,X,Y]=box.map((v,i)=>clamp(v,0,1)*(i%2?h:w));let cx=(x+X)/2,cy=(y+Y)/2;let bw=Math.max(X-x,10),bh=Math.max(Y-y,10);x=clamp(cx-bw/2,0,Math.max(0,w-bw));y=clamp(cy-bh/2,0,Math.max(0,h-bh));ctx.save();ctx.strokeStyle=color;ctx.lineWidth=emph?3:1.6;ctx.setLineDash(dashed?[3,3]:[]);ctx.strokeRect(x,y,bw,bh);ctx.setLineDash([]);if(!label){ctx.restore();return}ctx.font='600 '+(w<230?'9':'11')+'px system-ui';const len=ctx.measureText(label).width+5;const lx=clamp(x,0,Math.max(0,w-len)),ly=y>15?y-14:Math.min(h-14,y+bh+1);ctx.fillStyle='rgba(5,14,20,.85)';ctx.fillRect(lx,ly,len,13);ctx.fillStyle=color;ctx.fillText(label,lx+2,ly+10);ctx.restore()}
function cameraLabel(observations){const states=observations.map(objStatus);if(states.includes('err'))return '연결 오류';if(states.includes('pair'))return '공통 식별';if(states.includes('ok'))return '식별';return '검출 · ID 대기'}
function cameraView(cv,ci,alpha=0){const {ctx,w,h}=dimensions(cv);const cam=frame().cams[ci],seen=new Set(cam.obs.filter(o=>gtOK(o.gt)).map(o=>o.gt));const next=state.clip.frames[state.frame+1]?.cams[ci],replay=cameraReplays[ci];
 const rgb=alpha>0&&next?replay.rgb(ci,state.frame,cam,next,alpha):null;
 if(rgb)ctx.drawImage(rgb,0,0,w,h);else if(!tile(ctx,images[ci],state.clip.images[ci],state.frame,0,0,w,h))return;
 const ratio=rgb?alpha:0;
 if(byId('ground').checked)for(const g of cam.truth||[]){if(seen.has(g.gt)||!gtOK(g.gt))continue;ctx.globalAlpha=state.selected!=null&&g.gt!==state.selected?0.53:1;const ng=ratio&&next?.truth?.find(v=>v.gt===g.gt);boxDraw(ctx,w,h,ng?mix(g.box,ng.box,ratio):g.box,palette.miss,state.selected!=null&&state.selected!==g.gt?'':droneID(g.gt)+' 미식별',true,g.gt===state.selected)}
 ctx.globalAlpha=1;const obs=cam.obs.slice().sort((a,b)=>Number(matchesFocus(a))-Number(matchesFocus(b)));for(const source of obs){const o=ratio?blendedObservation(source,replay.matches.get(source),ratio):source;const mode=objStatus(o);ctx.globalAlpha=matchesFocus(o)?1:.42;const label=(gtOK(o.gt)?droneID(o.gt)+' ':'')+(o.id==null?'L'+o.local:gid(o.id))+(mode==='pair'?' ◆':mode==='err'?' !':mode==='unresolved'?' ?':'');boxDraw(ctx,w,h,o.box,palette[mode],matchesFocus(o)?label:'',false,(state.inspected!==null||state.selected!==null)&&matchesFocus(o));drawKeypoints(ctx,o,w,h);if(o.id!=null){const x=clamp(o.box[0]*w,2,w-6),y=clamp(o.box[3]*h+2,2,h-3);line(ctx,[x,y],[x+9,y],trackColor(o.id),2)}}ctx.globalAlpha=1}
function refresh(){if(!state.clip)return;lastDisplayKey='';const f=frame();statuses=associations(f);refreshPerimeter();
 const counts=observationCounts(f);
 byId('frame-observations').textContent='2D 검출 '+counts.boxes+'건  ·  로터 '+counts.points+'점  ·  3D 자세 '+counts.bodies+'개'+(f.cams.length>1?'  ·  교차 평균 '+counts.means+'개':'');
 
 if(flightMap.meansOnly&&state.inspected!==null&&!recordedPositions(state.frame).some(p=>key(p.id)===state.inspected)){
  state.inspected=null;state.selected=null;
 }
 if(state.inspected!==null){const row=f.pred.find(p=>key(p.id)===state.inspected);state.selected=row&&gtOK(row.gt)?row.gt:null}updateInspector(f);const sel=state.selected,inspected=f.pred.find(p=>key(p.id)===state.inspected);
 parts.forEach((p,ci)=>{p.cv.closest('.feed').classList.toggle('contributing',!!inspected?.sourceCams?.includes(ci));const c=f.cams[ci],z=c.zoom??c.telemetry?.zoom,previous=state.clip.frames[Math.max(0,state.frame-2)].cams[ci].zoom;const change=Number.isFinite(previous)?Math.log(z/previous):0;const motion=change>.018?'줌인 ':change<-.018?'줌아웃 ':'광학 ';p.note.textContent=Number.isFinite(z)&&state.mode.startsWith('ptz')?motion+z.toFixed(2)+'×':'고정';const inView=new Set((c.truth||[]).map(o=>o.gt)),seen=new Set(c.obs.filter(o=>gtOK(o.gt)).map(o=>o.gt));const paired=c.obs.filter(o=>objStatus(o)==='pair');
  p.count.textContent=c.obs.length?'검출 확대 '+c.obs.length+'건':'검출 없음';
  const notes=[];
  if(sel!=null)notes.push(droneID(sel)+' '+(seen.has(sel)?cameraLabel(c.obs.filter(o=>o.gt===sel)):inView.has(sel)?'화면 안 · 미식별':'시야 밖'));
  if(state.clip.cameras>1)notes.push('공통 '+new Set(paired.map(o=>o.id)).size);
  if(byId('ground').checked)notes.push('시야 밖 '+(state.clip.drones-inView.size));
  p.foot.textContent=notes.join(' · ');
  renderDetectionGallery(p.gallery,ci);
 });
 roster.forEach(({b,s},i)=>{const d=statuses.ds[i];b.setAttribute('aria-pressed',sel===i);s.textContent=d.label;s.style.color=palette[d.mode];b.title=d.seen.size?'관측 카메라 '+[...d.seen].map(v=>v+1).join(', '):'현재 프레임에서 검출되지 않음'});
 const same=statuses.ds.filter(i=>i.paired&&!i.wrong).length;byId('tally').textContent='식별 '+statuses.ds.filter(i=>i.linked.size>0&&!i.wrong).length+' / '+state.clip.drones+'대'+(state.clip.cameras>1?'  ·  공통 '+same+'대':'');const empty=byId('empty-map');empty.hidden=!byId('position-layer').checked&&!byId('pose-layer').checked || (byId('position-layer').checked?recordedPositions(state.frame):mapPredictions(f)).length>0;
 empty.textContent=flightMap.meansOnly?'이 시점에는 두 카메라 이상이 연결한 3D 평균이 없습니다.':'현재 위치·자세 추정 없음';const fp=byId('focus-info');fp.hidden=sel==null||state.inspected!==null||!byId('position-layer').checked;
 if(sel!=null){const row=recordedPositions(state.frame).find(p=>p.gt===sel);fp.textContent=droneID(sel)+' · '+statuses.ds[sel].label+(row?'   '+gid(row.id)+'   원 추정 X '+row.xyz[0].toFixed(1)+'   Y '+row.xyz[1].toFixed(1)+'   Z '+row.xyz[2].toFixed(1)+' m':'   현재 연관된 3D 추정 없음')}byId('seek').value=state.frame;byId('time').textContent=(f.t-state.clip.frames[0].t).toFixed(1)+' s';byId('play').textContent=state.playing?'Ⅱ':'▶';byId('play').setAttribute('aria-pressed',state.playing);if(dialog.open&&state.focuscam!=null){dialogCropCount.textContent=parts[state.focuscam].count.textContent;renderDetectionGallery(cropList,state.focuscam)}redraw=true}
function resetMap(){const clip=state.clip;if(!clip)return;state.yaw=-.62;state.pitch=.48;state.zoom=1;bounds=mapBounds(clip);bounds.frustumDepth=Math.round(Math.max(12,bounds.radius*.92)/5)*5;
 byId('frustum-length').textContent='표시 깊이 '+bounds.frustumDepth+' m';byId('orbit').setAttribute('aria-pressed','true');byId('top').setAttribute('aria-pressed','false');redraw=true}
function mapBounds(clip){const xy=[...(clip.commonMapOrigins||clip.origins),...clip.frames.flatMap(f=>f.truth.map(p=>p.xyz))];const low=[0,1,2].map(i=>Math.min(...xy.map(p=>p[i]))),high=[0,1,2].map(i=>Math.max(...xy.map(p=>p[i])));return {center:[(low[0]+high[0])/2,(low[1]+high[1])/2,high[2]*.39],radius:Math.max(16,(high[0]-low[0])*.55,(high[1]-low[1])*.55,high[2]*.65),groundZ:0}}
function projectFn(w,h){const a=state.yaw,cos=Math.cos(a),sin=Math.sin(a),ca=Math.cos(state.pitch),sa=Math.sin(state.pitch),s=Math.min(w*.43,h*.50)*state.zoom/bounds.radius;return p=>{const x=p[0]-bounds.center[0],y=p[1]-bounds.center[1],z=p[2]-bounds.center[2];return [w*.50+s*(cos*x-sin*y),h*.51+s*((sin*x+cos*y)*sa-z*ca)]}}
function trackColor(value){let n=2166136261;for(const c of String(value)){n^=c.charCodeAt(0);n=Math.imul(n,16777619)}return 'hsl('+((n>>>0)%360)+' 78% 72%)'}
function set3DView(top){state.yaw=top?0:-.62;state.pitch=top?Math.PI/2:.48;byId('top').setAttribute('aria-pressed',String(top));byId('orbit').setAttribute('aria-pressed',String(!top));redraw=true}
function interpolated(a,b,ratio){if(!b||!ratio)return a;return a.map((v,k)=>v+(b[k]-v)*ratio)}
function drawMap(alpha=0){if(!state.clip)return;const cv=byId('world'),{ctx,w,h}=dimensions(cv);const pj=projectFn(w,h);ctx.clearRect(0,0,w,h);const fr=frame(),next=state.clip.frames[state.frame+1];const truthOn=byId('truth-trails').checked,gtOn=truthOn&&byId('ground').checked;const sel=state.selected;const filt=obj=>matchesFocus(obj);
 const bg=ctx.createLinearGradient(0,0,0,h);bg.addColorStop(0,'#2a352a');bg.addColorStop(.57,'#1d291f');bg.addColorStop(1,'#141e18');ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
 const center=bounds.center,step=bounds.radius>73?25:bounds.radius>36?10:5;const edge=Math.ceil(bounds.radius*1.18/step)*step;const origin=[Math.round(center[0]/step)*step,Math.round(center[1]/step)*step];for(let i=-edge;i<=edge;i+=step){const col=i===0?'#697155':'#3c493a';line(ctx,pj([origin[0]+i,origin[1]-edge,0]),pj([origin[0]+i,origin[1]+edge,0]),col);line(ctx,pj([origin[0]-edge,origin[1]+i,0]),pj([origin[0]+edge,origin[1]+i,0]),col)}
 drawInstallationCircle(ctx,pj);
 drawFootprints(ctx,pj,fr,next,alpha);
 for(const [ci,pos] of state.clip.origins.entries())drawCameraMount(ctx,pj,ci,pos,fr.cams[ci],next?.cams[ci],alpha);
 drawRecentTrails(ctx,pj,'truth',alpha);
 drawRecentTrails(ctx,pj,'pred',alpha);
 if(byId('forecast-layer').checked)drawRecordedProjections(ctx,pj);
 hits=[];const labels=[],references=new Map();
 const annotate=(x,y,s,col,priority=false)=>labels.push({x,y,s,col,priority});
 if(truthOn){
  for(const body of fr.truth){
   const pos=smoothPosition(body,'truth',state.frame,alpha),[x,y]=pj(pos);
   const selected=sel!=null&&body.gt===sel;
   const soloTruth=byId('truth-only').checked;
   ctx.globalAlpha=selected || soloTruth&&sel==null ? .92 : sel==null ? .62 : .30;
   drawAirframe(ctx,pj,body,pos,'truth',truthColor,selected,alpha);
   ctx.save();ctx.setLineDash([2,2]);point(ctx,x,y,3,truthColor,false);ctx.restore();
   references.set(body.gt,[x,y]);
   if(selected||(soloTruth||gtOn)&&sel==null)annotate(x+13,y+13,'정답 '+droneID(body.gt),truthColor,selected);
   hits.push({x,y,gt:body.gt});
  }
 }
 const positionOn=byId('position-layer').checked,poseOn=byId('pose-layer').checked;
 const bodies=positionOn ? recordedPositions(state.frame) : poseOn ? mapPredictions(fr) : [];
 for(const p of bodies){
  const pos=smoothPosition(p,'pred',state.frame,alpha),[x,y]=pj(pos);
  if(x<4||x>w-4||y<4||y>h-4)continue;
  const focused=filt(p),color=estimateColor(p);
  ctx.globalAlpha=focused?1:.48;
  if(gtOn&&sel!=null&&sel===p.gt&&references.has(p.gt))line(ctx,references.get(p.gt),[x,y],truthColor,1,[3,3]);
  if(poseOn && hasMeasuredPose(p))drawAirframe(ctx,pj,p,pos,'pred',color,sel!=null&&focused,alpha);
  if(positionOn)point(ctx,x,y,focused?3.25:2.5,color);
  if(focused){
   const detailed=sel!=null||state.inspected!=null;
   const cameras=p.fusion==='mean'?(detailed?' · '+cameraNames(p.sourceCams):' ×'+p.sourceCams.length):'';
   annotate(x+14,y-8,gid(p.id)+cameras,color,detailed);
  }
  hits.push({x,y,gt:p.gt,id:p.id});
 }
 ctx.globalAlpha=1;const busy=[];for(const l of labels.sort((a,b)=>Number(b.priority)-Number(a.priority))){const len=l.s.length*7+4;const xx=clamp(l.x,2,Math.max(2,w-len-2));let yy=clamp(l.y,14,h-5);const free=v=>!busy.some(b=>xx<b.x+b.len&&xx+len>b.x&&Math.abs(v-b.y)<12);const choices=[yy,yy-13,yy+13,yy-26,yy+26];const good=choices.find(v=>v>=12&&v<=h-3&&free(v));if(good===undefined&&!l.priority)continue;yy=good??yy;busy.push({x:xx,y:yy,len});ctx.fillStyle='rgba(17,24,17,.86)';ctx.fillRect(xx-2,yy-10,len+2,13);text(ctx,l.s,xx,yy,l.col,10)}
 const legend=[];
 if(truthOn)legend.push('점선  정답');
 if(positionOn||poseOn||byId('trails').checked)legend.push(flightMap.displayCenters?'안정화 추정':'원 추정');
 if(byId('forecast-layer').checked)legend.push('일점쇄선  +'+byId('forecast-seconds').value+'초 예상');
 text(ctx,legend.join('    ·    ')||'표시할 레이어를 선택하세요',14,20,'#d9ddc7',12);drawMountDetail(ctx,w,fr,next,alpha);text(ctx,'격자 '+step+' m',14,h-12,'#b5bda6',11);redraw=false}
function pause(v){state.playing=v;byId('play').textContent=v?'Ⅱ':'▶';byId('play').setAttribute('aria-pressed',v);lastTick=0}
function renderInstant(){
 const f=frame(),next=state.clip.frames[state.frame+1],start=state.clip.frames[0].t;
 const hz=displayRate(state.clip);
 const snap=byId('smooth').checked?Math.floor((elapsed+1e-8)*hz)/hz:f.t-start;
 displayAlpha=next&&snap>f.t-start+1e-7?clamp((snap-(f.t-start))/(next.t-f.t),0,1):0;
 const k=state.frame+'/'+displayAlpha.toFixed(3);
 if(k!==lastDisplayKey){parts.forEach((p,i)=>cameraView(p.cv,i,displayAlpha));if(dialog.open&&state.focuscam!=null)cameraView(dialogCanvas,state.focuscam,displayAlpha);
   byId('time').textContent=snap.toFixed(3)+' s';byId('frame-readout').textContent='관측 '+sourceRate(state.clip)+' Hz · '+(state.frame+1)+' / '+state.clip.frames.length+' · 표시 '+(byId('smooth').checked?'최대 '+hz:sourceRate(state.clip))+' fps';
   byId('prev-frame').disabled=state.frame===0;byId('next-frame').disabled=!next;
   lastDisplayKey=k;redraw=true}
 if(redraw)drawMap(displayAlpha);
}
function advance(now){
 if(state.clip){
  if(mediaChanged){mediaChanged=false;refresh()}
  if(!lastTick)lastTick=now;
  const delta=(now-lastTick)/1000;lastTick=now;
  if(state.playing){
    elapsed+=delta*state.speed;const fs=state.clip.frames,start=fs[0].t,duration=fs.at(-1).t-start;
    if(elapsed>=duration){if(byId('repeat').checked)elapsed%=duration;else{elapsed=duration;pause(false)}}
    let i=elapsed<fs[state.frame].t-start?0:state.frame;
    while(i+1<fs.length&&fs[i+1].t-start<=elapsed+1e-8)i++;
    if(i!==state.frame){state.frame=i;refresh()}
  }
  renderInstant()
 }
 requestAnimationFrame(advance)
}
function jumpToFrame(i,play=false){
 if(!state.clip)return;state.frame=clamp(i,0,state.clip.frames.length-1);elapsed=frame().t-state.clip.frames[0].t;
 pause(play);refresh();renderInstant()
}
function bindShotControls(item){
 const shots=item.shots||{};byId('shots').hidden=!shots.in&&!shots.out;byId('shot-caption').textContent='';
 for(const dir of ['in','out','acquire']){
   const b=byId('shot-'+dir),shot=shots[dir];b.disabled=!shot;b.hidden=!shot;
   b.onclick=()=>{if(!shot)return;state.inspected=null;state.selected=shot.gt;flightMap.focusCamera=shot.cam;byId('frusta').checked=true;syncFrustumControls();
     byId('shot-caption').textContent='C'+(shot.cam+1)+' · '+droneID(shot.gt)+' · '+(state.clip.frames[shot.a].t).toFixed(1)+'–'+(state.clip.frames[shot.b].t).toFixed(1)+'초 · '+shot.z0.toFixed(2)+(shot.zmid!=null?' → '+shot.zmid.toFixed(2):'')+' → '+shot.z1.toFixed(2)+'×';
     jumpToFrame(shot.a,true)};
 }
}
byId('smooth').onchange=()=>{if(state.clip){lastDisplayKey='';renderInstant()}};
byId('prev-frame').onclick=()=>jumpToFrame(state.frame-1);
byId('next-frame').onclick=()=>jumpToFrame(state.frame+1);
document.addEventListener('visibilitychange',()=>{lastTick=0});
for(const [id,name] of Object.entries(modes)){const b=el('button',null,name);b.dataset.mode=id;b.onclick=()=>{if(id!==state.mode){[state.n,state.c]=presets[id];if(!selectedClip?.commonFlight)preferredFlight='joint'}selectMode(id)};byId('modes').append(b)}
byId('n').onchange=e=>{state.n=Number(e.target.value);selectMode(state.mode)};byId('c').onchange=e=>{state.c=Number(e.target.value);selectMode(state.mode)};
byId('score-metric').onchange=()=>{explicitMetric=true;renderFlightScores(selectedClip)};
byId('perimeter-scope').onchange=()=>renderFlightScores(selectedClip);
byId('installation-circle').onchange=()=>{redraw=true};
for(const b of document.querySelectorAll('[data-perimeter-event]'))b.onclick=()=>jumpPerimeter(Number(b.dataset.perimeterEvent));
byId('track-select').onchange=e=>chooseModelTrack(e.target.value||null);
byId('moment').onclick=()=>{const m=selectedClip?.highlight;if(!state.clip||!m)return;pause(false);state.frame=m.frame;state.inspected=m.common&&m.trackID!=null?String(m.trackID):null;state.selected=m.gt;elapsed=frame().t-state.clip.frames[0].t;refresh()};
byId('play').onclick=()=>{if(!state.clip)return;if(!state.playing&&state.frame===state.clip.frames.length-1){state.frame=0;elapsed=0;refresh()}pause(!state.playing)};byId('seek').oninput=e=>{if(!state.clip)return;pause(false);state.frame=Number(e.target.value);elapsed=frame().t-state.clip.frames[0].t;refresh()};byId('speed').onchange=e=>state.speed=Number(e.target.value);
byId('stabilize-position').onchange=()=>{if(state.clip){syncDisplayTrajectory();refresh();renderInstant()}};
byId('mean-only').onchange=()=>{if(state.clip){syncMeanFilter();syncDisplayTrajectory();refresh();renderInstant()}};
byId('frusta').onchange=()=>{syncFrustumControls();redraw=true};byId('ground').onchange=refresh;byId('orbit').onclick=()=>set3DView(false);byId('top').onclick=()=>set3DView(true);byId('reset').onclick=resetMap;byId('zoom-in').onclick=()=>{state.zoom=clamp(state.zoom*1.3,.42,4);redraw=true};byId('zoom-out').onclick=()=>{state.zoom=clamp(state.zoom/1.3,.42,4);redraw=true};
byId('expand').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch(e){message('이 브라우저에서 전체 화면을 사용할 수 없습니다.')}};document.addEventListener('fullscreenchange',()=>{byId('expand').textContent=document.fullscreenElement?'전체 화면 종료':'전체 화면';redraw=true});
const cv=byId('world');cv.onpointerdown=e=>{state.mouse={x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false};cv.setPointerCapture(e.pointerId)};
cv.onpointermove=e=>{const m=state.mouse;if(!m)return;const dx=e.clientX-m.x,dy=e.clientY-m.y;m.moved||=Math.hypot(e.clientX-m.sx,e.clientY-m.sy)>3;if(m.moved){state.yaw+=dx*.008;state.pitch=clamp(state.pitch+dy*.007,.06,Math.PI/2);byId('top').setAttribute('aria-pressed','false');byId('orbit').setAttribute('aria-pressed','true');redraw=true}m.x=e.clientX;m.y=e.clientY};cv.onpointerup=e=>{const m=state.mouse;state.mouse=null;if(!m||m.moved||!state.clip)return;const b=cv.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top;let near=null,dist=18;for(const p of hits){const d=Math.hypot(p.x-x,p.y-y);if(d<dist||(d===dist&&p.id!=null)){near=p;dist=d}}if(near){if(near.id!=null&&state.clip.cameras>1)chooseModelTrack(state.inspected===key(near.id)?null:near.id);else if(gtOK(near.gt))selectDrone(near.gt)}};cv.onpointercancel=()=>state.mouse=null;cv.onwheel=e=>{e.preventDefault();state.zoom=clamp(state.zoom*Math.exp(-e.deltaY*.0012),.42,4);redraw=true};cv.addEventListener('wheel',()=>{},{passive:false});
cv.onkeydown=e=>{if(!state.clip)return;if(e.key==='ArrowLeft')state.yaw-=.12;else if(e.key==='ArrowRight')state.yaw+=.12;else if(e.key==='+')state.zoom=clamp(state.zoom*1.15,.42,4);else if(e.key==='-')state.zoom=clamp(state.zoom/1.15,.42,4);else return;e.preventDefault();redraw=true};
let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(state.clip)refresh()},70)});
const entry=new URLSearchParams(location.search),scenes=window.DRONE_DEMOS||[];
let explicitMetric=['both','seen','within3'].includes(entry.get('metric'));
if(explicitMetric)byId('score-metric').value=entry.get('metric');
if(entry.has('averages'))byId('mean-only').checked=entry.get('averages')==='1';
byId('stabilize-position').checked=entry.get('trajectory')!=='raw';
for(const id of ['truth-trails',...estimateLayers]){
  byId(id).onchange=()=>{previousMapLayers=null;refreshMapLayers()};
}
byId('truth-only').onchange=e=>{setTruthOnly(e.target.checked);refreshMapLayers()};
byId('forecast-seconds').onchange=refreshMapLayers;
if(entry.get('layers')==='truth')setTruthOnly(true);
if(['3','5'].includes(entry.get('forecast'))){
  byId('forecast-layer').checked=true;
  byId('forecast-seconds').value=entry.get('forecast');
}
syncMapLayers();
if(['1','2'].includes(entry.get('event')) || entry.get('scope')==='outside')byId('perimeter-scope').value='outside';
const requested=entry.get('scene');
const row=scenes.find(s=>flightOptions(s).some(([,item])=>item.dir===requested))||scenes.find(s=>s.mode===landingMode&&s.n===presets[landingMode][0]&&s.c===presets[landingMode][1])||scenes[0];
const options=flightOptions(row);
const fromLink=options.find(([,item])=>item.dir===requested);
preferredFlight=entry.get('flight')||fromLink?.[0]||'joint';
const first=(options.find(([key])=>key===preferredFlight)||options[0])?.[1];
if(first){
 state.mode=first.mode;state.n=first.n;state.c=first.c;selectMode(state.mode);
 const event=Number(entry.get('event'));
 if([1,2].includes(event))pending.then(()=>{if(selectedClip===first)jumpPerimeter(event)});
 const moment=entry.get('moment');
 if(moment==='fusion'||moment==='estimate')pending.then(()=>{if(selectedClip===first&&first.highlight&&(moment!=='fusion'||first.highlight.common))byId('moment').click()});
 const shot=entry.get('shot');
 if(['in','out','acquire'].includes(shot))pending.then(()=>{if(selectedClip===first&&!byId('shot-'+shot).disabled)byId('shot-'+shot).click()});
}else message('추출된 리플레이 목록이 없습니다.');
requestAnimationFrame(advance);
