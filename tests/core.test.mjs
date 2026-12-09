// The sums: getting photos ready for the models and reading their answers, tiles, edges, touch-ups, new backgrounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MASK_SIZE, maskInput, maskOutput, resizeGray, edges, newTouches, brush, applyTouches, cutOut, plain,
  tiles, toPlanes, placeTile, SCALE, savedName, canEnlarge
} from '../src/core.js';

test("the background model's input: divided by the brightest value, less the usual average, over the usual spread", () => {
  const n = MASK_SIZE * MASK_SIZE, rgba = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) rgba.set([100, 150, 200, 255], i * 4);
  const x = maskInput(rgba);
  assert.equal(x.length, 3 * n);
  assert.ok(Math.abs(x[0] - (100 / 200 - 0.485) / 0.229) < 1e-6);
  assert.ok(Math.abs(x[n] - (150 / 200 - 0.456) / 0.224) < 1e-6);
  assert.ok(Math.abs(x[2 * n + 5] - (200 / 200 - 0.406) / 0.225) < 1e-6);
});

test("the model's answer is stretched to 0..255", () => {
  const n = MASK_SIZE * MASK_SIZE, pred = new Float32Array(n).fill(0.2);
  pred[0] = 0.9; pred[1] = 0.1;
  const m = maskOutput(pred);
  assert.equal(m[0], 255); assert.equal(m[1], 0); assert.equal(m[2], Math.round(0.1 / 0.8 * 255));
});

test('masks resize smoothly, keeping plain areas plain', () => {
  const src = new Uint8ClampedArray([0, 255, 0, 255]); // 2x2: left black, right white
  const big = resizeGray(src, 2, 2, 8, 8);
  assert.equal(big[0], 0); assert.equal(big[7], 255);
  assert.ok(big[3] > 0 && big[3] < 255, 'a soft step in the middle');
  for (let x = 0; x < 8; x++) assert.equal(big[x], big[56 + x], 'the same in every row');
});

test('edges: soft leaves the mask, sharp pushes it to keep or remove', () => {
  const m = Uint8ClampedArray.from({ length: 256 }, (_, i) => i);
  assert.deepEqual(edges(m, 0), m);
  const sharp = edges(m, 1);
  assert.equal(sharp[60], 0); assert.equal(sharp[200], 255);
  assert.ok(sharp[127] > 100 && sharp[127] < 155);
  for (let i = 1; i < 256; i++) assert.ok(sharp[i] >= sharp[i - 1], 'never goes backwards');
});

test('touch-ups: keep and remove strokes, laid over each other and over the mask', () => {
  const w = 40, h = 20, mask = new Uint8ClampedArray(w * h).fill(128), t = newTouches(w * h);
  brush(t, w, h, [{ x: 5, y: 10 }, { x: 15, y: 10 }], 4, true);
  let out = applyTouches(mask, t);
  assert.equal(out[10 * w + 10], 255, 'kept in the middle of the stroke');
  assert.equal(out[0 * w + 30], 128, 'left alone far from it');
  const rim = out[10 * w + 18];
  assert.ok(rim > 128 && rim < 255, `soft at the rim (${rim})`);
  brush(t, w, h, [{ x: 10, y: 10 }], 3, false);
  out = applyTouches(mask, t);
  assert.equal(out[10 * w + 10], 0, 'removed where the second stroke went');
  assert.equal(out[10 * w + 6], 255, 'still kept beside it');
  // A long stroke doesn't build up at its rim more than a single dab would.
  const one = newTouches(w * h), long = newTouches(w * h);
  brush(one, w, h, [{ x: 20, y: 10 }], 5, true);
  brush(long, w, h, [{ x: 20, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 10 }], 5, true);
  assert.ok(Math.abs(one.weight[10 * w + 24] - long.weight[10 * w + 24]) < 1e-6);
});

test('cut out: see-through, or on a new background', () => {
  const rgba = new Uint8ClampedArray([200, 100, 50, 255, 200, 100, 50, 255]), mask = new Uint8ClampedArray([255, 0]);
  assert.deepEqual([...cutOut(rgba, mask, null)], [200, 100, 50, 255, 200, 100, 50, 0]);
  assert.deepEqual([...cutOut(rgba, mask, plain(2, 1, '#0000ff'))], [200, 100, 50, 255, 0, 0, 255, 255]);
  const half = cutOut(rgba, new Uint8ClampedArray([128, 128]), plain(2, 1, '#ffffff'));
  assert.equal(half[0], Math.round(200 * 128 / 255 + 255 * (1 - 128 / 255)));
});

test('tiles cover the photo once, each read with a margin', () => {
  for (const [w, h] of [[300, 200], [128, 128], [1, 1], [257, 129]]) {
    const seen = new Uint8Array(w * h);
    for (const t of tiles(w, h, 128, 12)) {
      for (let y = t.y; y < t.y + t.h; y++) for (let x = t.x; x < t.x + t.w; x++) seen[y * w + x]++;
      assert.ok(t.read.x <= t.x && t.read.y <= t.y && t.read.x + t.read.w >= t.x + t.w && t.read.y + t.read.h >= t.y + t.h);
      assert.ok(t.read.x >= 0 && t.read.y >= 0 && t.read.x + t.read.w <= w && t.read.y + t.read.h <= h);
    }
    assert.ok(seen.every(v => v === 1), `${w}x${h}`);
  }
});

test('enlarged tiles go back in their places', () => {
  // A pretend enlarger (each pixel made 4x4) through the tiles must give the same as enlarging the whole photo.
  const w = 37, h = 21, rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([i % 251, (i * 7) % 253, (i * 13) % 255, 255], i * 4);
  const big = new Uint8ClampedArray(w * SCALE * h * SCALE * 4);
  for (const t of tiles(w, h, 16, 3)) {
    const part = new Uint8ClampedArray(t.read.w * t.read.h * 4);
    for (let y = 0; y < t.read.h; y++) part.set(rgba.subarray(((t.read.y + y) * w + t.read.x) * 4, ((t.read.y + y) * w + t.read.x + t.read.w) * 4), y * t.read.w * 4);
    const planes = toPlanes(part, t.read.w, t.read.h), tw = t.read.w * SCALE, th = t.read.h * SCALE, out = new Float32Array(3 * tw * th);
    for (let c = 0; c < 3; c++) for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) out[c * tw * th + y * tw + x] = planes[c * t.read.w * t.read.h + Math.floor(y / SCALE) * t.read.w + Math.floor(x / SCALE)];
    placeTile(big, w * SCALE, out, tw, th, t);
  }
  for (let y = 0; y < h * SCALE; y++) for (let x = 0; x < w * SCALE; x++) {
    const s = (Math.floor(y / SCALE) * w + Math.floor(x / SCALE)) * 4, d = (y * w * SCALE + x) * 4;
    assert.deepEqual([...big.subarray(d, d + 4)], [...rgba.subarray(s, s + 4)], `${x},${y}`);
  }
});

test('saved names and sizes', () => {
  assert.equal(savedName('beach.JPG', { cut: true, times: 1, seeThrough: true }), 'beach (cut out).png');
  assert.equal(savedName('beach.jpeg', { cut: false, times: 2, seeThrough: false }), 'beach (2x).jpg');
  assert.equal(savedName('my.holiday.png', { cut: true, times: 4, seeThrough: false }), 'my.holiday (cut out, 4x).jpg');
  assert.equal(savedName('', { cut: false, times: 1 }), 'photo.jpg');
  assert.ok(canEnlarge(1200, 1200, 4) && !canEnlarge(1300, 1300, 4));
  assert.ok(canEnlarge(1200, 1200, 2) && !canEnlarge(2500, 2500, 2));
});
