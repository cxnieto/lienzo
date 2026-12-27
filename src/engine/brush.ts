import { clip, type Pixels, type Rect, union } from './pixels'

export interface Tip { size: number; hard: number; opacity: number }
export type Ink = { kind: 'color'; r: number; g: number; b: number } | { kind: 'erase' } | { kind: 'mask'; value: number } | { kind: 'clone'; dx: number; dy: number } | { kind: 'none' }

export interface Patch { px: Pixels; rect: Rect; before: Uint8ClampedArray; after: Uint8ClampedArray }

/** One press of the brush. The whole stroke is one layer of paint: going over the same place twice does not add. */
export class Stroke {
  readonly cover: Uint8ClampedArray
  private before: Uint8ClampedArray
  private last?: [number, number]
  private left = 0
  area: Rect | null = null

  /** `m` goes from the document to the pixels of the target; `back` goes the other way. */
  constructor(readonly px: Pixels, private ink: Ink, private tip: Tip, private m: number[], private back: number[], private selection: Pixels | null) {
    this.cover = new Uint8ClampedArray(px.w * px.h)
    this.before = px.data.slice()
  }

  private get scale() { return Math.sqrt(Math.abs(this.m[0] * this.m[3] - this.m[1] * this.m[2])) }

  to(x: number, y: number, pressure = 1) {
    const p: [number, number] = [this.m[0] * x + this.m[2] * y + this.m[4], this.m[1] * x + this.m[3] * y + this.m[5]]
    const r = Math.max(0.5, (this.tip.size / 2) * this.scale * pressure)
    const gap = Math.max(0.5, r * 0.22)
    let area: Rect | null = null
    const dab = (cx: number, cy: number) => { const d = this.stamp(cx, cy, r); if (d) area = area ? union(area, d) : d }
    if (!this.last) dab(...p)
    else {
      const [x0, y0] = this.last
      const length = Math.hypot(p[0] - x0, p[1] - y0)
      let at = gap - this.left
      for (; at <= length; at += gap) dab(x0 + ((p[0] - x0) * at) / length, y0 + ((p[1] - y0) * at) / length)
      this.left = length - (at - gap)
    }
    this.last = p
    if (area) { this.area = this.area ? union(this.area, area) : area; this.paint(area) }
  }

  private stamp(cx: number, cy: number, r: number): Rect | null {
    const { w, h } = this.px
    const rect = clip({ x: cx - r - 1, y: cy - r - 1, w: r * 2 + 3, h: r * 2 + 3 }, w, h)
    if (!rect) return null
    const core = r * Math.min(0.98, this.tip.hard)
    for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      if (d >= r + 0.5) continue
      let a = Math.min(1, r + 0.5 - d)
      if (d > core && r > 1) { const t = Math.min(1, (d - core) / (r - core)); a *= 1 - t * t * (3 - 2 * t) }
      const i = y * w + x
      const v = a * 255
      if (v > this.cover[i]) this.cover[i] = v
    }
    return rect
  }

  private paint(r: Rect) {
    const { ink, before, px, cover } = this
    if (ink.kind === 'none') return
    const { w, h, data, channels } = px
    const strength = this.tip.opacity / 255
    const s = this.selection
    const b = this.back
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      const i = y * w + x
      if (!cover[i]) continue
      let a = cover[i] * strength
      if (s) {
        const sx = Math.floor(b[0] * (x + 0.5) + b[2] * (y + 0.5) + b[4])
        const sy = Math.floor(b[1] * (x + 0.5) + b[3] * (y + 0.5) + b[5])
        a *= sx < 0 || sy < 0 || sx >= s.w || sy >= s.h ? 0 : s.data[sy * s.w + sx] / 255
      }
      if (channels === 1) { data[i] = before[i] + ((ink.kind === 'mask' ? ink.value : 255) - before[i]) * a; continue }
      const o = i * 4
      const was = before[o + 3] / 255
      if (ink.kind === 'erase') { data[o + 3] = before[o + 3] * (1 - a); continue }
      let [cr, cg, cb] = [0, 0, 0]
      if (ink.kind === 'color') [cr, cg, cb] = [ink.r, ink.g, ink.b]
      else if (ink.kind === 'clone') {
        const [fx, fy] = [Math.round(x + ink.dx), Math.round(y + ink.dy)]
        if (fx < 0 || fy < 0 || fx >= w || fy >= h) continue
        const f = (fy * w + fx) * 4
        a *= before[f + 3] / 255
        ;[cr, cg, cb] = [before[f], before[f + 1], before[f + 2]]
      }
      const now = a + was * (1 - a)
      if (now <= 0) continue
      const k = a / now
      data[o] = before[o] + (cr - before[o]) * k
      data[o + 1] = before[o + 1] + (cg - before[o + 1]) * k
      data[o + 2] = before[o + 2] + (cb - before[o + 2]) * k
      data[o + 3] = now * 255
    }
    px.touch(r)
  }

  end(): Patch | null {
    const rect = this.area
    if (!rect) return null
    const { w, channels: c } = this.px
    const before = new Uint8ClampedArray(rect.w * rect.h * c)
    for (let y = 0; y < rect.h; y++) before.set(this.before.subarray(((rect.y + y) * w + rect.x) * c, ((rect.y + y) * w + rect.x + rect.w) * c), y * rect.w * c)
    return { px: this.px, rect, before, after: this.px.read(rect) }
  }
}
