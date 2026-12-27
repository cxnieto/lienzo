import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import { base, blends, drawn, raster, seen, type Blend, type Doc, type Drawn, type Layer } from './doc'
import { drawShape, drawText } from './draw'
import { Pixels } from './pixels'
import type { Renderer } from './render'

export type Format = 'png' | 'jpeg' | 'webp'

const image = (p: Pixels) => new ImageData(p.channels === 4 ? p.data : wide(p), p.w, p.h)
function wide(m: Pixels) {
  const out = new Uint8ClampedArray(m.w * m.h * 4)
  for (let i = 0; i < m.data.length; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = m.data[i]; out[i * 4 + 3] = 255 }
  return out
}
function thin(p: Pixels) {
  const out = new Pixels(p.w, p.h, 1)
  for (let i = 0; i < out.data.length; i++) out.data[i] = p.data[i * 4]
  return out
}

export function toCanvas(p: Pixels) {
  const c = new OffscreenCanvas(p.w, p.h)
  c.getContext('2d')!.putImageData(image(p), 0, 0)
  return c
}

export async function readImage(file: Blob, limit: number): Promise<{ px: Pixels; from: [number, number] }> {
  const bitmap = await createImageBitmap(file)
  const k = Math.min(1, limit / Math.max(bitmap.width, bitmap.height))
  const [w, h] = [Math.round(bitmap.width * k), Math.round(bitmap.height * k)]
  const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
  c.imageSmoothingQuality = 'high'
  c.drawImage(bitmap, 0, 0, w, h)
  const from: [number, number] = [bitmap.width, bitmap.height]
  bitmap.close()
  return { px: new Pixels(w, h, 4, c.getImageData(0, 0, w, h).data as Uint8ClampedArray<ArrayBuffer>), from }
}

/** JPEG has no transparency, so it goes over white. */
export async function writeImage(p: Pixels, format: Format, quality: number, width = p.w): Promise<Blob> {
  const h = Math.max(1, Math.round((p.h * width) / p.w))
  let from: OffscreenCanvas = toCanvas(p)
  while (from.width / 2 > width) {
    const half = new OffscreenCanvas(Math.ceil(from.width / 2), Math.ceil(from.height / 2))
    half.getContext('2d')!.drawImage(from, 0, 0, half.width, half.height)
    from = half
  }
  const out = new OffscreenCanvas(width, h)
  const c = out.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  if (format === 'jpeg') { c.fillStyle = '#fff'; c.fillRect(0, 0, width, h) }
  c.drawImage(from, 0, 0, width, h)
  return out.convertToBlob({ type: `image/${format}`, quality })
}

const kept = new WeakMap<Pixels, { version: number; blob: Blob }>()
async function png(p: Pixels) {
  const old = kept.get(p)
  if (old?.version === p.version) return old.blob
  const { version } = p
  const blob = await toCanvas(p).convertToBlob({ type: 'image/png' })
  kept.set(p, { version, blob })
  return blob
}

export interface Saved { text: string; images: Record<string, Blob> }

/** What a project holds: a description of the layers and one image for each. */
export async function pack(doc: Doc): Promise<Saved> {
  const images: Record<string, Blob> = {}
  const layers = await Promise.all(doc.layers.map(async l => {
    const { mask, ...rest } = l
    if (mask) images[`${l.id}.mask`] = await png(mask)
    if (l.kind === 'raster') images[`${l.id}`] = await png(l.px)
    return { ...rest, px: undefined, hasMask: !!mask }
  }))
  return { text: JSON.stringify({ format: 1, ...doc, layers }), images }
}

export async function unpack({ text, images }: Saved): Promise<Doc> {
  const doc = JSON.parse(text)
  if (doc.format !== 1) throw new Error('format')
  const load = async (key: string) => (await readImage(images[key], 8192)).px
  const layers: Layer[] = await Promise.all(doc.layers.map(async ({ hasMask, ...l }: any) => {
    seen(l.id)
    if (l.kind === 'raster') l.px = await load(`${l.id}`)
    if (l.kind === 'text') { await document.fonts.load(`${l.bold ? 700 : 400} 20px "${l.font}${l.font === "Anton" ? "" : " Variable"}"`); l.px = drawText(l) }
    if (l.kind === 'shape') l.px = drawShape(l)
    if (hasMask) l.mask = thin(await load(`${l.id}.mask`))
    return l
  }))
  return { name: doc.name, w: doc.w, h: doc.h, active: doc.active, layers }
}

export async function writeProject(doc: Doc): Promise<Blob> {
  const { text, images } = await pack(doc)
  const files: Record<string, Uint8Array> = { 'project.json': strToU8(text) }
  for (const [k, b] of Object.entries(images)) files[`${k}.png`] = new Uint8Array(await b.arrayBuffer())
  return new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}

export async function readProject(file: Blob): Promise<Doc> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const images: Record<string, Blob> = {}
  for (const [k, v] of Object.entries(files)) if (k.endsWith('.png')) images[k.slice(0, -4)] = new Blob([v as Uint8Array<ArrayBuffer>], { type: 'image/png' })
  return unpack({ text: strFromU8(files['project.json']), images })
}

/** One layer alone, already turned and scaled, at the size of the document. */
export function bake(r: Renderer, doc: Doc, l: Drawn, withMask = false): Pixels {
  r.compose({ ...doc, layers: [{ ...l, visible: true, opacity: 1, blend: 'normal', clip: false, maskOff: !withMask }] })
  return r.read()
}

export async function readPsd(file: Blob): Promise<{ doc: Doc; missing: number }> {
  const { readPsd } = await import('ag-psd')
  const psd = readPsd(await file.arrayBuffer(), { useImageData: true, skipThumbnail: true })
  const { width: w, height: h } = psd
  const layers: Layer[] = []
  let missing = 0
  const place = (img: { width: number; height: number; data: ArrayLike<number> }) => new Pixels(img.width, img.height, 4, new Uint8ClampedArray(img.data as Uint8ClampedArray))
  type Child = NonNullable<typeof psd.children>[number]
  const walk = (list: Child[], hidden: boolean, opacity: number) => {
    for (const c of list) {
      if (c.children) { walk(c.children, hidden || !!c.hidden, opacity * (c.opacity ?? 1)); continue }
      if (!c.imageData?.width) { if (c.adjustment) missing++; continue }
      const px = place(c.imageData)
      const name = (c.blendMode ?? 'normal').replace(' ', '-') as Blend
      const l = { ...raster(c.name ?? 'Layer', px, { x: (c.left ?? 0) + px.w / 2, y: (c.top ?? 0) + px.h / 2, sx: 1, sy: 1, rot: 0 }), visible: !hidden && !c.hidden, opacity: opacity * (c.opacity ?? 1), blend: blends.includes(name) ? name : 'normal', clip: c.clipping }
      const m = c.mask
      if (m?.imageData?.width) {
        const small = thin(place(m.imageData))
        l.mask = small.placed(px.w, px.h, (m.left ?? 0) - (c.left ?? 0), (m.top ?? 0) - (c.top ?? 0), m.defaultColor ?? 0)
        l.maskOff = m.disabled
      }
      layers.push(l)
    }
  }
  walk(psd.children ?? [], false, 1)
  if (!layers.length && psd.imageData) layers.push(raster('Background', place(psd.imageData), { x: w / 2, y: h / 2, sx: 1, sy: 1, rot: 0 }))
  return { doc: { name: '', w, h, layers, active: layers.at(-1)?.id ?? 0 }, missing }
}

/** Photoshop cannot read these adjustments, so when there are any the finished image goes on top and the layers stay in a hidden group. */
export async function writePsd(r: Renderer, doc: Doc): Promise<Blob> {
  const { writePsd } = await import('ag-psd')
  r.compose(doc)
  const flat = r.read()
  const children = doc.layers.filter(drawn).map(l => {
    const px = bake(r, doc, l)
    const box = px.bounds() ?? { x: 0, y: 0, w: 1, h: 1 }
    let mask
    if (l.mask) {
      const m = l.kind === 'raster' ? maskInDoc(r, doc, l) : l.mask
      mask = { left: 0, top: 0, right: doc.w, bottom: doc.h, defaultColor: 0, disabled: !!l.maskOff, imageData: { width: doc.w, height: doc.h, data: wide(m) } }
    }
    return { name: l.name, left: box.x, top: box.y, hidden: !l.visible, opacity: l.opacity, blendMode: l.blend.replace('-', ' ') as 'normal', clipping: !!l.clip, mask, imageData: { width: box.w, height: box.h, data: px.read(box) } }
  })
  const live = doc.layers.some(l => l.kind === 'adjust')
  const result = { name: 'Result', left: 0, top: 0, imageData: { width: doc.w, height: doc.h, data: flat.data } }
  const buffer = writePsd({ width: doc.w, height: doc.h, imageData: result.imageData, children: live ? [{ name: 'Layers', hidden: true, children }, result] : children })
  return new Blob([buffer], { type: 'image/vnd.adobe.photoshop' })
}

function maskInDoc(r: Renderer, doc: Doc, l: Drawn) {
  const white = new Pixels(l.px.w, l.px.h)
  for (let i = 0; i < l.mask!.data.length; i++) { white.data[i * 4] = white.data[i * 4 + 1] = white.data[i * 4 + 2] = l.mask!.data[i]; white.data[i * 4 + 3] = 255 }
  const p = bake(r, doc, { ...base(''), kind: 'raster', px: white, t: l.t })
  const out = new Pixels(doc.w, doc.h, 1)
  for (let i = 0; i < out.data.length; i++) out.data[i] = (p.data[i * 4] * p.data[i * 4 + 3]) / 255
  return out
}
