'use strict';

// Static-host transport for shape-preserving columns of the original recorded JSON.
async function readRecordingPart(id,scriptURL) {
  const url=new URL('../../records/'+id+'.gz',scriptURL);
  const response=await fetch(url);
  if (!response.ok) throw Error('녹화 데이터를 읽지 못했습니다.');
  const received=await response.arrayBuffer();
  const prefix=new Uint8Array(received,0,2);
  const buffer=prefix[0]===31&&prefix[1]===139
    ? await new Response(new Response(received).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : received;
  const h=new DataView(buffer).getUint32(0,true);
  const [length,layout]=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,h)));
  const bytes=new Uint8Array(buffer,4+h);
  function decode(node,n) {
    switch(node[0]){
      case 'empty': return [];
      case 'raw': return node[1];
      case 'same': {
        const v=node[1];
        return v!==null&&typeof v==='object'?Array.from({length:n},()=>structuredClone(v)):Array(n).fill(v);
      }
      case 'number': {
        const [,offset,width,scale]=node;
        const packed=new Uint8Array(n*width);
        for(let k=0;k<width;k++)for(let i=0;i<n;i++)packed[i*width+k]=bytes[offset+k*n+i];
        const view=new DataView(packed.buffer), out=Array(n);
        let sum=0;
        for(let i=0;i<n;i++){
          const at=i*width;
          if(!scale){out[i]=view.getFloat64(at,true);continue}
          let delta;
          switch(width){
            case 1: delta=view.getInt8(at);break;
            case 2: delta=view.getInt16(at,true);break;
            case 4: delta=view.getInt32(at,true);break;
            case 8: delta=Number(view.getBigInt64(at,true));break;
          }
          sum+=delta;out[i]=sum/scale;
        }
        return out;
      }
      case 'tuple': {
        const out=Array.from({length:n},()=>[]);
        for(const column of node[1])decode(column,n).forEach((v,i)=>out[i].push(v));
        return out;
      }
      case 'list': {
        const sizes=decode(node[1],n), flat=decode(node[2],sizes.reduce((a,b)=>a+b,0));
        let at=0;
        return sizes.map(size=>{const row=flat.slice(at,at+size);at+=size;return row});
      }
      case 'object': {
        const out=Array.from({length:n},()=>({}));
        for(const [key,[mask,column]] of Object.entries(node[1])){
          const present=mask?decode(mask,n):null;
          const vals=decode(column,present?present.reduce((a,b)=>a+b,0):n);
          let at=0;
          for(let i=0;i<n;i++)if(!present||present[i])out[i][key]=vals[at++];
        }
        return out;
      }
      case 'nullable': {
        const present=decode(node[1],n), vals=decode(node[2],present.reduce((a,b)=>a+b,0));
        let at=0;return present.map(v=>v?vals[at++]:null);
      }
      default: throw Error('녹화 데이터 형식을 읽을 수 없습니다.');
    }
  }
  return decode(layout,length);
}

async function readStaticRecording(record,scriptURL) {
  const [frames,truth,...cameraStreams]=await Promise.all(
    [record.state,record.truth,...record.cameras].map(id=>readRecordingPart(id,scriptURL))
  );
  frames.forEach((frame,i)=>{
    frame.truth=truth[i];
    frame.cams=frame.cams.map((associations,c)=>{
      const cam=cameraStreams[c][i];
      cam.obs.forEach((obs,j)=>Object.assign(obs,associations[j]));
      return cam;
    });
  });
  return {...record.meta,frames};
}
