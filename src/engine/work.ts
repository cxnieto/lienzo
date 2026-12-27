import type { Job } from './worker'

let worker: Worker | undefined
let next = 0
const waiting = new Map<number, { ok: (v: Uint8ClampedArray<ArrayBuffer> | null) => void; no: (e: Error) => void }>()

/** Long jobs run beside the page, so it never freezes. */
export function work(job: Job): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id)
      waiting.delete(data.id)
      if (data.error) w?.no(new Error(data.error))
      else w?.ok(data.out)
    }
    worker.onerror = e => { for (const w of waiting.values()) w.no(new Error(e.message)); waiting.clear(); worker = undefined }
  }
  const id = next++
  return new Promise((ok, no) => { waiting.set(id, { ok, no }); worker!.postMessage({ id, job }) })
}
