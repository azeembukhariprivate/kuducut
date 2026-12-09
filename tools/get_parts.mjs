// Downloads the two big parts KUDUCUT runs on, each checked against its known checksum, so they aren't kept in git:
//   ONNX Runtime Web 1.31.1 (MIT) from npm into vendor/ort/, and the "silueta" background model (U²-Net, Apache-2.0,
//   as published by the rembg project and used by KUDUCK) into models/.      node tools/get_parts.mjs
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const PARTS = {
  ort: {
    url: 'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz',
    sha512: '5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==',
    files: ['ort.webgpu.min.mjs', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']
  },
  silueta: {
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/silueta.onnx',
    sha256: '75da6c8d2f8096ec743d071951be73b4a8bc7b3e51d9a6625d63644f90ffeedb',
    to: 'models/silueta.onnx'
  }
};

async function download(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
const hash = (kind, data, enc) => createHash(kind).update(data).digest(enc);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ortDir = join(root, 'vendor/ort');
  if (!PARTS.ort.files.every(f => existsSync(join(ortDir, f)))) {
    const tgz = await download(PARTS.ort.url);
    if (hash('sha512', tgz, 'base64') !== PARTS.ort.sha512) throw new Error('ONNX Runtime Web: not the published package');
    const tmp = mkdtempSync(join(tmpdir(), 'ort-'));
    writeFileSync(join(tmp, 'ort.tgz'), tgz);
    execFileSync('tar', ['-xzf', join(tmp, 'ort.tgz'), '-C', tmp]);
    mkdirSync(ortDir, { recursive: true });
    for (const f of PARTS.ort.files) copyFileSync(join(tmp, 'package/dist', f), join(ortDir, f));
    rmSync(tmp, { recursive: true, force: true });
    console.log('ONNX Runtime Web: ready');
  }
  const to = join(root, PARTS.silueta.to);
  if (!existsSync(to) || hash('sha256', readFileSync(to), 'hex') !== PARTS.silueta.sha256) {
    const data = await download(PARTS.silueta.url);
    if (hash('sha256', data, 'hex') !== PARTS.silueta.sha256) throw new Error('silueta.onnx: not the published file');
    mkdirSync(join(root, 'models'), { recursive: true });
    writeFileSync(to, data);
    console.log('Background model: ready');
  }
}
