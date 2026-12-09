// Keeps a copy of the app on the device, so it opens without the internet. A new version (VERSION below, the same
// as in package.json and src/main.js) fetches everything afresh. Files not listed (the two models and the engine's big file,
// each needed only for some jobs) are kept the first time they're used.
const VERSION = '1.0.0';
const CACHE = 'kuducut-' + VERSION;
const FILES = [
  './',
  'THIRD-PARTY-NOTICES.txt',
  'assets/icons/apple-touch-icon.png',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/maskable-512.png',
  'index.html',
  'manifest.webmanifest',
  'src/core.js',
  'src/main.js',
  'src/worker.js',
  'vendor/ort/ort-wasm-simd-threaded.asyncify.mjs',
  'vendor/ort/ort.webgpu.min.mjs'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('kuducut-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok && /\/(models\/[^/]+\.onnx|vendor\/ort\/[^/]+\.wasm)$/.test(e.request.url)) {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return res;
  })));
});
