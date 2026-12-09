// The screens: open photos, choose for each whether to remove the background (and what goes behind), touch up with a
// brush, make it bigger, compare before and after, and save new copies.
import {
  MASK_SIZE, maskInput, maskOutput, resizeGray, edges, newTouches, brush, applyTouches, cutOut, plain,
  tiles, toPlanes, placeTile, SCALE, canEnlarge, savedName
} from './core.js';

export const VERSION = '1.0.0';
const TEST = new URLSearchParams(location.search).has('test');
const $ = id => document.getElementById(id);
const el = (tag, cls, props) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, props || {});

/** The working copy of the mask is at most this wide or tall (touch-ups are kept at this size too). */
const WORK = 2048;
/** The picture on screen is at most this wide or tall. */
const VIEW = 1600;

const app = {
  photos: [],     // { id, name, bitmap, w, h, thumb, settings, mask, touches, work: {w, h}, big: {2: canvas, 4: canvas} }
  current: null,
  pictures: {},   // background pictures by id: ImageBitmap
  brush: null,    // 'keep' | 'remove' | null
  busy: null      // the job running: { cancelled }
};
const defaults = () => ({ cut: true, bg: 'none', colour: '#3b5bdb', picture: null, sharp: 0.3, times: 1 });
const cur = () => app.photos.find(p => p.id === app.current);

let toastTimer;
function toast(text, ms = 4000) {
  const t = $('toast');
  t.textContent = text; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------------------------------------------------------------- the models, in a worker

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let nextJob = 1;
const waiting = new Map();
let usedGpu = null;
worker.onmessage = ({ data }) => {
  if (data.fetching) {
    if (app.busy) busy(`Getting the ${data.fetching === 'mask' ? 'background' : 'enlarging'} helper (only the first time)…`, data.got / data.total);
    return;
  }
  const job = waiting.get(data.id);
  if (!job) return;
  waiting.delete(data.id);
  if (data.gpu !== undefined) usedGpu = data.gpu;
  data.error ? job.reject(new Error(data.error)) : job.resolve(data);
};
worker.onerror = e => { for (const j of waiting.values()) j.reject(new Error(e.message || 'The helper stopped.')); waiting.clear(); };

function run(model, input, dims) {
  return new Promise((resolve, reject) => {
    const id = nextJob++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, model, input, dims }, [input.buffer]);
  });
}

class Cancelled extends Error {}

/** Shows the busy box over the photo. */
function busy(text, part) {
  $('busy').hidden = false;
  $('busyText').textContent = text;
  if (part === undefined) $('busyBar').removeAttribute('value'); else $('busyBar').value = part;
}
function notBusy() { $('busy').hidden = true; }

/** Runs one long job at a time, with the busy box. */
async function job(text, fn) {
  while (app.busy) await app.busy.done;
  let finish;
  const state = { cancelled: false, done: new Promise(r => { finish = r; }) };
  app.busy = state;
  busy(text);
  try { return await fn(state); }
  finally { app.busy = null; notBusy(); finish(); }
}

/** Pixels of a picture drawn at a size (see-through parts on white when asked). */
function pixels(source, w, h, onWhite = false) {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  if (onWhite) { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

/** The working size for a photo's mask and touch-ups. */
const workSize = (w, h) => { const k = Math.min(1, WORK / Math.max(w, h)); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }; };

/** Finds what's in front: the mask at the working size. */
async function findMask(photo) {
  if (photo.mask) return;
  await job('Finding what’s in front…', async () => {
    const input = maskInput(pixels(photo.bitmap, MASK_SIZE, MASK_SIZE, true));
    const { output } = await run('mask', input, [1, 3, MASK_SIZE, MASK_SIZE]);
    photo.work = workSize(photo.w, photo.h);
    photo.mask = resizeGray(maskOutput(output), MASK_SIZE, MASK_SIZE, photo.work.w, photo.work.h);
    photo.touches ||= newTouches(photo.work.w * photo.work.h);
  });
}

/** Makes the photo `times` as big, tile by tile; kept for the next time it's needed. */
async function enlarge(photo, times) {
  if (photo.big[times]) return photo.big[times];
  // For 2 times, the model is given the photo at half size, so the result is twice the photo.
  const sw = Math.max(1, Math.round(photo.w * times / SCALE)), sh = Math.max(1, Math.round(photo.h * times / SCALE));
  return job(`Making it ${times} times as big…`, async state => {
    const src = pixels(photo.bitmap, sw, sh);
    const bw = sw * SCALE, bh = sh * SCALE, big = new Uint8ClampedArray(bw * bh * 4);
    const list = tiles(sw, sh, usedGpu ? 256 : 128, 12);
    const started = performance.now();
    for (let i = 0; i < list.length; i++) {
      if (state.cancelled) throw new Cancelled();
      const t = list[i], r = t.read, part = new Uint8ClampedArray(r.w * r.h * 4);
      for (let y = 0; y < r.h; y++) part.set(src.subarray(((r.y + y) * sw + r.x) * 4, ((r.y + y) * sw + r.x + r.w) * 4), y * r.w * 4);
      const { output, dims } = await run('enlarge', toPlanes(part, r.w, r.h), [1, 3, r.h, r.w]);
      placeTile(big, bw, output, dims[3], dims[2], t);
      const done = (i + 1) / list.length, spent = (performance.now() - started) / 1000;
      const left = done > 0.05 ? Math.round(spent / done - spent) : null;
      busy(`Making it ${times} times as big…${left !== null && left > 5 ? ` About ${left < 90 ? left + ' seconds' : Math.round(left / 60) + ' minutes'} left.` : ''}`, done);
    }
    // The photo's own see-through parts stay see-through.
    const alpha = pixels(photo.bitmap, bw, bh);
    for (let i = 3; i < big.length; i += 4) big[i] = alpha[i];
    const canvas = new OffscreenCanvas(bw, bh);
    canvas.getContext('2d').putImageData(new ImageData(big, bw, bh), 0, 0);
    photo.big[times] = canvas;
    return canvas;
  });
}

// ---------------------------------------------------------------- opening

async function openPhotos(list, adding) {
  const files = [...list].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name));
  if (!files.length) { toast('Please choose photos (JPEG, PNG, WebP…).'); return; }
  const added = [];
  for (const f of files) {
    try {
      const bitmap = await createImageBitmap(f, { imageOrientation: 'from-image' });
      const k = Math.min(1, 240 / Math.max(bitmap.width, bitmap.height));
      const t = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k)));
      t.getContext('2d').drawImage(bitmap, 0, 0, t.width, t.height);
      const thumb = URL.createObjectURL(await t.convertToBlob({ type: 'image/jpeg', quality: 0.8 }));
      const shared = app.photos[0] ? { ...app.photos.find(p => p.id === app.current).settings } : defaults();
      added.push({ id: 'p' + Math.random().toString(36).slice(2), name: f.name, bitmap, w: bitmap.width, h: bitmap.height, thumb, settings: shared, mask: null, touches: null, big: {} });
    } catch {
      toast(`${f.name} couldn't be read. Try a JPEG or PNG.`, 6000);
    }
  }
  if (!added.length) return;
  if (!adding) { for (const p of app.photos) URL.revokeObjectURL(p.thumb); app.photos = []; }
  app.photos.push(...added);
  $('home').hidden = true; $('editor').hidden = false; $('close').hidden = false;
  choose(added[0].id);
}

function choose(id) {
  app.current = id;
  listPhotos();
  showSettings();
  update();
}

function listPhotos() {
  const items = $('items');
  items.replaceChildren(...app.photos.map(p => {
    const b = el('button', 'item' + (p.id === app.current ? ' current' : ''));
    b.append(el('img', '', { src: p.thumb, alt: '' }), el('span', '', { textContent: p.name }));
    b.title = p.name;
    b.onclick = () => choose(p.id);
    return b;
  }));
  const several = app.photos.length > 1;
  $('saveAll').hidden = $('useForAll').hidden = !several;
}

// ---------------------------------------------------------------- settings

function showSettings() {
  const p = cur();
  if (!p) return;
  const s = p.settings;
  $('cut').checked = s.cut;
  $('cutOptions').setAttribute('aria-disabled', !s.cut);
  for (const b of document.querySelectorAll('#backgrounds button')) b.setAttribute('aria-pressed', b.dataset.bg === s.bg);
  $('colourBox').hidden = s.bg !== 'colour';
  $('colour').value = s.colour;
  $('sharp').value = s.sharp;
  for (const b of document.querySelectorAll('#times button')) {
    b.setAttribute('aria-pressed', Number(b.dataset.times) === s.times);
    const t = Number(b.dataset.times);
    b.disabled = t > 1 && !canEnlarge(p.w, p.h, t);
  }
  const big = s.times > 1 ? `${p.w * s.times} × ${p.h * s.times}` : null;
  $('timesNote').textContent = !canEnlarge(p.w, p.h, 2) ? 'This photo is already big: it can’t be enlarged here.'
    : !canEnlarge(p.w, p.h, 4) ? 'Big photos can be made 2 times as big, not 4.' : big ? `It will be ${big} pixels.` : '';
  $('size').textContent = `${p.w} × ${p.h}${big ? ' → ' + big : ''}`;
  const see = s.cut && s.bg === 'none';
  $('saveNote').textContent = `It will be saved as “${savedName(p.name, { cut: s.cut, times: s.times, seeThrough: see })}”${see ? ' (PNG keeps it see-through)' : ''}. Your photo stays as it was.`;
  for (const b of ['brushKeep', 'brushRemove']) $(b).setAttribute('aria-pressed', app.brush === (b === 'brushKeep' ? 'keep' : 'remove'));
  $('middle').classList.toggle('tool-brush', !!app.brush && s.cut);
}

function changed(change, now = true) {
  const p = cur();
  if (!p) return;
  Object.assign(p.settings, change);
  if (!p.settings.cut) app.brush = null;
  showSettings();
  if (now) update();
}

$('cut').addEventListener('change', e => changed({ cut: e.target.checked }));
for (const b of document.querySelectorAll('#backgrounds button')) b.addEventListener('click', () => {
  if (b.dataset.bg === 'picture') { $('pickBackground').click(); return; }
  changed({ bg: b.dataset.bg });
});
$('pickBackground').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const bitmap = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const id = 'bg' + Object.keys(app.pictures).length;
    app.pictures[id] = bitmap;
    changed({ bg: 'picture', picture: id });
  } catch { toast(`${f.name} couldn't be read.`); }
});
$('colour').addEventListener('input', e => changed({ colour: e.target.value }));
$('sharp').addEventListener('input', e => changed({ sharp: Number(e.target.value) }));
for (const b of document.querySelectorAll('#times button')) b.addEventListener('click', () => changed({ times: Number(b.dataset.times) }));
const setBrush = kind => { app.brush = app.brush === kind ? null : kind; showSettings(); };
$('brushKeep').addEventListener('click', () => setBrush('keep'));
$('brushRemove').addEventListener('click', () => setBrush('remove'));
$('untouch').addEventListener('click', () => { const p = cur(); if (p && p.touches) { p.touches = newTouches(p.work.w * p.work.h); update(); } });
$('useForAll').addEventListener('click', () => {
  const s = cur().settings;
  for (const p of app.photos) p.settings = { ...s };
  toast('Every photo now has these settings.');
});

// ---------------------------------------------------------------- drawing what will be saved

/** The background to put the cut-out on, as pixels of a size. */
function backgroundPixels(photo, source, w, h) {
  const s = photo.settings;
  if (s.bg === 'white') return plain(w, h, '#ffffff');
  if (s.bg === 'colour') return plain(w, h, s.colour);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  if (s.bg === 'blur') {
    // The photo itself, blurred and a little bigger so the blur doesn't fade at the edges.
    const r = Math.max(4, Math.round(Math.max(w, h) / 60));
    g.filter = `blur(${r}px)`;
    g.drawImage(source, -r * 2, -r * 2, w + r * 4, h + r * 4);
  } else if (s.bg === 'picture' && app.pictures[s.picture]) {
    // The picture fills the photo, cut to fit, as a wallpaper would.
    const pic = app.pictures[s.picture], k = Math.max(w / pic.width, h / pic.height);
    g.drawImage(pic, (w - pic.width * k) / 2, (h - pic.height * k) / 2, pic.width * k, pic.height * k);
  } else return null;
  return g.getImageData(0, 0, w, h).data;
}

/** The photo as it will be saved, at a size: made bigger, cut out, put on its new background. */
async function render(photo, w, h) {
  const s = photo.settings;
  const source = s.times > 1 && photo.big[s.times] ? photo.big[s.times] : photo.bitmap;
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  if (!s.cut || !photo.mask) { g.imageSmoothingQuality = 'high'; g.drawImage(source, 0, 0, w, h); return c; }
  const rgba = pixels(source, w, h);
  const mask = resizeGray(applyTouches(edges(photo.mask, s.sharp), photo.touches), photo.work.w, photo.work.h, w, h);
  g.putImageData(new ImageData(cutOut(rgba, mask, backgroundPixels(photo, source, w, h)), w, h), 0, 0);
  return c;
}

/** The size the photo is shown at. */
function viewSize(photo) {
  const stage = $('stage'), times = photo.settings.times;
  const roomW = Math.max(120, stage.clientWidth - 32), roomH = Math.max(120, stage.clientHeight - 32);
  const w = photo.w * times, h = photo.h * times;
  const k = Math.min(roomW / w, roomH / h, VIEW / Math.max(w, h), times > 1 ? 1 : 1);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)), k };
}

let drawing = 0;
/** Brings the picture on screen up to date with the settings (finding the mask or enlarging first if needed). */
async function update() {
  const photo = cur();
  if (!photo) return;
  const ticket = ++drawing;
  try {
    if (photo.settings.cut && !photo.mask) await findMask(photo);
    if (photo.settings.times > 1 && !photo.big[photo.settings.times]) await enlarge(photo, photo.settings.times);
  } catch (e) {
    if (e instanceof Cancelled) { changed({ times: 1 }, false); toast('Stopped. The photo stays its own size.'); }
    else { toast(e.message, 8000); console.warn(e); }
    if (photo.settings.times > 1 && !photo.big[photo.settings.times]) changed({ times: 1 }, false);
    if (photo.settings.cut && !photo.mask) changed({ cut: false }, false);
  }
  if (ticket !== drawing || cur() !== photo) return;
  await draw(photo);
}

async function draw(photo) {
  const { w, h } = viewSize(photo);
  const after = $('after'), before = $('before');
  const picture = await render(photo, w, h);
  for (const c of [after, before]) { c.width = w; c.height = h; c.style.width = w + 'px'; c.style.height = h + 'px'; }
  after.getContext('2d').drawImage(picture, 0, 0);
  const bg = before.getContext('2d');
  bg.imageSmoothingQuality = 'high';
  bg.drawImage(photo.bitmap, 0, 0, w, h);
  compare();
}

/** The before-and-after slider: the photo before, on the left up to the slider. */
function compare() {
  const v = Number($('compare').value);
  $('before').style.clipPath = `inset(0 ${100 - v}% 0 0)`;
  $('before').hidden = v === 0;
  $('split').hidden = v === 0 || v === 100;
  $('split').style.left = v + '%';
}
$('compare').addEventListener('input', compare);

// ---------------------------------------------------------------- touch-ups

let stroke = null, redrawSoon = 0;
const frame = $('frame');
function brushRadius(photo) {
  // The brush size is in screen pixels; the mask is at the working size.
  const shown = $('after').getBoundingClientRect().width || 1;
  return Number($('brushSize').value) / 2 * photo.work.w / shown;
}
function toWork(photo, e) {
  const r = $('after').getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * photo.work.w, y: (e.clientY - r.top) / r.height * photo.work.h };
}
function ring(e) {
  const r = frame.getBoundingClientRect(), d = Number($('brushSize').value);
  Object.assign($('brushRing').style, { left: e.clientX - r.left + 'px', top: e.clientY - r.top + 'px', width: d + 'px', height: d + 'px' });
}
frame.addEventListener('pointermove', e => {
  const photo = cur(), on = !!app.brush && photo && photo.settings.cut && photo.mask;
  $('brushRing').hidden = !on;
  if (!on) return;
  ring(e);
  if (!stroke) return;
  const p = toWork(photo, e), last = stroke.points[stroke.points.length - 1];
  brush(photo.touches, photo.work.w, photo.work.h, [last, p], brushRadius(photo), app.brush === 'keep');
  stroke.points.push(p);
  if (!redrawSoon) redrawSoon = requestAnimationFrame(() => { redrawSoon = 0; draw(photo); });
});
frame.addEventListener('pointerleave', () => { $('brushRing').hidden = true; });
frame.addEventListener('pointerdown', e => {
  const photo = cur();
  if (!app.brush || !photo || !photo.settings.cut || !photo.mask || e.button !== 0) return;
  e.preventDefault();
  frame.setPointerCapture(e.pointerId);
  const p = toWork(photo, e);
  stroke = { points: [p] };
  brush(photo.touches, photo.work.w, photo.work.h, [p], brushRadius(photo), app.brush === 'keep');
  draw(photo);
});
const endStroke = () => { stroke = null; };
frame.addEventListener('pointerup', endStroke);
frame.addEventListener('pointercancel', endStroke);

// ---------------------------------------------------------------- saving

async function saveOne(photo) {
  if (photo.settings.cut && !photo.mask) await findMask(photo);
  if (photo.settings.times > 1 && !photo.big[photo.settings.times]) await enlarge(photo, photo.settings.times);
  const s = photo.settings, see = s.cut && s.bg === 'none';
  const picture = await job('Saving…', () => render(photo, photo.w * s.times, photo.h * s.times));
  const blob = await picture.convertToBlob(see ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.92 });
  const name = savedName(photo.name, { cut: s.cut, times: s.times, seeThrough: see });
  const url = URL.createObjectURL(blob);
  const a = el('a', '', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  if (TEST) (window.kuducut.saved ||= []).push({ name, bytes: new Uint8Array(await blob.arrayBuffer()) });
  return name;
}

$('save').addEventListener('click', async () => {
  try { const name = await saveOne(cur()); toast(`Saved as “${name}” in your downloads.`); }
  catch (e) { if (!(e instanceof Cancelled)) { toast(e.message, 8000); console.warn(e); } }
});
$('saveAll').addEventListener('click', async () => {
  let n = 0;
  for (const p of app.photos) {
    try { await saveOne(p); n++; } catch (e) { if (e instanceof Cancelled) break; toast(`${p.name}: ${e.message}`, 8000); }
  }
  toast(n === 1 ? '1 photo saved in your downloads.' : `${n} photos saved in your downloads.`);
});
$('cancel').addEventListener('click', () => { if (app.busy) app.busy.cancelled = true; });

// ---------------------------------------------------------------- the rest

$('pick').addEventListener('change', e => { openPhotos(e.target.files, false); e.target.value = ''; });
$('pickMore').addEventListener('change', e => { openPhotos(e.target.files, true); e.target.value = ''; });
$('close').addEventListener('click', () => {
  for (const p of app.photos) { URL.revokeObjectURL(p.thumb); p.bitmap.close?.(); }
  app.photos = []; app.current = null; app.brush = null;
  $('editor').hidden = true; $('home').hidden = false; $('close').hidden = true;
});
$('help').addEventListener('click', () => $('helpBox').showModal());
$('about').addEventListener('click', () => { $('version').textContent = VERSION; $('aboutBox').showModal(); });
for (const b of document.querySelectorAll('dialog [data-close]')) b.addEventListener('click', () => b.closest('dialog').close());
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { const p = cur(); if (p) draw(p); }, 200); });
document.addEventListener('keydown', e => {
  if ($('editor').hidden || document.querySelector('dialog[open]') || e.target.closest('input, select, textarea')) return;
  const size = $('brushSize');
  if (e.key === '[') size.value = Math.max(4, Number(size.value) - 6);
  else if (e.key === ']') size.value = Math.min(120, Number(size.value) + 6);
  else if (e.key.toLowerCase() === 'k' && cur()?.settings.cut) setBrush('keep');
  else if (e.key.toLowerCase() === 'r' && cur()?.settings.cut) setBrush('remove');
  else if (e.key === 'Escape') { if (app.busy) app.busy.cancelled = true; else if (app.brush) setBrush(app.brush); }
});

let dropDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragenter', e => { if (hasFiles(e)) { dropDepth++; document.body.classList.add('drop'); } });
document.addEventListener('dragleave', e => { if (hasFiles(e) && --dropDepth <= 0) { dropDepth = 0; document.body.classList.remove('drop'); } });
document.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dropDepth = 0; document.body.classList.remove('drop');
  openPhotos(e.dataTransfer.files, !$('editor').hidden);
});

if ('serviceWorker' in navigator && !TEST && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
if (TEST) window.kuducut = {
  app,
  state: () => {
    const p = cur();
    return {
      photos: app.photos.map(x => ({ name: x.name, w: x.w, h: x.h, masked: !!x.mask, big: Object.keys(x.big).map(Number), settings: { ...x.settings } })),
      current: p ? p.name : null, busy: !!app.busy, gpu: usedGpu, brush: app.brush
    };
  },
  /** How much of the mask is kept in a box of the photo (fractions of its width and height), 0..1. */
  kept: (x0, y0, x1, y1) => {
    const p = cur();
    const m = applyTouches(edges(p.mask, p.settings.sharp), p.touches);
    let sum = 0, n = 0;
    for (let y = Math.floor(y0 * p.work.h); y < Math.ceil(y1 * p.work.h); y++) for (let x = Math.floor(x0 * p.work.w); x < Math.ceil(x1 * p.work.w); x++) { sum += m[y * p.work.w + x]; n++; }
    return sum / n / 255;
  }
};
