/** Separates an object from what is around it: color models, a minimum cut, and a border that follows the photo. */

/** Boykov and Kolmogorov's maximum flow, for a grid with eight neighbors. */
class Flow {
  private first: Int32Array
  private next: number[] = [0, 0]
  private to: number[] = [0, 0]
  private cap: number[] = [0, 0]
  readonly rest: Float32Array
  constructor(private n: number) { this.first = new Int32Array(n); this.rest = new Float32Array(n) }
  edge(a: number, b: number, w: number) {
    this.to.push(b, a); this.cap.push(w, w); this.next.push(this.first[a], this.first[b])
    this.first[a] = this.to.length - 2; this.first[b] = this.to.length - 1
  }
  run(): Uint8Array {
    const { n, first, rest } = this
    const next = Int32Array.from(this.next), to = Int32Array.from(this.to), cap = Float32Array.from(this.cap)
    const TERMINAL = -1, ORPHAN = -2
    const side = new Uint8Array(n), parent = new Int32Array(n), stamp = new Int32Array(n), dist = new Int32Array(n), queued = new Uint8Array(n)
    let queue: number[] = [], head = 0, time = 0
    const push = (i: number) => { if (!queued[i]) { queued[i] = 1; queue.push(i) } }
    for (let i = 0; i < n; i++) if (rest[i]) { side[i] = rest[i] < 0 ? 2 : 1; parent[i] = TERMINAL; dist[i] = 1; push(i) }
    for (;;) {
      let bridge = 0
      grow: while (head < queue.length) {
        const v = queue[head]
        if (parent[v]) {
          for (let e = first[v]; e; e = next[e]) {
            if (!(side[v] === 1 ? cap[e] : cap[e ^ 1])) continue
            const u = to[e]
            if (!parent[u]) { side[u] = side[v]; parent[u] = e ^ 1; stamp[u] = stamp[v]; dist[u] = dist[v] + 1; push(u) }
            else if (side[u] !== side[v]) { bridge = side[v] === 1 ? e : e ^ 1; break grow }
            else if (dist[u] > dist[v] + 1 && stamp[u] <= stamp[v]) { parent[u] = e ^ 1; stamp[u] = stamp[v]; dist[u] = dist[v] + 1 }
          }
        }
        queued[v] = 0
        head++
      }
      if (!bridge) break
      if (head > 1 << 16) { queue = queue.slice(head); head = 0 }
      let flow = cap[bridge]
      let v = to[bridge ^ 1]
      for (let e; (e = parent[v]) !== TERMINAL; v = to[e]) flow = Math.min(flow, cap[e ^ 1])
      flow = Math.min(flow, rest[v])
      v = to[bridge]
      for (let e; (e = parent[v]) !== TERMINAL; v = to[e]) flow = Math.min(flow, cap[e])
      flow = Math.min(flow, -rest[v])
      const orphans: number[] = []
      cap[bridge] -= flow; cap[bridge ^ 1] += flow
      v = to[bridge ^ 1]
      for (let e; (e = parent[v]) !== TERMINAL; ) { const u = to[e]; cap[e] += flow; if (!(cap[e ^ 1] -= flow)) { orphans.push(v); parent[v] = ORPHAN } v = u }
      if (!(rest[v] -= flow)) { orphans.push(v); parent[v] = ORPHAN }
      v = to[bridge]
      for (let e; (e = parent[v]) !== TERMINAL; ) { const u = to[e]; cap[e ^ 1] += flow; if (!(cap[e] -= flow)) { orphans.push(v); parent[v] = ORPHAN } v = u }
      if (!(rest[v] += flow)) { orphans.push(v); parent[v] = ORPHAN }
      time++
      while (orphans.length) {
        const o = orphans.pop()!
        const t = side[o]
        let [best, least] = [0, Infinity]
        for (let e = first[o]; e; e = next[e]) {
          if (!(t === 1 ? cap[e ^ 1] : cap[e])) continue
          let u = to[e]
          if (side[u] !== t || !parent[u]) continue
          let d = 0
          for (;;) {
            if (stamp[u] === time) { d += dist[u]; break }
            const up = parent[u]
            d++
            if (up < 0) { if (up === ORPHAN) d = Infinity; else { stamp[u] = time; dist[u] = 1 } break }
            u = to[up]
          }
          if (d === Infinity) continue
          if (d < least) { least = d; best = e }
          for (u = to[e]; stamp[u] !== time; u = to[parent[u]]) { stamp[u] = time; dist[u] = d-- }
        }
        if ((parent[o] = best)) { stamp[o] = time; dist[o] = least + 1; continue }
        stamp[o] = 0
        for (let e = first[o]; e; e = next[e]) {
          const u = to[e]
          const up = parent[u]
          if (side[u] !== t || !up) continue
          if (t === 1 ? cap[e ^ 1] : cap[e]) push(u)
          if (up > 0 && to[up] === o) { orphans.push(u); parent[u] = ORPHAN }
        }
      }
    }
    const out = new Uint8Array(n)
    for (let i = 0; i < n; i++) out[i] = parent[i] && side[i] === 1 ? 1 : 0
    return out
  }
}

interface Model { weight: number; mean: number[]; inverse: number[]; det: number }

function learn(rgb: Float32Array, who: Int32Array, k: number, count = 5, passes = 5): Model[] {
  if (who.length === 0) return []
  const centers = Array.from({ length: count }, (_, c) => { const i = who[Math.floor(((c + 0.5) / count) * who.length)] * 3; return [rgb[i], rgb[i + 1], rgb[i + 2]] })
  const label = new Uint8Array(who.length)
  for (let pass = 0; pass < passes; pass++) {
    const sum = centers.map(() => [0, 0, 0, 0])
    who.forEach((p, j) => {
      let [best, least] = [0, Infinity]
      centers.forEach((c, i) => { const d = (rgb[p * 3] - c[0]) ** 2 + (rgb[p * 3 + 1] - c[1]) ** 2 + (rgb[p * 3 + 2] - c[2]) ** 2; if (d < least) { least = d; best = i } })
      label[j] = best
      const s = sum[best]
      s[0] += rgb[p * 3]; s[1] += rgb[p * 3 + 1]; s[2] += rgb[p * 3 + 2]; s[3]++
    })
    sum.forEach((s, i) => { if (s[3]) centers[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]] })
  }
  return centers.flatMap((mean, c) => {
    const m = [0, 0, 0, 0, 0, 0]
    let n = 0
    who.forEach((p, j) => {
      if (label[j] !== c) return
      const [x, y, z] = [rgb[p * 3] - mean[0], rgb[p * 3 + 1] - mean[1], rgb[p * 3 + 2] - mean[2]]
      m[0] += x * x; m[1] += x * y; m[2] += x * z; m[3] += y * y; m[4] += y * z; m[5] += z * z
      n++
    })
    if (!n) return []
    const [a, b, d, e, f, g] = m.map((v, i) => v / n + (i === 0 || i === 3 || i === 5 ? 4 : 0))
    const [A, B, C] = [e * g - f * f, d * f - b * g, b * f - d * e]
    const det = a * A + b * B + d * C
    return [{ weight: n / k, mean, det, inverse: [A, B, C, a * g - d * d, b * d - a * f, a * e - b * b].map(v => v / det) }]
  })
}

function cost(models: Model[], r: number, g: number, b: number) {
  let sum = 0
  for (const { weight, mean, inverse: q, det } of models) {
    const [x, y, z] = [r - mean[0], g - mean[1], b - mean[2]]
    sum += (weight / Math.sqrt(det)) * Math.exp(-0.5 * (q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + q[3] * y * y + 2 * q[4] * y * z + q[5] * z * z))
  }
  return -Math.log(Math.max(sum, 1e-30))
}

/**
 * `hint`: 0 is surely outside, 1 is probably outside, 2 is probably inside and 3 is surely inside.
 * Colors go from 0 to 255 in `rgb`, three per pixel.
 */
export function grabCut(rgb: Float32Array, w: number, h: number, hint: Uint8Array, rounds = 4): Uint8Array {
  const n = w * h
  const around = [[1, 0, 1], [0, 1, 1], [1, 1, Math.SQRT1_2], [-1, 1, Math.SQRT1_2]]
  let beta = 0
  let pairs = 0
  const each = (f: (i: number, j: number, scale: number, d: number) => void) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (const [dx, dy, scale] of around) {
      if (x + dx < 0 || x + dx >= w || y + dy >= h) continue
      const i = y * w + x, j = i + dy * w + dx
      f(i, j, scale, (rgb[i * 3] - rgb[j * 3]) ** 2 + (rgb[i * 3 + 1] - rgb[j * 3 + 1]) ** 2 + (rgb[i * 3 + 2] - rgb[j * 3 + 2]) ** 2)
    }
  }
  each((_i, _j, _s, d) => { beta += d; pairs++ })
  beta = beta ? pairs / (2 * beta) : 0
  let inside: Uint8Array = Uint8Array.from(hint, v => (v >= 2 ? 1 : 0))
  for (let round = 0; round < rounds; round++) {
    const pick = (v: number) => Int32Array.from({ length: n }, (_, i) => i).filter(i => inside[i] === v)
    const [front, back] = [pick(1), pick(0)]
    if (!front.length || !back.length) break
    const [fg, bg] = [learn(rgb, front, front.length), learn(rgb, back, back.length)]
    const flow = new Flow(n)
    for (let i = 0; i < n; i++) flow.rest[i] = hint[i] === 0 ? -1e6 : hint[i] === 3 ? 1e6 : cost(bg, rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) - cost(fg, rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
    each((i, j, scale, d) => flow.edge(i, j, 50 * scale * Math.exp(-beta * d)))
    const now = flow.run()
    let moved = 0
    for (let i = 0; i < n; i++) if (now[i] !== inside[i]) moved++
    inside = now
    if (moved < n * 0.0005) break
  }
  return inside
}

/** Keeps the pieces that matter: the largest and any other at least a tenth of it. Small holes are closed. */
export function tidy(m: Uint8Array, w: number, h: number) {
  const label = new Int32Array(w * h)
  const sizes = [0]
  const edge = [false]
  for (let s = 0; s < w * h; s++) {
    if (label[s]) continue
    const id = sizes.length
    sizes.push(0)
    edge.push(false)
    const stack = [s]
    label[s] = id
    while (stack.length) {
      const i = stack.pop()!
      sizes[id]++
      const x = i % w, y = (i - x) / w
      if (!x || !y || x === w - 1 || y === h - 1) edge[id] = true
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && !label[j] && m[j] === m[s]) { label[j] = id; stack.push(j) }
    }
  }
  let largest = 0
  for (let i = 0; i < w * h; i++) if (m[i]) largest = Math.max(largest, sizes[label[i]])
  return Uint8Array.from(m, (v, i) => (v ? (sizes[label[i]] >= largest * 0.1 ? 1 : 0) : !edge[label[i]] && sizes[label[i]] < largest * 0.01 ? 1 : 0))
}

/** Enlarges a small mask so that its border follows the photo (He's guided filter, with the light of the photo as guide). */
export function follow(small: Float32Array, sw: number, sh: number, guide: Uint8ClampedArray, w: number, h: number, sharp = true): Uint8ClampedArray<ArrayBuffer> {
  const n = w * h
  const I = new Float32Array(n), p = new Float32Array(n)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    I[i] = (guide[i * 4] * 0.299 + guide[i * 4 + 1] * 0.587 + guide[i * 4 + 2] * 0.114) / 255
    const u = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5)), v = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5))
    const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), fx = u - x0, fy = v - y0
    p[i] = (small[y0 * sw + x0] * (1 - fx) + small[y0 * sw + x1] * fx) * (1 - fy) + (small[y1 * sw + x0] * (1 - fx) + small[y1 * sw + x1] * fx) * fy
  }
  const r = Math.max(2, Math.round((w / sw) * 2.2))
  const mean = (a: Float32Array) => {
    const t = new Float32Array(n), o = new Float32Array(n)
    for (let y = 0; y < h; y++) {
      let s = 0
      for (let x = -r; x < w; x++) { if (x + r < w) s += a[y * w + x + r]; if (x - r - 1 >= 0) s -= a[y * w + x - r - 1]; if (x >= 0) t[y * w + x] = s / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1) }
    }
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let y = -r; y < h; y++) { if (y + r < h) s += t[(y + r) * w + x]; if (y - r - 1 >= 0) s -= t[(y - r - 1) * w + x]; if (y >= 0) o[y * w + x] = s / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1) }
    }
    return o
  }
  const mI = mean(I), mp = mean(p), cI = mean(I.map(v => v * v)), cIp = mean(I.map((v, i) => v * p[i]))
  const a = new Float32Array(n), b = new Float32Array(n)
  for (let i = 0; i < n; i++) { a[i] = (cIp[i] - mI[i] * mp[i]) / (cI[i] - mI[i] * mI[i] + 4e-4); b[i] = mp[i] - a[i] * mI[i] }
  const ma = mean(a), mb = mean(b)
  const out = new Uint8ClampedArray(n)
  for (let i = 0; i < n; i++) { const v = ma[i] * I[i] + mb[i]; out[i] = (sharp ? (v - 0.5) * 2.2 + 0.5 : v) * 255 }
  return out
}

/** Average of the pixels that fall in each cell, three colors from 0 to 255. */
export function shrink(data: Uint8ClampedArray, w: number, h: number, sw: number, sh: number) {
  const out = new Float32Array(sw * sh * 3)
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const [x0, x1, y0, y1] = [Math.floor((x * w) / sw), Math.max(Math.floor((x * w) / sw) + 1, Math.floor(((x + 1) * w) / sw)), Math.floor((y * h) / sh), Math.max(Math.floor((y * h) / sh) + 1, Math.floor(((y + 1) * h) / sh))]
    let [r, g, b, k] = [0, 0, 0, 0]
    for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) { const i = (v * w + u) * 4; const a = data[i + 3] / 255; r += data[i] * a + 255 * (1 - a); g += data[i + 1] * a + 255 * (1 - a); b += data[i + 2] * a + 255 * (1 - a); k++ }
    const o = (y * sw + x) * 3
    out[o] = r / k; out[o + 1] = g / k; out[o + 2] = b / k
  }
  return out
}

export const fit = (w: number, h: number, side: number) => { const k = Math.min(1, side / Math.max(w, h)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))] }

/** Finds the object inside a box drawn by the person. */
export function cutBox(data: Uint8ClampedArray, w: number, h: number, box: { x: number; y: number; w: number; h: number }) {
  const [sw, sh] = fit(w, h, 300)
  const rgb = shrink(data, w, h, sw, sh)
  const hint = new Uint8Array(sw * sh)
  const [x0, y0, x1, y1] = [(box.x * sw) / w, (box.y * sh) / h, ((box.x + box.w) * sw) / w, ((box.y + box.h) * sh) / h]
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (x >= x0 && x < x1 && y >= y0 && y < y1) hint[y * sw + x] = 2
  const m = tidy(grabCut(rgb, sw, sh, hint), sw, sh)
  return follow(Float32Array.from(m), sw, sh, data, w, h)
}
