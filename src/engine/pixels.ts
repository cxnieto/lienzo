export interface Rect { x: number; y: number; w: number; h: number }

/** An image in memory: RGBA with straight alpha, or one byte per pixel for masks. */
export class Pixels {
  readonly data: Uint8ClampedArray<ArrayBuffer>
  /** Goes up on every change, so the renderer knows what to send again. */
  version = 0
  dirty: Rect | null = null

  constructor(readonly w: number, readonly h: number, readonly channels: 4 | 1 = 4, data?: Uint8ClampedArray<ArrayBuffer>) {
    this.data = data ?? new Uint8ClampedArray(w * h * channels)
  }

  static mask(w: number, h: number, value = 0) {
    const m = new Pixels(w, h, 1)
    if (value) m.data.fill(value)
    return m
  }

  touch(r: Rect = { x: 0, y: 0, w: this.w, h: this.h }) {
    this.version++
    this.dirty = this.dirty ? union(this.dirty, r) : { ...r }
  }

  copy() { return new Pixels(this.w, this.h, this.channels, this.data.slice()) }

  read(r: Rect) {
    const out = new Uint8ClampedArray(r.w * r.h * this.channels)
    const row = r.w * this.channels
    for (let y = 0; y < r.h; y++) {
      const at = ((r.y + y) * this.w + r.x) * this.channels
      out.set(this.data.subarray(at, at + row), y * row)
    }
    return out
  }

  write(r: Rect, from: Uint8ClampedArray) {
    const row = r.w * this.channels
    for (let y = 0; y < r.h; y++) this.data.set(from.subarray(y * row, (y + 1) * row), ((r.y + y) * this.w + r.x) * this.channels)
    this.touch(r)
  }

  /** A copy with another size, placed at an offset. What is new is empty. */
  placed(w: number, h: number, dx: number, dy: number, fill = 0) {
    const out = new Pixels(w, h, this.channels)
    if (fill) out.data.fill(fill)
    const r = clip({ x: dx, y: dy, w: this.w, h: this.h }, w, h)
    if (r) out.write(r, this.read({ x: r.x - dx, y: r.y - dy, w: r.w, h: r.h }))
    return out
  }

  bounds(): Rect | null {
    let [x0, y0, x1, y1] = [this.w, this.h, -1, -1]
    const c = this.channels
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      if (!this.data[(y * this.w + x) * c + c - 1]) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      y1 = y
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
  }
}

export function union(a: Rect, b: Rect): Rect {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

export function clip(r: Rect, w: number, h: number): Rect | null {
  const [x, y] = [Math.max(0, Math.floor(r.x)), Math.max(0, Math.floor(r.y))]
  const out = { x, y, w: Math.min(w, Math.ceil(r.x + r.w)) - x, h: Math.min(h, Math.ceil(r.y + r.h)) - y }
  return out.w > 0 && out.h > 0 ? out : null
}
