import { toDoc, toLayer, type Drawn, type Shape, type TextLayer } from './doc'
import { Pixels } from './pixels'

export const fonts = ['Instrument Sans', 'Bricolage Grotesque', 'Anton', 'Playfair Display', 'Caveat', 'JetBrains Mono'] as const

const grab = (c: OffscreenCanvasRenderingContext2D, w: number, h: number) => new Pixels(w, h, 4, c.getImageData(0, 0, w, h).data as Uint8ClampedArray<ArrayBuffer>)

export function drawText(l: Pick<TextLayer, 'text' | 'font' | 'size' | 'bold' | 'italic' | 'align' | 'color' | 'spacing' | 'line'>): Pixels {
  const probe = new OffscreenCanvas(1, 1).getContext('2d')!
  const style = `${l.italic ? 'italic ' : ''}${l.bold ? 700 : 400} ${l.size}px "${l.font} Variable", "${l.font}", sans-serif`
  probe.font = style
  probe.letterSpacing = `${l.spacing}px`
  const rows = l.text.split('\n')
  const pad = Math.ceil(l.size * 0.18)
  const w = Math.min(8192, Math.ceil(Math.max(l.size * 0.2, ...rows.map(r => probe.measureText(r).width))) + pad * 2)
  const step = l.size * l.line
  const h = Math.min(8192, Math.ceil(step * (rows.length - 1) + l.size * 1.2) + pad * 2)
  const c = new OffscreenCanvas(w, h).getContext('2d')!
  c.font = style
  c.letterSpacing = `${l.spacing}px`
  c.fillStyle = l.color
  c.textAlign = l.align
  c.textBaseline = 'alphabetic'
  const x = l.align === 'left' ? pad : l.align === 'center' ? w / 2 : w - pad
  rows.forEach((r, i) => c.fillText(r, x, pad + l.size * 0.92 + i * step))
  return grab(c, w, h)
}

export function drawShape(l: Pick<Shape, 'shape' | 'w' | 'h' | 'radius' | 'fill' | 'stroke' | 'strokeWidth'>): Pixels {
  const pad = Math.ceil(l.strokeWidth / 2) + 1
  const w = Math.min(8192, Math.ceil(Math.max(1, l.w)) + pad * 2), h = Math.min(8192, Math.ceil(Math.max(1, l.h)) + pad * 2)
  const c = new OffscreenCanvas(w, h).getContext('2d')!
  c.beginPath()
  if (l.shape === 'ellipse') c.ellipse(w / 2, h / 2, l.w / 2, l.h / 2, 0, 0, Math.PI * 2)
  else if (l.shape === 'line') { c.moveTo(pad, h / 2); c.lineTo(w - pad, h / 2) }
  else c.roundRect(pad, pad, l.w, l.h, Math.min(l.radius, l.w / 2, l.h / 2))
  if (l.fill && l.shape !== 'line') { c.fillStyle = l.fill; c.fill() }
  if (l.strokeWidth) { c.strokeStyle = l.stroke; c.lineWidth = l.strokeWidth; c.lineCap = 'round'; c.stroke() }
  return grab(c, w, h)
}

/** Moves a mask from the document to the pixels of a layer, or back. */
export function maskTo(mask: Pixels, l: Drawn, where: 'layer' | 'doc', size?: { w: number; h: number }): Pixels {
  const m = where === 'layer' ? toDoc(l) : toLayer(l)
  const out = where === 'layer' ? new Pixels(l.px.w, l.px.h, 1) : new Pixels(size!.w, size!.h, 1)
  return warp(mask, m, out)
}

/** Fills `out` by looking each of its pixels up in `from` through `m`. */
export function warp(from: Pixels, m: number[], out: Pixels, outside = 0) {
  const { w, h, data } = from
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
    const u = m[0] * (x + 0.5) + m[2] * (y + 0.5) + m[4] - 0.5, v = m[1] * (x + 0.5) + m[3] * (y + 0.5) + m[5] - 0.5
    const i = y * out.w + x
    if (u <= -1 || v <= -1 || u >= w || v >= h) { out.data[i] = outside; continue }
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0
    const at = (a: number, b: number) => (a < 0 || b < 0 || a >= w || b >= h ? outside : data[b * w + a])
    out.data[i] = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
  }
  return out
}
