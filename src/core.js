// The sums behind KUDUCUT, as plain functions on arrays of pixels, tested without a browser: getting a photo ready for
// the background model and reading its answer, enlarging in overlapping tiles, soft or sharp edges, touch-ups with a
// brush, putting the cut-out on a new background, and the names of the saved files.

/** The background model looks at a 320 by 320 copy of the photo. */
export const MASK_SIZE = 320;
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

/**
 * The background model's input from a 320×320 RGBA copy (see-through parts already on white): each colour divided by
 * the brightest value in the picture, less the usual average, over the usual spread (as KUDUCK does).
 */
export function maskInput(rgba) {
  const n = MASK_SIZE * MASK_SIZE, out = new Float32Array(3 * n);
  let max = 1;
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) if (rgba[i * 4 + c] > max) max = rgba[i * 4 + c];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[i * 4 + c] / max - MEAN[c]) / STD[c];
  return out;
}

/** The model's answer as a mask, 0 (background) to 255 (keep), stretched to use the whole range. */
export function maskOutput(pred) {
  const n = MASK_SIZE * MASK_SIZE;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { if (pred[i] < lo) lo = pred[i]; if (pred[i] > hi) hi = pred[i]; }
  const range = Math.max(1e-6, hi - lo), out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) out[i] = Math.round(Math.min(1, Math.max(0, (pred[i] - lo) / range)) * 255);
  return out;
}

/** A one-channel picture resized smoothly (bilinear), e.g. the 320×320 mask to the photo's size. */
export function resizeGray(src, sw, sh, dw, dh) {
  const out = new Uint8ClampedArray(dw * dh);
  const fx = sw / dw, fy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.max(0, (y + 0.5) * fy - 0.5)), y0 = Math.floor(sy), y1 = Math.min(sh - 1, y0 + 1), ty = sy - y0;
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.max(0, (x + 0.5) * fx - 0.5)), x0 = Math.floor(sx), x1 = Math.min(sw - 1, x0 + 1), tx = sx - x0;
      const top = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx;
      const bottom = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * dw + x] = Math.round(top * (1 - ty) + bottom * ty);
    }
  }
  return out;
}

/**
 * Edges from soft (0: as the model gave them) to sharp (1: nearly cut with scissors), as an S-curve around the middle.
 * Returns a new mask.
 */
export function edges(mask, sharpness) {
  const k = Math.max(0, Math.min(1, sharpness));
  if (k === 0) return Uint8ClampedArray.from(mask);
  const half = 0.5 * (1 - k) + 0.02; // how far either side of the middle stays partly see-through
  const table = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    const t = Math.min(1, Math.max(0, (v / 255 - 0.5 + half) / (2 * half)));
    table[v] = Math.round(t * t * (3 - 2 * t) * 255);
  }
  const out = new Uint8ClampedArray(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = table[mask[i]];
  return out;
}

/** Touch-ups for a mask of `n` pixels: for each, what the brush asked for (0..1 kept) and how strongly (0..1). */
export const newTouches = n => ({ want: new Float32Array(n), weight: new Float32Array(n) });

/**
 * A brush stroke along a line of points that keeps or removes, with a soft rim. Points and radius are in the mask's
 * own pixels. Each pixel takes the stroke once, at its strongest, laid over earlier touches as paint would be.
 */
export function brush(touches, w, h, points, radius, keep) {
  const r = Math.max(0.5, radius), soft = Math.max(1, r * 0.3);
  const strongest = new Map();
  const dab = p => {
    const x0 = Math.max(0, Math.floor(p.x - r)), x1 = Math.min(w - 1, Math.ceil(p.x + r));
    const y0 = Math.max(0, Math.floor(p.y - r)), y1 = Math.min(h - 1, Math.ceil(p.y + r));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
      if (d >= r) continue;
      const s = Math.min(1, (r - d) / soft), i = y * w + x;
      if (s > (strongest.get(i) || 0)) strongest.set(i, s);
    }
  };
  points.forEach((a, i) => {
    const b = points[i + 1];
    if (!b) return dab(a);
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.5, r / 4)));
    for (let k = 0; k < n; k++) dab({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n });
  });
  const t = keep ? 1 : 0;
  for (const [i, s] of strongest) {
    const w0 = touches.weight[i], w1 = 1 - (1 - w0) * (1 - s);
    touches.want[i] = (touches.want[i] * w0 * (1 - s) + t * s) / w1;
    touches.weight[i] = w1;
  }
}

/** The mask with the touch-ups laid over it. */
export function applyTouches(mask, touches) {
  if (!touches) return mask;
  const out = new Uint8ClampedArray(mask.length);
  for (let i = 0; i < mask.length; i++) {
    const w = touches.weight[i];
    out[i] = w ? Math.round(mask[i] * (1 - w) + touches.want[i] * 255 * w) : mask[i];
  }
  return out;
}

/**
 * The photo with its background replaced: `rgba` the photo, `mask` 0..255 (one per pixel), `background` null for
 * see-through, or an RGBA picture of the same size (a colour, a blurred copy, another picture) to put it on.
 * Returns new RGBA pixels.
 */
export function cutOut(rgba, mask, background) {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0, p = 0; p < mask.length; p++, i += 4) {
    const a = mask[p] / 255 * (rgba[i + 3] / 255);
    if (!background) {
      out[i] = rgba[i]; out[i + 1] = rgba[i + 1]; out[i + 2] = rgba[i + 2]; out[i + 3] = Math.round(a * 255);
    } else {
      for (let c = 0; c < 3; c++) out[i + c] = Math.round(rgba[i + c] * a + background[i + c] * (1 - a));
      out[i + 3] = Math.max(Math.round(a * 255), background[i + 3]);
    }
  }
  return out;
}

/** A plain colour picture of a size, for `cutOut`. */
export function plain(w, h, hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) || [0, 'ff', 'ff', 'ff'];
  const [r, g, b] = [1, 2, 3].map(i => parseInt(m[i], 16));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < out.length; i += 4) { out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = 255; }
  return out;
}

/** The enlarging model makes pictures 4 times as wide and tall. */
export const SCALE = 4;

/**
 * The overlapping tiles a photo is enlarged in, so a big photo needs little memory and shows progress: each tile's
 * part to read (with `pad` pixels of the photo around it, so the seams don't show) and the part of it to keep.
 */
export function tiles(w, h, size = 128, pad = 12) {
  const out = [];
  for (let y = 0; y < h; y += size) for (let x = 0; x < w; x += size) {
    const cw = Math.min(size, w - x), ch = Math.min(size, h - y);
    const rx = Math.max(0, x - pad), ry = Math.max(0, y - pad);
    const rw = Math.min(w, x + cw + pad) - rx, rh = Math.min(h, y + ch + pad) - ry;
    out.push({ x, y, w: cw, h: ch, read: { x: rx, y: ry, w: rw, h: rh } });
  }
  return out;
}

/** RGBA pixels (a rectangle of a photo) as the model's input: three planes of 0..1. */
export function toPlanes(rgba, w, h) {
  const n = w * h, out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = rgba[i * 4 + c] / 255;
  return out;
}

/**
 * Puts an enlarged tile (three planes, `tw`×`th`, the tile's read part times 4) into the big picture's RGBA pixels
 * (`bw` wide), keeping only the tile's own part. `alpha` is the photo's own see-through, enlarged alongside.
 */
export function placeTile(big, bw, planes, tw, th, tile) {
  const n = tw * th;
  const ox = (tile.x - tile.read.x) * SCALE, oy = (tile.y - tile.read.y) * SCALE;
  for (let y = 0; y < tile.h * SCALE; y++) for (let x = 0; x < tile.w * SCALE; x++) {
    const s = (oy + y) * tw + ox + x, d = ((tile.y * SCALE + y) * bw + tile.x * SCALE + x) * 4;
    for (let c = 0; c < 3; c++) big[d + c] = Math.round(Math.min(1, Math.max(0, planes[c * n + s])) * 255);
    big[d + 3] = 255;
  }
}

/** The biggest result enlarging may make, in pixels (a phone's or a browser's memory runs out beyond). */
export const MOST_PIXELS = 24000000;
/**
 * Whether a photo can be made `times` as big. The model always works at 4 times; for 2 times it's given the photo at
 * half size, so the work and the result are the same size.
 */
export const canEnlarge = (w, h, times = 4) => w * h * times * times <= MOST_PIXELS;

/** The saved file's name: "beach (cut out).png", "beach (2x).jpg", "beach (cut out, 4x).png". */
export function savedName(name, { cut, times, seeThrough }) {
  const base = String(name || 'photo').replace(/\.[^.\\/]+$/, '').trim() || 'photo';
  const what = [cut ? 'cut out' : '', times > 1 ? `${times}x` : ''].filter(Boolean).join(', ');
  return `${base}${what ? ` (${what})` : ''}.${seeThrough ? 'png' : 'jpg'}`;
}
