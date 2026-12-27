import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { cutBox, follow } from './cut'
import { heal } from './heal'

ort.env.wasm.wasmPaths = { wasm }
ort.env.wasm.numThreads = 1
let model: Promise<ort.InferenceSession> | undefined

type Data = Uint8ClampedArray<ArrayBuffer>
export type Job =
  | { kind: 'box'; data: Data; w: number; h: number; box: { x: number; y: number; w: number; h: number } }
  | { kind: 'heal'; data: Data; w: number; h: number; hole: Uint8Array<ArrayBuffer> }
  | { kind: 'subject'; data: Data; w: number; h: number; model: string }

const SIDE = 320

/** U²-Net (small) says what the photo is about; the guided filter makes its border follow the photo. */
async function subject({ data, w, h, model: url }: Extract<Job, { kind: 'subject' }>) {
  model ??= ort.InferenceSession.create(url, { executionProviders: ['wasm'] })
  model.catch(() => { model = undefined })
  const net = await model
  const from = new OffscreenCanvas(w, h)
  from.getContext('2d')!.putImageData(new ImageData(data, w, h), 0, 0)
  const c = new OffscreenCanvas(SIDE, SIDE).getContext('2d')!
  c.fillStyle = '#fff'
  c.fillRect(0, 0, SIDE, SIDE)
  c.imageSmoothingQuality = 'high'
  c.drawImage(from, 0, 0, SIDE, SIDE)
  const px = c.getImageData(0, 0, SIDE, SIDE).data
  const n = SIDE * SIDE
  let top = 1
  for (let i = 0; i < n * 4; i++) if (i % 4 !== 3) top = Math.max(top, px[i])
  const input = new Float32Array(n * 3)
  const mean = [0.485, 0.456, 0.406], dev = [0.229, 0.224, 0.225]
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) input[k * n + i] = (px[i * 4 + k] / top - mean[k]) / dev[k]
  const result = await net.run({ [net.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) })
  const map = result[net.outputNames[0]].data as Float32Array
  let [low, high] = [Infinity, -Infinity]
  for (const v of map) { low = Math.min(low, v); high = Math.max(high, v) }
  return follow(map.map(v => (v - low) / (high - low || 1)), SIDE, SIDE, data, w, h)
}

self.onmessage = async ({ data: { id, job } }: MessageEvent<{ id: number; job: Job }>) => {
  try {
    const out = job.kind === 'box' ? cutBox(job.data, job.w, job.h, job.box) : job.kind === 'heal' ? heal(job.data, job.w, job.h, job.hole) : await subject(job)
    postMessage({ id, out }, { transfer: out ? [out.buffer] : [] })
  } catch (e) {
    postMessage({ id, error: String((e as Error)?.message ?? e) })
  }
}
