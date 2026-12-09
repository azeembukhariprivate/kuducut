# KUDUCUT

Take the background out of photos, or make them bigger and sharper, in the browser. A free web app; nothing leaves the
device.
Part of the KUDU family of free, open-source (MIT) apps by Azeem Bukhari.

## Working with Azeem (the owner)

- **Branches:** work on `main` and push to `main`. Ask before creating any other branch.
- **New features:** first say what you understood, and ask your doubts and suggestions, one question at a time.
  Only start building when Azeem says "build".
- **Look:** keep the app's current look (the KUDU apps' calm style, light and dark following the device, the violet
  accent). No redesigns unless asked.
- **Credit:** About says "Made by Azeem, with Claude and ♥" (the heart in the accent colour). Keep it.
- **Commits:** author `Azeem Bukhari <12558389+azeembukhariprivate@users.noreply.github.com>`. Clear messages that say
  what changed and why. Don't put AI model names or versions in commits, code or docs.
- **Words:** the app's text, README and notes use plain everyday words, not technical jargon.
- **Before pushing:** run the tests locally, and re-read the diff. After pushing, watch the GitHub Actions
  build until it's green; fix failures, never skip or disable a test to get green.

## Rules

- Nothing is sent anywhere and nothing is loaded from other sites (a test checks; the page carries its own
  Content-Security-Policy, the same as `tools/serve.mjs` sends, less `frame-ancestors`).
- The photos opened are only read; saving makes a new file ("name (cut out, 2x).png/.jpg", `savedName`).

## How the app is built

- Plain JavaScript modules in `src/`, no build step. One page (`index.html`, its styles inside it).
- The models run in a module worker (`src/worker.js`) with ONNX Runtime Web 1.31.1 (the WebGPU build, falling back to
  wasm; one thread unless the page is cross-origin isolated). Messages: `{ id, model: 'mask'|'enlarge', input, dims }`.
- `models/silueta.onnx`: U²-Net's small "silueta" (Apache-2.0, as published by rembg, the same one KUDUCK uses), 320×320.
  `models/enlarge-x4.onnx`: Real-ESRGAN realesr-general-x4v3 (BSD-3), written as ONNX without PyTorch by
  `tools/make_enlarger.py` from the pinned .pth; kept in git (4.9 MB, its checksum tested).
- `vendor/ort/` and `models/silueta.onnx` are not in git: `node tools/get_parts.mjs` downloads them, checked by
  checksum (the workflow does this before the tests).
- `src/core.js`: plain sums, tested without a browser: the mask's input and output, `edges` (soft/sharp), touch-ups
  (`newTouches`, `brush`, `applyTouches`: each pixel wants keep or remove with a weight), `cutOut`, the tiles photos are
  enlarged in (`tiles`, `toPlanes`, `placeTile`), `canEnlarge` (24 million pixels at most), `savedName`.
- `src/main.js`: the screens. The mask is found at a working size (2048 at most) and used for the result at any size;
  a 2× result is the 4× model on the photo halved. One job at a time, with a Stop button. `?test` adds `window.kuducut`.
- Works offline: `sw.js` lists the files (`node tools/list_files.mjs`); the models and the engine's big wasm are kept
  the first time they're used. Its `VERSION` must match `package.json` and `src/main.js` (a test checks).
- Icons: `docs/logo.svg`, made into `assets/icons` by `node tools/make_icons.mjs`.

```
node tools/get_parts.mjs   # first
npm test                   # the sums and the files
npm run test:browser       # the real app with the real models in Chromium; screenshots in screenshots/
npm run serve              # http://localhost:8080/
```

## Releasing

1. Raise `version` in `package.json`, `VERSION` in `sw.js` and in `src/main.js`.
2. Run `node tools/list_files.mjs` if files were added or removed.
3. Commit and push to `main`. GitHub Actions (`.github/workflows/build.yml`) tests it and puts it online at
   https://azeembukhariprivate.github.io/kuducut/ (GitHub Pages).
