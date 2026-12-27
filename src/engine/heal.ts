/** Fills a hole with pieces of the rest of the image: PatchMatch (Barnes, 2009) from small to large. */

const HALF = 3
/** Between two pieces that fit alike, the nearer one wins. */
const FAR = 900

interface Level { w: number; h: number; rgb: Float32Array; hole: Uint8Array }

function half(l: Level): Level {
  const w = Math.max(1, l.w >> 1), h = Math.max(1, l.h >> 1)
  const rgb = new Float32Array(w * h * 3), hole = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let n = 0
    const o = y * w + x
    for (let k = 0; k < 4; k++) {
      const i = Math.min(l.h - 1, y * 2 + (k >> 1)) * l.w + Math.min(l.w - 1, x * 2 + (k & 1))
      if (l.hole[i]) { hole[o] = 1; continue }
      for (let c = 0; c < 3; c++) rgb[o * 3 + c] += l.rgb[i * 3 + c]
      n++
    }
    if (n) for (let c = 0; c < 3; c++) rgb[o * 3 + c] /= n
  }
  return { w, h, rgb, hole }
}

/** A first guess: the hole closes from its border inward. */
function close(l: Level) {
  const { w, h, rgb } = l
  const left = l.hole.slice()
  for (let more = true; more; ) {
    more = false
    const ready: [number, number, number, number][] = []
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (!left[i]) continue
      let [r, g, b, n] = [0, 0, 0, 0]
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const [u, v] = [x + dx, y + dy]
        if (u < 0 || v < 0 || u >= w || v >= h || left[v * w + u]) continue
        const j = (v * w + u) * 3
        r += rgb[j]; g += rgb[j + 1]; b += rgb[j + 2]; n++
      }
      if (n) ready.push([i, r / n, g / n, b / n])
    }
    for (const [i, r, g, b] of ready) { rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b; left[i] = 0; more = true }
  }
}

/** The same numbers every time, so that repeating an edit gives the same result. */
function dice(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

export function heal(data: Uint8ClampedArray, w: number, h: number, hole: Uint8Array): Uint8ClampedArray<ArrayBuffer> | null {
  const rgb = new Float32Array(w * h * 3)
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = data[i * 4 + c]
  const levels: Level[] = [{ w, h, rgb, hole: Uint8Array.from(hole) }]
  const wide = () => { const l = levels.at(-1)!; let m = 0; for (let y = 0; y < l.h; y++) { let run = 0; for (let x = 0; x < l.w; x++) { run = l.hole[y * l.w + x] ? run + 1 : 0; m = Math.max(m, run) } } return m }
  while (levels.length < 9 && Math.min(levels.at(-1)!.w, levels.at(-1)!.h) > 40 && wide() > 4) levels.push(half(levels.at(-1)!))
  const random = dice(7)
  let near: Int32Array | null = null
  let prior: Level | null = null

  for (let at = levels.length - 1; at >= 0; at--) {
    const l = levels[at]
    const { w: lw, h: lh } = l
    // Patches that can be copied: complete and without any hole.
    const sum = new Int32Array((lw + 1) * (lh + 1))
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) sum[(y + 1) * (lw + 1) + x + 1] = l.hole[y * lw + x] + sum[y * (lw + 1) + x + 1] + sum[(y + 1) * (lw + 1) + x] - sum[y * (lw + 1) + x]
    const holes = (x: number, y: number) => {
      const [x0, y0, x1, y1] = [Math.max(0, x - HALF), Math.max(0, y - HALF), Math.min(lw, x + HALF + 1), Math.min(lh, y + HALF + 1)]
      return sum[y1 * (lw + 1) + x1] - sum[y0 * (lw + 1) + x1] - sum[y1 * (lw + 1) + x0] + sum[y0 * (lw + 1) + x0]
    }
    const good = (x: number, y: number) => x >= HALF && y >= HALF && x < lw - HALF && y < lh - HALF && holes(x, y) === 0
    const sources: number[] = []
    const targets: number[] = []
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) { if (good(x, y)) sources.push(y * lw + x); if (holes(x, y)) targets.push(y * lw + x) }
    if (!sources.length) { if (at === 0) return null; continue }

    if (!prior) close(l)
    else for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const i = y * lw + x
      if (!l.hole[i]) continue
      const j = Math.min(prior.h - 1, y >> 1) * prior.w + Math.min(prior.w - 1, x >> 1)
      for (let c = 0; c < 3; c++) l.rgb[i * 3 + c] = prior.rgb[j * 3 + c]
    }

    // What is close to the real image is trusted more than the middle of the hole.
    const trust = new Float32Array(lw * lh).fill(1)
    let ring = targets.filter(t => l.hole[t] && [t % lw ? t - 1 : -1, t % lw < lw - 1 ? t + 1 : -1, t - lw, t + lw].some(j => j >= 0 && j < lw * lh && !l.hole[j]))
    const reached = Uint8Array.from(l.hole, v => 1 - v)
    for (const t of ring) reached[t] = 1
    for (let depth = 1; ring.length; depth++) {
      const inner: number[] = []
      for (const t of ring) {
        trust[t] = 1.3 ** -depth
        for (const j of [t % lw ? t - 1 : -1, t % lw < lw - 1 ? t + 1 : -1, t - lw, t + lw]) if (j >= 0 && j < lw * lh && !reached[j]) { reached[j] = 1; inner.push(j) }
      }
      ring = inner
    }
    const sure = new Float32Array(lw * lh)

    const field: Int32Array = new Int32Array(lw * lh).fill(-1)
    const error = new Float32Array(lw * lh).fill(Infinity)
    const measure = (t: number, s: number, limit: number) => {
      const tx = t % lw, ty = (t - tx) / lw
      let d = 0
      let n = 0
      for (let dy = -HALF; dy <= HALF; dy++) {
        const y = ty + dy
        if (y < 0 || y >= lh) continue
        for (let dx = -HALF; dx <= HALF; dx++) {
          const x = tx + dx
          if (x < 0 || x >= lw) continue
          const a = (y * lw + x) * 3, b = (s + dy * lw + dx) * 3
          const k = 0.05 + trust[y * lw + x]
          d += k * ((l.rgb[a] - l.rgb[b]) ** 2 + (l.rgb[a + 1] - l.rgb[b + 1]) ** 2 + (l.rgb[a + 2] - l.rgb[b + 2]) ** 2)
          n += k
        }
        if (d > limit * sure[t]) return Infinity
      }
      return d / n + FAR * (Math.hypot((s % lw) - tx, Math.floor(s / lw) - ty) / Math.max(lw, lh))
    }
    for (const t of targets) {
      const tx = t % lw, ty = (t - tx) / lw
      for (let y = Math.max(0, ty - HALF); y <= Math.min(lh - 1, ty + HALF); y++) for (let x = Math.max(0, tx - HALF); x <= Math.min(lw - 1, tx + HALF); x++) sure[t] += 0.05 + trust[y * lw + x]
    }
    const attempt = (t: number, s: number) => { const e = measure(t, s, error[t]); if (e < error[t]) { error[t] = e; field[t] = s } }
    for (const t of targets) {
      const tx = t % lw, ty = (t - tx) / lw
      if (near && prior) {
        const j = Math.min(prior.h - 1, ty >> 1) * prior.w + Math.min(prior.w - 1, tx >> 1)
        if (near[j] >= 0) { const sx = (near[j] % prior.w) * 2 + (tx & 1), sy = Math.floor(near[j] / prior.w) * 2 + (ty & 1); if (good(sx, sy)) attempt(t, sy * lw + sx) }
      }
      if (field[t] < 0) attempt(t, sources[Math.floor(random() * sources.length)])
    }

    const rounds = at === 0 && levels.length > 1 ? 3 : at < 2 ? 6 : 14
    for (let round = 0; round < rounds; round++) {
      for (const t of targets) error[t] = field[t] >= 0 ? measure(t, field[t], Infinity) : Infinity
      for (let pass = 0; pass < 3; pass++) {
        const step = pass & 1 ? -1 : 1
        for (let k = step > 0 ? 0 : targets.length - 1; k >= 0 && k < targets.length; k += step) {
          const t = targets[k]
          const tx = t % lw, ty = (t - tx) / lw
          for (const [ox, oy] of [[step, 0], [0, step]]) {
            const [nx, ny] = [tx - ox, ty - oy]
            if (nx < 0 || ny < 0 || nx >= lw || ny >= lh) continue
            const f = field[ny * lw + nx]
            if (f < 0) continue
            const sx = (f % lw) + ox, sy = Math.floor(f / lw) + oy
            if (good(sx, sy)) attempt(t, sy * lw + sx)
          }
          const f = field[t] >= 0 ? field[t] : sources[0]
          const fx = f % lw, fy = (f - fx) / lw
          for (let reach = Math.max(lw, lh); reach >= 1; reach /= 2) {
            const sx = Math.round(fx + (random() * 2 - 1) * reach), sy = Math.round(fy + (random() * 2 - 1) * reach)
            if (good(sx, sy)) attempt(t, sy * lw + sx)
          }
        }
      }
      // Every patch that covers a pixel votes for its color, and the ones that fit better weigh more.
      const total = new Float32Array(lw * lh * 4)
      const sample = targets.map(t => error[t]).filter(Number.isFinite).sort((a, b) => a - b)
      const typical = Math.max(1, sample[Math.floor(sample.length * 0.6)] ?? 1)
      for (const t of targets) {
        const s = field[t]
        if (s < 0) continue
        const tx = t % lw, ty = (t - tx) / lw
        const weight = trust[t] * Math.exp(-error[t] / (typical * 0.5)) + 1e-9
        const reach = at === 0 && round === rounds - 1 ? 0 : HALF
        for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
          const [x, y] = [tx + dx, ty + dy]
          if (x < 0 || y < 0 || x >= lw || y >= lh) continue
          const i = y * lw + x
          if (!l.hole[i]) continue
          const j = (s + dy * lw + dx) * 3
          total[i * 4] += l.rgb[j] * weight; total[i * 4 + 1] += l.rgb[j + 1] * weight; total[i * 4 + 2] += l.rgb[j + 2] * weight; total[i * 4 + 3] += weight
        }
      }
      for (let i = 0; i < lw * lh; i++) if (l.hole[i] && total[i * 4 + 3]) for (let c = 0; c < 3; c++) l.rgb[i * 3 + c] = total[i * 4 + c] / total[i * 4 + 3]
    }
    near = field
    prior = l
  }
  const out = new Uint8ClampedArray(data)
  const l = levels[0]
  for (let i = 0; i < w * h; i++) if (hole[i]) { for (let c = 0; c < 3; c++) out[i * 4 + c] = l.rgb[i * 3 + c]; out[i * 4 + 3] = 255 }
  return out
}
