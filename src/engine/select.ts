import type { Point } from './doc'
import { Pixels, type Rect } from './pixels'

export type Join = 'new' | 'add' | 'cut'

export function join(old: Pixels | null, shape: Pixels, how: Join): Pixels | null {
  if (how === 'new' || (!old && how === 'add')) return shape.bounds() ? shape : null
  if (!old) return null
  const out = new Pixels(old.w, old.h, 1)
  for (let i = 0; i < out.data.length; i++) out.data[i] = how === 'add' ? Math.max(old.data[i], shape.data[i]) : Math.min(old.data[i], 255 - shape.data[i])
  return out.bounds() ? out : null
}

export function invert(m: Pixels | null, w: number, h: number) {
  const out = Pixels.mask(w, h, 255)
  if (m) for (let i = 0; i < out.data.length; i++) out.data[i] = 255 - m.data[i]
  return out.bounds() ? out : null
}

/** Even-odd fill with four samples per row, so the borders are soft. */
export function polygon(w: number, h: number, points: Point[]): Pixels {
  const out = new Pixels(w, h, 1)
  if (points.length < 3) return out
  const ys = points.map(p => p[1])
  const [from, to] = [Math.max(0, Math.floor(Math.min(...ys))), Math.min(h, Math.ceil(Math.max(...ys)))]
  const row = new Float32Array(w)
  for (let y = from; y < to; y++) {
    row.fill(0)
    for (let s = 0; s < 4; s++) {
      const at = y + (s + 0.5) / 4
      const cuts: number[] = []
      points.forEach((a, i) => {
        const b = points[(i + 1) % points.length]
        if (a[1] <= at !== b[1] <= at) cuts.push(a[0] + ((at - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      })
      cuts.sort((a, b) => a - b)
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        const [x0, x1] = [Math.max(0, cuts[k]), Math.min(w, cuts[k + 1])]
        for (let x = Math.floor(x0); x < x1; x++) row[x] += (Math.min(x1, x + 1) - Math.max(x0, x)) / 4
      }
    }
    for (let x = 0; x < w; x++) out.data[y * w + x] = row[x] * 255
  }
  return out
}

export const box = (w: number, h: number, r: Rect) => polygon(w, h, [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]])
export function oval(w: number, h: number, r: Rect) {
  const n = 180
  return polygon(w, h, Array.from({ length: n }, (_, i) => [r.x + r.w / 2 + (Math.cos((i / n) * 2 * Math.PI) * r.w) / 2, r.y + r.h / 2 + (Math.sin((i / n) * 2 * Math.PI) * r.h) / 2]))
}

/** Everything that touches the point and has a similar color. */
export function wand(image: Pixels, x: number, y: number, tolerance: number, touching = true) {
  const { w, h, data } = image
  const out = new Pixels(w, h, 1)
  ;[x, y] = [Math.floor(x), Math.floor(y)]
  if (x < 0 || y < 0 || x >= w || y >= h) return out
  const s = (y * w + x) * 4
  const [r, g, b, a] = [data[s], data[s + 1], data[s + 2], data[s + 3]]
  const like = (i: number) => {
    const o = i * 4
    if (a === 0) return data[o + 3] === 0
    return Math.max(Math.abs(data[o] - r), Math.abs(data[o + 1] - g), Math.abs(data[o + 2] - b), Math.abs(data[o + 3] - a)) <= tolerance
  }
  if (!touching) { for (let i = 0; i < w * h; i++) if (like(i)) out.data[i] = 255; return out }
  const stack = [y * w + x]
  while (stack.length) {
    const i = stack.pop()!
    if (out.data[i] || !like(i)) continue
    const row = Math.floor(i / w) * w
    let [l, m] = [i, i]
    while (l > row && !out.data[l - 1] && like(l - 1)) l--
    while (m < row + w - 1 && !out.data[m + 1] && like(m + 1)) m++
    for (let k = l; k <= m; k++) {
      out.data[k] = 255
      if (row > 0 && !out.data[k - w]) stack.push(k - w)
      if (row < (h - 1) * w && !out.data[k + w]) stack.push(k + w)
    }
  }
  return out
}

/** Three box passes: close to a gaussian and just as fast for any radius. */
export function soften(m: Pixels, radius: number): Pixels {
  const r = Math.round(radius / 1.8)
  if (r < 1) return m
  const { w, h } = m
  let from = Float32Array.from(m.data)
  let to = new Float32Array(from.length)
  const pass = (n: number, count: number, step: number, next: number) => {
    for (let line = 0; line < count; line++) {
      const o = line * next
      let sum = from[o] * (r + 1)
      for (let i = 0; i < r; i++) sum += from[o + Math.min(i, n - 1) * step]
      for (let i = 0; i < n; i++) {
        sum += from[o + Math.min(i + r, n - 1) * step] - (i ? from[o + Math.max(i - r - 1, 0) * step] : from[o])
        to[o + i * step] = sum / (2 * r + 1)
      }
    }
    ;[from, to] = [to, from]
  }
  for (let k = 0; k < 3; k++) { pass(w, h, 1, w); pass(h, w, w, 1) }
  return new Pixels(w, h, 1, Uint8ClampedArray.from(from))
}

/** Grows with a positive distance and shrinks with a negative one. */
export function grow(m: Pixels, by: number): Pixels {
  if (!by) return m
  const s = soften(m, Math.abs(by) * 1.4)
  const cut = by > 0 ? 24 : 231
  const out = new Pixels(m.w, m.h, 1)
  for (let i = 0; i < out.data.length; i++) out.data[i] = (s.data[i] - cut) * 8 + 128
  return out
}
