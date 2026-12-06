'use strict';
// Each small script is a group of original AVIF bytes, usable on HTTPS and on file://.
const replayGroups = new Map();
const retainedGroups = 6;
function trimReplayGroups() {
  for (const [id, record] of replayGroups) {
    if (replayGroups.size <= retainedGroups) return;
    if (record.loaded) replayGroups.delete(id);
  }
}
window.receiveReplayImages = (id, pages) => {
  const record = replayGroups.get(id);
  if (record) record.pages = pages;
};
function requestReplayGroup(id) {
  let record = replayGroups.get(id);
  if (record) {
    replayGroups.delete(id);
    replayGroups.set(id, record);
    return record.promise;
  }
  const script = document.createElement('script');
  record = {loaded:false};
  replayGroups.set(id, record);
  record.promise = new Promise((resolve,reject) => {
    const fail = () => {
      script.remove();
      replayGroups.delete(id);
      reject(new Error('리플레이 이미지 묶음을 열 수 없습니다.'));
    };
    script.onerror = fail;
    script.onload = () => {
      if (!record.pages) return fail();
      script.remove();
      record.loaded = true;
      resolve(record.pages);
      trimReplayGroups();
    };
    script.src = 'image-groups/'+id+'.js';
    document.head.append(script);
  });
  return record.promise;
}
async function loadReplayImage(relativeName) {
  const key = relativeName.split('/').pop();
  const id = window.replayImageGroups[key];
  if (!Number.isInteger(id)) throw new Error('이미지 목록에 없는 파일입니다.');
  const pages = await requestReplayGroup(id);
  if (!pages[key]) throw new Error('리플레이 이미지가 없습니다.');
  return img('data:image/avif;base64,'+pages[key]);
}
