// Runs the two models away from the page, so it stays responsive: the background model (U²-Net "silueta") and the
// enlarger (Real-ESRGAN). ONNX Runtime Web uses the graphics card where the browser allows (WebGPU), else the
// processor. The models come from this site; the first time, they're fetched with progress, then kept by the browser.
import * as ort from '../vendor/ort/ort.webgpu.min.mjs';

ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
ort.env.wasm.proxy = false;
ort.env.logLevel = 'error';

const MODELS = { mask: '../models/silueta.onnx', enlarge: '../models/enlarge-x4.onnx' };
const sessions = {};
let gpu = null;

/** Whether the graphics card can be used (asked once). */
async function hasGpu() {
  if (gpu !== null) return gpu;
  try { gpu = !!(self.navigator.gpu && await self.navigator.gpu.requestAdapter()); } catch { gpu = false; }
  if (self.location.search.includes('cpu')) gpu = false;
  return gpu;
}

/** A model's bytes, telling the page how much has come. */
async function fetchModel(name) {
  const res = await fetch(new URL(MODELS[name], import.meta.url));
  if (!res.ok) throw new Error(`The ${name === 'mask' ? 'background' : 'enlarging'} helper couldn't be fetched (${res.status}).`);
  const total = Number(res.headers.get('Content-Length')) || 0;
  if (!res.body || !total) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader(), parts = [];
  let got = 0, last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    if (got - last > total / 50) { last = got; postMessage({ fetching: name, got, total }); }
  }
  const all = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  postMessage({ fetching: name, got, total, done: true });
  return all;
}

function session(name) {
  return sessions[name] ||= (async () => {
    const bytes = await fetchModel(name);
    const providers = (await hasGpu()) ? ['webgpu', 'wasm'] : ['wasm'];
    try {
      return await ort.InferenceSession.create(bytes, { executionProviders: providers, graphOptimizationLevel: 'all' });
    } catch (e) {
      if (providers.length === 1) throw e;
      gpu = false;
      return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    }
  })().catch(e => { delete sessions[name]; throw e; });
}

self.onmessage = async ({ data }) => {
  const { id, model, input, dims } = data;
  try {
    const s = await session(model);
    const result = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, dims) });
    const out = result[s.outputNames[0]];
    const output = out.data instanceof Float32Array ? out.data : Float32Array.from(await out.getData());
    self.postMessage({ id, output, dims: out.dims, gpu }, [output.buffer]);
  } catch (e) {
    self.postMessage({ id, error: String((e && e.message) || e) });
  }
};
