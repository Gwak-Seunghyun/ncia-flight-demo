'use strict';

// Each tile belongs to one camera observation at the current recorded time.
const cameraDetectionOrders = new WeakMap();
const localIDCollator = new Intl.Collator('en', {numeric:true});

function orderedCameraDetections(observations) {
  if (!cameraDetectionOrders.has(observations)) {
    const sorted = observations.slice().sort((a,b) => {
      if (a.local == null || b.local == null) return Number(a.local == null)-Number(b.local == null);
      if (typeof a.local === 'number' && typeof b.local === 'number') return a.local-b.local;
      return localIDCollator.compare(a.local,b.local);
    });
    cameraDetectionOrders.set(observations,sorted);
  }
  return cameraDetectionOrders.get(observations);
}

function detectionCropLabel(obs) {
  return obs.id != null && obs.confirmed !== false ? gid(obs.id) : 'ID 대기';
}

function drawDetectionCrop(canvas, ci, obs) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  if (crops && Number.isInteger(obs.crop) && obs.crop >= 0) {
    const picture = crops.get(obs.crop);
    if (picture) {
      const [x,y] = crops.region(obs.crop), desc = crops.model;
      ctx.drawImage(picture, x,y,desc.w,desc.h, 0,0,w,h);
      if (obs.cropRect) drawKeypoints(ctx,obs,w,h,obs.cropRect,true);
      return 'crop';
    }
  }

  // While a crop page loads, magnify the matching box from this camera's native frame.
  const atlas = images[ci], source = atlas.get(state.frame);
  if (source && obs.box?.length === 4) {
    const [x,y,X,Y] = obs.box, {w:sw,h:sh} = atlas.model;
    const side = Math.min(sw,sh,Math.max(10,(X-x)*sw*2.5,(Y-y)*sh*2.5));
    const left = clamp((x+X)*sw/2-side/2,0,sw-side);
    const top = clamp((y+Y)*sh/2-side/2,0,sh-side);
    const [tx,ty] = atlas.region(state.frame);
    ctx.drawImage(source,tx+left,ty+top,side,side,0,0,w,h);
    drawKeypoints(ctx,obs,w,h,[left/sw,top/sh,(left+side)/sw,(top+side)/sh],true);
    return 'frame';
  }
  ctx.fillStyle = '#12212a';
  ctx.fillRect(0,0,w,h);
  return null;
}

function configureDetectionGallery(list, capacity, columns) {
  const used = Math.min(columns,Math.max(1,capacity));
  list.style.setProperty('--crop-cols',used);
  list.style.setProperty('--crop-rows',Math.ceil(capacity/used));
  list.hidden = capacity === 0;
}

function makeDetectionTile(list) {
  const figure = el('figure','detection-tile');
  const cv = el('canvas'), caption = el('figcaption');
  const track = el('strong'), local = el('span');
  cv.width = cv.height = 112;
  cv.setAttribute('aria-hidden','true');
  caption.append(track,local);
  figure.append(cv,caption);
  list.append(figure);
  return {figure,cv,track,local};
}

function renderDetectionGallery(list,ci) {
  const observations = orderedCameraDetections(frame().cams[ci].obs);
  const tiles = list.tiles ??= [];
  while (tiles.length > observations.length) tiles.pop().figure.remove();
  observations.forEach((obs,index) => {
    if (index === tiles.length) tiles.push(makeDetectionTile(list));
    const tile = tiles[index];
    const {figure,cv,track,local} = tile;
    if (tile.obs !== obs) {
      const label = detectionCropLabel(obs);
      const localID = obs.local == null ? '검출 '+(index+1) : 'L'+obs.local;
      if (track.textContent !== label) track.textContent = label;
      if (local.textContent !== localID) local.textContent = localID;
      const color = palette[objStatus(obs)];
      if (tile.color !== color) figure.style.setProperty('--track-color',color);
      tile.color = color;
      const title = '카메라 '+(ci+1)+' · '+localID+' · '+label+
        (gtOK(obs.gt)?' · '+droneID(obs.gt):'');
      if (figure.title !== title) figure.title = title;
      tile.obs = obs;
      tile.source = null;
    }
    const selected = (state.selected != null || state.inspected != null) && matchesFocus(obs);
    if (tile.selected !== selected) figure.classList.toggle('selected',selected);
    tile.selected = selected;
    if (tile.source !== 'crop') tile.source = drawDetectionCrop(cv,ci,obs);
  });
}
