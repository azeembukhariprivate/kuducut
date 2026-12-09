// The files: the offline copy lists everything, the version is the same everywhere, nothing is fetched from other
// sites, the page carries the same safety rules as the test server, the makers are named, and the models are the
// ones we checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { appFiles, LATER } from '../tools/list_files.mjs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const sha256 = f => createHash('sha256').update(readFileSync(new URL('../' + f, import.meta.url))).digest('hex');

test('one version everywhere', () => {
  const v = JSON.parse(read('package.json')).version;
  assert.match(read('sw.js'), new RegExp(`const VERSION = '${v}'`));
  assert.match(read('src/main.js'), new RegExp(`export const VERSION = '${v}'`));
});

test('the offline copy lists every file the app needs, and only files that exist', () => {
  const listed = [...read('sw.js').match(/const FILES = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(listed, appFiles(), 'run: node tools/list_files.mjs');
  for (const f of listed) if (f !== './') assert.ok(existsSync(new URL('../' + f, import.meta.url)), f);
  for (const f of ['src/main.js', 'src/core.js', 'src/worker.js', 'vendor/ort/ort.webgpu.min.mjs'])
    assert.ok(listed.includes(f), f);
  // The big files are kept the first time they're used; the service worker knows them by the same pattern.
  for (const f of ['models/silueta.onnx', 'models/enlarge-x4.onnx', 'vendor/ort/ort-wasm-simd-threaded.asyncify.wasm']) {
    assert.ok(LATER.test(f), f);
    assert.ok(existsSync(new URL('../' + f, import.meta.url)), f + ' (node tools/get_parts.mjs)');
  }
});

test("the app's own pages and code fetch nothing from other sites", () => {
  const own = ['index.html', 'sw.js', ...readdirSync(new URL('../src/', import.meta.url)).map(f => 'src/' + f)];
  for (const f of own) {
    const text = read(f).replace(/<a href="https?:[^"]*"/g, '');
    assert.ok(!/(src|href)\s*=\s*["']https?:/i.test(text), `${f}: nothing loaded from another site`);
    assert.ok(!/fetch\(\s*["'`]https?:/.test(text) && !/XMLHttpRequest|sendBeacon|WebSocket/.test(text), `${f}: nothing sent anywhere`);
  }
});

test("the page carries the safety rules the test server sends (all but the one a page can't set itself)", async () => {
  const { RULES } = await import('../tools/serve.mjs');
  const meta = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(read('index.html'))[1];
  assert.equal(meta, RULES.replace("; frame-ancestors 'none'", ''));
  assert.match(RULES, /connect-src 'self';/, 'nothing reached on other sites');
});

test('the models are the ones checked', () => {
  assert.equal(sha256('models/enlarge-x4.onnx'), '19d019d6f6d290fe21af08968de698f7507b2c7506fd1d52bca7e3c73ed30c27', 'python tools/make_enlarger.py');
  assert.equal(sha256('models/silueta.onnx'), '75da6c8d2f8096ec743d071951be73b4a8bc7b3e51d9a6625d63644f90ffeedb');
});

test('the credit, the licences and the makers are there', () => {
  assert.match(read('index.html'), /Made by Azeem, with Claude and <span class="heart"/);
  const notices = read('THIRD-PARTY-NOTICES.txt');
  for (const w of ['ONNX Runtime Web', 'Microsoft', 'U²-Net', 'Xuebin Qin', 'rembg', 'Real-ESRGAN', 'Xintao Wang', 'Apache License 2.0', 'BSD 3-Clause'])
    assert.ok(notices.includes(w), w);
  for (const f of ['LICENSE', 'licenses/Apache-2.0.txt', 'licenses/BSD-3-Clause-Real-ESRGAN.txt']) assert.ok(existsSync(new URL('../' + f, import.meta.url)), f);
});
