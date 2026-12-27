import { Pixels } from './pixels'

export const blends = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'] as const
export type Blend = (typeof blends)[number]

/** x and y are where the center of the layer sits in the document. */
export interface Transform { x: number; y: number; sx: number; sy: number; rot: number }

export type Point = [number, number]
export type Curves = { rgb: Point[]; r: Point[]; g: Point[]; b: Point[] }

export type Fx =
  | { type: 'light'; exposure: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number }
  | { type: 'color'; temperature: number; tint: number; vibrance: number; saturation: number; hue: number }
  | { type: 'curves'; curves: Curves }
  | { type: 'bw'; red: number; green: number; blue: number; tone: number }
  | { type: 'duotone'; dark: string; light: string }
  | { type: 'vignette'; amount: number; size: number; grain: number }
  | { type: 'blur'; radius: number }
  | { type: 'sharpen'; amount: number; radius: number }
  | { type: 'pixelate'; size: number }
  | { type: 'invert' }

interface Base { id: number; name: string; visible: boolean; opacity: number; blend: Blend; mask?: Pixels; maskOff?: boolean; clip?: boolean }
export interface Raster extends Base { kind: 'raster'; px: Pixels; t: Transform }
export interface TextLayer extends Base { kind: 'text'; text: string; font: string; size: number; bold: boolean; italic: boolean; align: 'left' | 'center' | 'right'; color: string; spacing: number; line: number; px: Pixels; t: Transform }
export interface Shape extends Base { kind: 'shape'; shape: 'rect' | 'ellipse' | 'line'; w: number; h: number; radius: number; fill: string; stroke: string; strokeWidth: number; px: Pixels; t: Transform }
export interface Adjust extends Base { kind: 'adjust'; fx: Fx }
export type Layer = Raster | TextLayer | Shape | Adjust
export type Drawn = Raster | TextLayer | Shape

/** Never changed in place: every edit makes a new one, and that is what undo goes back to. */
export interface Doc { name: string; w: number; h: number; layers: Layer[]; active: number }

let next = 1
export const newId = () => next++
export const seen = (id: number) => { next = Math.max(next, id + 1) }

export const base = (name: string): Base => ({ id: newId(), name, visible: true, opacity: 1, blend: 'normal' })
export const centered = (doc: { w: number; h: number }): Transform => ({ x: doc.w / 2, y: doc.h / 2, sx: 1, sy: 1, rot: 0 })
export const raster = (name: string, px: Pixels, t: Transform): Raster => ({ ...base(name), kind: 'raster', px, t })
export const adjust = (name: string, fx: Fx): Adjust => ({ ...base(name), kind: 'adjust', fx })
export const drawn = (l: Layer | undefined): l is Drawn => !!l && l.kind !== 'adjust'
export const activeOf = (d: Doc) => d.layers.find(l => l.id === d.active)

const line = (): Point[] => [[0, 0], [1, 1]]
export const defaults: { [K in Fx['type']]: Extract<Fx, { type: K }> } = {
  light: { type: 'light', exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 },
  color: { type: 'color', temperature: 0, tint: 0, vibrance: 0, saturation: 0, hue: 0 },
  curves: { type: 'curves', curves: { rgb: line(), r: line(), g: line(), b: line() } },
  bw: { type: 'bw', red: 30, green: 59, blue: 11, tone: 0 },
  duotone: { type: 'duotone', dark: '#1a1038', light: '#ffd9a0' },
  vignette: { type: 'vignette', amount: 40, size: 50, grain: 0 },
  blur: { type: 'blur', radius: 8 },
  sharpen: { type: 'sharpen', amount: 60, radius: 1.5 },
  pixelate: { type: 'pixelate', size: 16 },
  invert: { type: 'invert' }
}

/** Document to layer pixels, as [a, b, c, d, e, f]: x' = ax + cy + e. */
export function toLayer(l: Drawn): number[] {
  const { x, y, sx, sy, rot } = l.t
  const [cos, sin] = [Math.cos(rot), Math.sin(rot)]
  const [a, b, c, d] = [cos / sx, -sin / sy, sin / sx, cos / sy]
  return [a, b, c, d, l.px.w / 2 - a * x - c * y, l.px.h / 2 - b * x - d * y]
}

export function toDoc(l: Drawn): number[] {
  const { x, y, sx, sy, rot } = l.t
  const [a, b, c, d] = [Math.cos(rot) * sx, Math.sin(rot) * sx, -Math.sin(rot) * sy, Math.cos(rot) * sy]
  return [a, b, c, d, x - (a * l.px.w) / 2 - (c * l.px.h) / 2, y - (b * l.px.w) / 2 - (d * l.px.h) / 2]
}

export const apply = (m: number[], x: number, y: number): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
export const corners = (l: Drawn): Point[] => { const m = toDoc(l); return [apply(m, 0, 0), apply(m, l.px.w, 0), apply(m, l.px.w, l.px.h), apply(m, 0, l.px.h)] }

export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
export const hex = (r: number, g: number, b: number) => `#${((1 << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).slice(1)}`

/** Monotone cubic, so a curve never goes past its own points. */
export function curveTable(points: Point[]) {
  const p = [...points].sort((a, b) => a[0] - b[0])
  const n = p.length
  const slope = Array.from({ length: n - 1 }, (_, i) => (p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]))
  const m = p.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2))
  for (let i = 0; i < n - 1; i++) {
    if (!slope[i]) { m[i] = m[i + 1] = 0; continue }
    const [a, b] = [m[i] / slope[i], m[i + 1] / slope[i]]
    const s = a * a + b * b
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * slope[i]; m[i + 1] = t * b * slope[i] }
  }
  return Uint8Array.from({ length: 256 }, (_, v) => {
    const x = v / 255
    if (x <= p[0][0]) return Math.round(p[0][1] * 255)
    if (x >= p[n - 1][0]) return Math.round(p[n - 1][1] * 255)
    const i = p.findIndex((q, k) => k < n - 1 && x < p[k + 1][0])
    const h = p[i + 1][0] - p[i][0]
    const t = (x - p[i][0]) / h
    const y = (2 * t ** 3 - 3 * t ** 2 + 1) * p[i][1] + (t ** 3 - 2 * t ** 2 + t) * h * m[i] + (-2 * t ** 3 + 3 * t ** 2) * p[i + 1][1] + (t ** 3 - t ** 2) * h * m[i + 1]
    return Math.round(Math.min(1, Math.max(0, y)) * 255)
  })
}
