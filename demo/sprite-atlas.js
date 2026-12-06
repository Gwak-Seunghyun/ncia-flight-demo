'use strict';

// Long camera and crop replays are paged to bound decoded texture memory.
class SpriteAtlas {
  constructor(dir, model) {
    this.dir=dir; this.model=model; this.cache=new Map(); this.clock=0;
  }
  pageIndex(tile) {return this.model.pageSize?Math.floor(tile/this.model.pageSize):0}
  localIndex(tile) {return this.model.pageSize?tile%this.model.pageSize:tile}
  async prepare() {
    const first=this.request(0);
    await first.promise;
    return this;
  }
  request(page) {
    let entry=this.cache.get(page);
    if(entry){entry.used=++this.clock;return entry}
    const filename=this.model.pages?this.model.pages[page]:this.model.file;
    if(!filename)return null;
    entry={image:null,used:++this.clock};
    entry.promise=loadReplayImage(filename).then(im=>{
      entry.image=im;
      if(images.includes(this)||crops===this)mediaChanged=true;
      return im;
    });
    // A failed ahead-of-time read must not produce an unhandled rejection.
    entry.promise.catch(()=>{if(images.includes(this)||crops===this)message('영상 조각을 읽지 못했습니다. 장면을 다시 선택해 주세요.')});
    this.cache.set(page,entry);
    if(this.cache.size>3){
      let oldest=null;
      for(const [k,v] of this.cache)if(k!==page&&(!oldest||v.used<oldest[1].used))oldest=[k,v];
      if(oldest)this.cache.delete(oldest[0]);
    }
    return entry;
  }
  get(tile) {
    const p=this.pageIndex(tile),entry=this.request(p);
    if(this.model.pages&&this.localIndex(tile)>=this.model.pageSize*.42&&p+1<this.model.pages.length)this.request(p+1);
    return entry?.image||null;
  }
  region(tile) {
    const n=this.localIndex(tile),m=this.model;
    return [(n%m.cols)*m.w,Math.floor(n/m.cols)*m.h];
  }
}
