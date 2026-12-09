// Uses the real app in a browser (Chromium through Playwright) with the real models: a made-up photo (a figure in
// front of sky and grass) has its background removed, is put on other backgrounds, touched up, made bigger and saved.
// Fails on any error in the page. Pictures go to screenshots/.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { serve } from '../tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = new URL('../screenshots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const PORT = 8099, ADDRESS = `http://localhost:${PORT}/?test`;
const server = await serve(PORT);
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors = [];
const watch = page => {
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
};
const step = async (name, fn) => {
  process.stdout.write(`- ${name} ... `);
  const t = Date.now();
  await fn();
  assert.deepEqual(errors, [], 'no errors in the page');
  console.log(`ok (${((Date.now() - t) / 1000).toFixed(1)} s)`);
};
const shot = async (page, name) => {
  await page.evaluate(() => document.getElementById('toast').classList.remove('show'));
  await page.waitForTimeout(250);
  await page.screenshot({ path: out + name + '.png' });
};

/** A made-up photo, drawn in the browser: sky, grass, and a person standing in the middle. */
async function madeUpPhoto(page, w, h) {
  const b64 = await page.evaluate(async ([w, h]) => {
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, h * 0.65);
    sky.addColorStop(0, '#5aa0e6'); sky.addColorStop(1, '#cfe6f7');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    g.fillStyle = '#5c9e3c'; g.fillRect(0, h * 0.65, w, h);
    g.fillStyle = 'rgba(255,255,255,.8)';
    for (const [x, y, r] of [[0.15, 0.15, 0.06], [0.22, 0.13, 0.08], [0.8, 0.22, 0.07]]) { g.beginPath(); g.arc(x * w, y * h, r * w, 0, 7); g.fill(); }
    const cx = w / 2;
    g.fillStyle = '#c0392b'; // a red top
    g.beginPath(); g.moveTo(cx - w * 0.16, h); g.quadraticCurveTo(cx - w * 0.17, h * 0.45, cx, h * 0.44); g.quadraticCurveTo(cx + w * 0.17, h * 0.45, cx + w * 0.16, h); g.fill();
    g.fillStyle = '#e0ac69'; // the face
    g.beginPath(); g.ellipse(cx, h * 0.3, w * 0.075, h * 0.1, 0, 0, 7); g.fill();
    g.fillStyle = '#2d1b0e'; // hair
    g.beginPath(); g.ellipse(cx, h * 0.23, w * 0.08, h * 0.05, 0, Math.PI, 0); g.fill();
    g.fillStyle = '#222';
    for (const dx of [-0.028, 0.028]) { g.beginPath(); g.arc(cx + dx * w, h * 0.29, w * 0.008, 0, 7); g.fill(); }
    const blob = await c.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (const x of bytes) s += String.fromCharCode(x);
    return btoa(s);
  }, [w, h]);
  return Buffer.from(b64, 'base64');
}

/** Size and see-through of a saved picture, read in the browser. */
const look = (page, bytes, type) => page.evaluate(async ([b64, type]) => {
  const bin = atob(b64), arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const bm = await createImageBitmap(new Blob([arr], { type }));
  const c = new OffscreenCanvas(bm.width, bm.height), g = c.getContext('2d');
  g.drawImage(bm, 0, 0);
  const at = (fx, fy) => [...g.getImageData(Math.floor(fx * bm.width), Math.floor(fy * bm.height), 1, 1).data];
  return { w: bm.width, h: bm.height, corner: at(0.03, 0.03), middle: at(0.5, 0.7) };
}, [Buffer.from(bytes).toString('base64'), type]);

try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, acceptDownloads: true });
  watch(page);
  const state = () => page.evaluate(() => kuducut.state());
  const idle = () => page.waitForFunction(() => !kuducut.state().busy && document.getElementById('busy').hidden, null, { timeout: 240000 });
  const photo = await madeUpPhoto(page, 480, 600);
  const second = await madeUpPhoto(page, 300, 200);

  await step('the first screen', async () => {
    await page.goto(ADDRESS);
    await page.waitForFunction(() => window.kuducut);
    assert.match(await page.locator('#home .lead').textContent(), /never sent anywhere/);
    await shot(page, '1-home');
  });

  await step('the background is found and taken away', async () => {
    await page.setInputFiles('#pick', [
      { name: 'Inaara.png', mimeType: 'image/png', buffer: photo },
      { name: 'Small.png', mimeType: 'image/png', buffer: second }
    ]);
    await page.waitForFunction(() => kuducut.state().photos.length === 2);
    await idle();
    const s = await state();
    assert.equal(s.current, 'Inaara.png');
    assert.ok(s.photos[0].masked);
    const person = await page.evaluate(() => kuducut.kept(0.42, 0.5, 0.58, 0.95));
    const corners = await page.evaluate(() => (kuducut.kept(0, 0, 0.15, 0.15) + kuducut.kept(0.85, 0.85, 1, 1)) / 2);
    console.log(`(person kept ${person.toFixed(2)}, corners ${corners.toFixed(2)}, graphics card ${s.gpu}) `);
    assert.ok(person > 0.7, 'the person stays');
    assert.ok(corners < 0.2, 'the background goes');
    await shot(page, '2-cut-out');
  });

  await step('other backgrounds, and before and after', async () => {
    await page.click('[data-bg="white"]');
    await page.click('[data-bg="blur"]');
    await page.click('[data-bg="colour"]');
    assert.ok(await page.locator('#colourBox').isVisible());
    await page.locator('#compare').fill('50');
    assert.ok(await page.locator('#split').isVisible());
    await shot(page, '3-colour-and-compare');
    await page.locator('#compare').fill('0');
    await page.click('[data-bg="none"]');
  });

  await step('touch-ups: brushed away and brushed back', async () => {
    await page.click('#brushRemove');
    const box = await page.locator('#after').boundingBox();
    const at = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
    const before = await page.evaluate(() => kuducut.kept(0.45, 0.75, 0.55, 0.85));
    let p = at(0.44, 0.8); await page.mouse.move(p.x, p.y); await page.mouse.down();
    p = at(0.56, 0.8); await page.mouse.move(p.x, p.y, { steps: 6 }); await page.mouse.up();
    const removed = await page.evaluate(() => kuducut.kept(0.47, 0.78, 0.53, 0.82));
    assert.ok(removed < 0.1 && before > 0.7, `removed: ${before} -> ${removed}`);
    await page.click('#brushKeep');
    p = at(0.44, 0.8); await page.mouse.move(p.x, p.y); await page.mouse.down();
    p = at(0.56, 0.8); await page.mouse.move(p.x, p.y, { steps: 6 }); await page.mouse.up();
    assert.ok(await page.evaluate(() => kuducut.kept(0.47, 0.78, 0.53, 0.82)) > 0.9, 'brushed back');
    await page.click('#untouch');
    await page.click('#brushKeep');
    assert.equal((await state()).brush, null);
  });

  await step('saved see-through, as a new PNG', async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    assert.equal(download.suggestedFilename(), 'Inaara (cut out).png');
    const got = await look(page, readFileSync(await download.path()), 'image/png');
    assert.deepEqual([got.w, got.h], [480, 600]);
    assert.ok(got.corner[3] < 40, `see-through corner ${got.corner}`);
    assert.ok(got.middle[3] > 200 && got.middle[0] > 150, `the red top stays ${got.middle}`);
  });

  await step('made 2 times as big, and saved as JPEG on white', async () => {
    await page.locator('.item').nth(1).click();
    await idle();
    await page.click('[data-bg="white"]');
    await page.click('[data-times="2"]');
    await idle();
    assert.deepEqual((await state()).photos[1].big, [2]);
    assert.match(await page.locator('#size').textContent(), /300 × 200 → 600 × 400/);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    assert.equal(download.suggestedFilename(), 'Small (cut out, 2x).jpg');
    const got = await look(page, readFileSync(await download.path()), 'image/jpeg');
    assert.deepEqual([got.w, got.h], [600, 400]);
    assert.ok(got.corner.slice(0, 3).every(v => v > 235), `white corner ${got.corner}`);
    await shot(page, '4-bigger');
  });

  await step('made 4 times as big without cutting, compared with plain stretching', async () => {
    await page.click('#cut');
    await page.click('[data-times="4"]');
    await idle();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    assert.equal(download.suggestedFilename(), 'Small (4x).jpg');
    const bytes = readFileSync(await download.path());
    // Sharper than the browser's own stretching: more change from pixel to pixel around the face.
    const sharpness = await page.evaluate(async ([b64, small]) => {
      const load = async (b, type) => { const bin = atob(b), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return createImageBitmap(new Blob([a], { type })); };
      const big = await load(b64, 'image/jpeg'), orig = await load(small, 'image/png');
      const edge = bm => {
        const c = new OffscreenCanvas(1200, 800), g = c.getContext('2d');
        g.imageSmoothingQuality = 'high'; g.drawImage(bm, 0, 0, 1200, 800);
        const d = g.getImageData(500, 100, 200, 250).data; let s = 0;
        for (let y = 0; y < 250; y++) for (let x = 1; x < 200; x++) { const i = (y * 200 + x) * 4; s += Math.abs(d[i] - d[i - 4]) + Math.abs(d[i + 1] - d[i - 3]); }
        return s;
      };
      return { model: edge(big), stretched: edge(orig) };
    }, [bytes.toString('base64'), second.toString('base64')]);
    assert.ok(sharpness.model > sharpness.stretched * 1.1, JSON.stringify(sharpness));
  });

  await step('the same settings for all, and saving them all', async () => {
    await page.click('#useForAll');
    const s = await state();
    assert.deepEqual(s.photos[0].settings.times, 4);
    await page.click('[data-times="1"]');
    await page.click('#useForAll');
    const names = [];
    page.on('download', d => names.push(d.suggestedFilename()));
    await page.click('#saveAll');
    await page.waitForFunction(() => /2 photos saved/.test(document.getElementById('toast').textContent), null, { timeout: 120000 });
    assert.deepEqual(names.sort(), ['Inaara.jpg', 'Small.jpg']);
  });

  await step('on a phone', async () => {
    const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 });
    watch(phone);
    await phone.goto(ADDRESS);
    await phone.waitForFunction(() => window.kuducut);
    await phone.setInputFiles('#pick', { name: 'Inaara.png', mimeType: 'image/png', buffer: photo });
    await phone.waitForFunction(() => kuducut.state().photos.length === 1 && kuducut.state().photos[0].masked, null, { timeout: 120000 });
    await phone.waitForTimeout(300);
    const width = await phone.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 390, `no sideways scrolling (${width})`);
    await phone.screenshot({ path: out + '5-phone.png' });
    await phone.close();
  });

  await step('About names the makers and keeps the credit', async () => {
    await page.click('#about');
    assert.match(await page.locator('#aboutBox').textContent(), /Made by Azeem, with Claude and ♥/);
    await page.click('#aboutBox [data-close]');
  });
  console.log('All done.');
} finally {
  await browser.close();
  server.close();
}
