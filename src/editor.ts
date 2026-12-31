import { Stroke, type Ink, type Patch, type Tip } from './engine/brush'
import { looks, type Action, type Where } from './engine/commands'
import { activeOf, adjust, apply, base, centered, defaults, drawn, newId, raster, rgb, toDoc, toLayer, type Adjust, type Doc, type Drawn, type Fx, type Layer, type Raster, type Shape, type TextLayer, type Transform } from './engine/doc'
import { drawShape, drawText, maskTo, warp } from './engine/draw'
import { bake, pack, readImage, readProject, readPsd, toCanvas, unpack, type Saved } from './engine/files'
import { clip, Pixels, type Rect } from './engine/pixels'
import type { Renderer, View } from './engine/render'
import { box as boxMask, grow, invert, join, soften, type Join } from './engine/select'
import { work } from './engine/work'
import { t } from './text'

export type Tool = 'move' | 'crop' | 'rect' | 'oval' | 'lasso' | 'wand' | 'smart' | 'brush' | 'eraser' | 'heal' | 'clone' | 'fill' | 'gradient' | 'text' | 'shape' | 'pick' | 'hand'
interface Step { label: string; before: Doc; after: Doc; pickedBefore: Pixels | null; pickedAfter: Pixels | null; patches: Patch[]; bytes: number }
export interface Crop extends Rect { angle: number; ratio: number }

const LIMIT = 700_000_000
const PATHS: Record<Fx['type'], string> = { light: 'light', color: 'color', curves: 'curves', bw: 'bw', duotone: 'duotone', vignette: 'vignette', blur: 'blur', sharpen: 'sharpen', pixelate: 'pixelate', invert: 'invert' }

export class Editor {
  doc: Doc | null = null
  picked: Pixels | null = null
  tool: Tool = 'move'
  onMask = false
  color = '#64ffda'
  second = '#0a0f1e'
  tip: Tip = { size: 40, hard: 0.7, opacity: 1 }
  tolerance = 32
  touching = true
  how: Join = 'new'
  shape: Shape['shape'] = 'rect'
  crop: Crop | null = null
  view: View = { zoom: 1, x: 0, y: 0, w: 1, h: 1, ratio: 1 }
  steps: Step[] = []
  at = 0
  busy = ''
  note: { text: string; bad?: boolean; id: number } | null = null
  comparing = false
  renderer!: Renderer
  cloneFrom: [number, number] | null = null
  shade: Pixels | null = null
  original: Doc | null = null
  version = 0
  /** Which of the works kept on this device is open. */
  key = ''
  /** Goes up with every change worth keeping; `stored` is how far the copy on this device goes. */
  changes = 0
  stored = 0
  /** Called while the work that is about to close is still here. */
  onLeave: () => void = () => {}
  /** The view follows the window until the person moves it. */
  follows = true
  private kept: Doc | null = null
  private keptPicked: Pixels | null = null
  private listeners = new Set<() => void>()
  private flatCache: { doc: Doc; version: number; px: Pixels } | null = null
  private painted = 0
  private subjectCache: { doc: Doc; painted: number; mask: Pixels } | null = null
  onPaint: () => void = () => {}

  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f) } }
  snapshot = () => this.version
  tell = () => { this.version++; for (const f of this.listeners) f(); this.onPaint() }

  get active() { return this.doc ? activeOf(this.doc) : undefined }
  say(text: string, bad = false) { this.note = { text, bad, id: Date.now() }; this.tell() }

  async during<T>(label: string, job: () => Promise<T>): Promise<T | undefined> {
    if (this.busy) return
    this.busy = label
    this.tell()
    try { return await job() } catch (e) { console.error(e); this.say(t.failed((e as Error).message), true) } finally { this.busy = ''; this.tell() }
  }

  // Opening

  start(doc: Doc, key: string = crypto.randomUUID()) {
    this.onLeave()
    this.key = key
    this.changes = this.stored = 0
    this.doc = this.kept = this.original = doc
    this.picked = this.keptPicked = null
    this.steps = []
    this.at = 0
    this.crop = null
    this.onMask = false
    this.shade = null
    this.tool = 'move'
    this.painted++
    this.tell()
    this.fitView()
  }

  leave() {
    if (this.busy) return
    this.onLeave()
    this.doc = this.kept = null
    this.tell()
  }

  rename(name: string) {
    if (!this.doc || !this.kept) return
    this.doc = { ...this.doc, name }
    this.kept = { ...this.kept, name }
    this.changes++
    this.tell()
  }

  blank(w: number, h: number, color: string | null) {
    const px = new Pixels(w, h)
    if (color) new Uint32Array(px.data.buffer).fill((255 << 24) | (rgb(color)[2] << 16) | (rgb(color)[1] << 8) | rgb(color)[0])
    const l = raster(t.background, px, centered({ w, h }))
    this.start({ name: t.untitled, w, h, layers: [l], active: l.id })
  }

  async open(files: Blob[], asLayer = false) {
    for (const f of files) {
      const name = (f as File).name ?? t.pasted
      await this.during(t.opening, async () => {
        const plain = name.replace(/\.[^.]+$/, '')
        if (/\.lienzo$/i.test(name)) return this.start({ ...(await readProject(f)), name: plain })
        if (/\.psd$/i.test(name)) {
          const { doc, missing } = await readPsd(f)
          this.start({ ...doc, name: plain })
          if (missing) this.say(t.psdMissing(missing))
          return
        }
        const { px, from } = await readImage(f, this.renderer.limit).catch(() => { throw new Error(t.cannotRead(name)) })
        if (from[0] > px.w) this.say(t.shrunk(px.w, px.h))
        if (this.doc && asLayer) {
          const k = Math.min(1, this.doc.w / px.w, this.doc.h / px.h)
          this.add(raster(plain, px, { ...centered(this.doc), sx: k, sy: k }))
          this.tool = 'move'
        } else {
          const l = raster(plain, px, centered(px))
          this.start({ name: plain, w: px.w, h: px.h, layers: [l], active: l.id })
        }
      })
    }
  }

  // History

  /** Shows a change without keeping it yet: a slider that is still moving. */
  preview(doc: Doc) { this.doc = doc; this.tell() }

  commit(label: string, patches: Patch[] = []) {
    const [before, after] = [this.kept, this.doc]
    if (!before || !after || (before === after && this.picked === this.keptPicked && !patches.length)) return
    const old = new Set(before.layers.flatMap(l => (drawn(l) ? [l.px, l.mask] : [l.mask])))
    let bytes = patches.reduce((s, p) => s + p.before.length * 2, 0) + (this.picked !== this.keptPicked ? (this.picked?.data.length ?? 0) : 0)
    for (const l of after.layers) for (const p of drawn(l) ? [l.px, l.mask] : [l.mask]) if (p && !old.has(p)) bytes += p.data.length
    this.steps = [...this.steps.slice(0, this.at), { label, before, after, pickedBefore: this.keptPicked, pickedAfter: this.picked, patches, bytes }]
    let sum = this.steps.reduce((s, x) => s + x.bytes, 0)
    while (this.steps.length > 1 && (sum > LIMIT || this.steps.length > 200)) sum -= this.steps.shift()!.bytes
    this.at = this.steps.length
    this.kept = after
    this.keptPicked = this.picked
    if (before.layers !== after.layers || patches.length) this.painted++
    this.changes++
    this.tell()
  }

  change(label: string, doc: Doc) { this.doc = doc; this.commit(label) }

  undo = () => this.go(this.at - 1)
  redo = () => this.go(this.at + 1)

  go(to: number) {
    // Work in progress ends on top of the document it started from.
    if (to < 0 || to > this.steps.length || !this.doc || this.busy) return
    const { name } = this.doc
    while (this.at > to) { const s = this.steps[--this.at]; for (const p of [...s.patches].reverse()) p.px.write(p.rect, p.before); this.doc = s.before; this.picked = s.pickedBefore }
    while (this.at < to) { const s = this.steps[this.at++]; for (const p of s.patches) p.px.write(p.rect, p.after); this.doc = s.after; this.picked = s.pickedAfter }
    this.kept = this.doc = { ...this.doc, name }
    this.keptPicked = this.picked
    this.painted++
    this.changes++
    this.onMask = this.onMask && !!this.active?.mask
    this.shade = this.onMask ? this.shadeNow() : null
    this.tell()
  }

  // Layers

  add(l: Layer, label = t.addLayer(l.name), above = this.doc!.active) {
    const layers = [...this.doc!.layers]
    layers.splice(layers.findIndex(x => x.id === above) + 1 || layers.length, 0, l)
    this.onMask = false
    this.shade = null
    this.change(label, { ...this.doc!, layers, active: l.id })
  }

  choose(id: number) {
    if (!this.doc || this.doc.active === id) return
    this.doc = { ...this.doc, active: id }
    if (this.kept) this.kept = { ...this.kept, active: id }
    this.onMask = false
    this.shade = null
    this.tell()
  }

  with(id: number, patch: Partial<Drawn> | Partial<Adjust>): Doc {
    return { ...this.doc!, layers: this.doc!.layers.map(l => {
      if (l.id !== id) return l
      const n = { ...l, ...patch } as Layer
      if (n.kind === 'text' && ['text', 'font', 'size', 'bold', 'italic', 'align', 'color', 'spacing', 'line'].some(k => k in patch)) n.px = drawText(n)
      if (n.kind === 'shape' && ['shape', 'w', 'h', 'radius', 'fill', 'stroke', 'strokeWidth'].some(k => k in patch)) n.px = drawShape(n)
      return n
    }) }
  }

  edit(id: number, patch: Partial<Drawn> | Partial<Adjust>, label?: string) {
    this.doc = this.with(id, patch)
    if (label) this.commit(label)
    else this.tell()
  }

  remove(id = this.doc!.active) {
    const { layers } = this.doc!
    if (layers.length < 2) return this.say(t.lastLayer, true)
    const i = layers.findIndex(l => l.id === id)
    const rest = layers.filter(l => l.id !== id)
    this.onMask = false
    this.shade = null
    this.change(t.deleteLayer, { ...this.doc!, layers: rest, active: rest[Math.max(0, i - 1)].id })
  }

  duplicate() {
    const l = this.active
    if (!l) return
    const copy = { ...l, id: newId(), name: t.copyOf(l.name), mask: l.mask?.copy() } as Layer
    if (copy.kind === 'raster') copy.px = copy.px.copy()
    this.add(copy, t.duplicate)
  }

  reorder(id: number, to: number) {
    const layers = this.doc!.layers.filter(l => l.id !== id)
    layers.splice(to, 0, this.doc!.layers.find(l => l.id === id)!)
    if (layers.some((l, i) => l !== this.doc!.layers[i])) this.change(t.moveLayer, { ...this.doc!, layers })
  }

  mergeDown() {
    const { layers } = this.doc!
    const i = layers.findIndex(l => l.id === this.doc!.active)
    if (i < 1) return
    this.renderer.compose({ ...this.doc!, layers: [{ ...layers[i - 1], clip: false, visible: true }, { ...layers[i], visible: true }] })
    const l = { ...raster(layers[i - 1].name, this.renderer.read(), centered(this.doc!)), clip: layers[i - 1].clip }
    this.change(t.mergeDown, { ...this.doc!, layers: [...layers.slice(0, i - 1), l, ...layers.slice(i + 1)], active: l.id })
  }

  flatten() {
    const l = raster(t.background, this.flat().copy(), centered(this.doc!))
    this.change(t.flatten, { ...this.doc!, layers: [l], active: l.id })
  }

  flat() {
    if (this.flatCache?.doc !== this.doc || this.flatCache.version !== this.painted) {
      this.renderer.compose(this.doc!)
      this.flatCache = { doc: this.doc!, version: this.painted, px: this.renderer.read() }
    }
    return this.flatCache.px
  }

  // Masks

  /** Raster masks travel with their layer; the rest belong to the document. */
  private fitMask(l: Layer, m: Pixels) { return l.kind === 'raster' ? maskTo(m, l, 'layer') : m.copy() }

  mask(kind: 'selection' | 'white' = this.picked ? 'selection' : 'white') {
    const l = this.active
    if (!l) return
    const m = kind === 'selection' && this.picked ? this.fitMask(l, this.picked) : l.kind === 'raster' ? Pixels.mask(l.px.w, l.px.h, 255) : Pixels.mask(this.doc!.w, this.doc!.h, 255)
    if (kind === 'selection') this.picked = null
    this.doc = this.with(l.id, { mask: m, maskOff: false })
    this.commit(t.addMask)
    this.editMask(true)
  }

  editMask(on: boolean) {
    this.onMask = on && !!this.active?.mask
    this.shade = this.onMask ? this.shadeNow() : null
    if (this.onMask && !['brush', 'eraser'].includes(this.tool)) this.tool = 'brush'
    this.tell()
  }

  shadeNow() {
    const l = this.active
    return !l?.mask ? null : l.kind === 'raster' ? maskTo(l.mask, l, 'doc', this.doc!) : l.mask
  }

  dropMask() { const l = this.active; if (l?.mask) { this.onMask = false; this.shade = null; this.edit(l.id, { mask: undefined, maskOff: undefined }, t.removeMask) } }
  invertMask() {
    const l = this.active
    if (!l?.mask) return
    const m = l.mask.copy()
    for (let i = 0; i < m.data.length; i++) m.data[i] = 255 - m.data[i]
    this.edit(l.id, { mask: m }, t.invertMask)
    if (this.onMask) { this.shade = this.shadeNow(); this.tell() }
  }

  // Selections

  pick(m: Pixels | null, how: Join = this.how, label = t.select) {
    this.picked = m ? join(this.picked, m, how) : null
    this.commit(label)
  }
  all() { this.pick(Pixels.mask(this.doc!.w, this.doc!.h, 255), 'new', t.selectAll) }
  none() { if (this.picked) this.pick(null, 'new', t.deselect) }
  invertPick() { this.picked = invert(this.picked, this.doc!.w, this.doc!.h); this.commit(t.invertSelection) }
  feather(r: number) { if (this.picked) { this.picked = soften(this.picked, r); this.commit(t.feather) } }
  growPick(r: number) { if (this.picked) { const g = grow(this.picked, r); this.picked = g.bounds() ? g : null; this.commit(t.grow) } }

  /** Looking for objects does not need every pixel of a large photo: it is done smaller and the mask is enlarged. */
  private async small(make: (data: Uint8ClampedArray<ArrayBuffer>, w: number, h: number, k: number) => Parameters<typeof work>[0]) {
    const f = this.flat()
    const k = Math.min(1, Math.sqrt(2_400_000 / (f.w * f.h)))
    if (k === 1) return new Pixels(f.w, f.h, 1, (await work(make(f.data.slice(), f.w, f.h, 1)))!)
    const [w, h] = [Math.round(f.w * k), Math.round(f.h * k)]
    const c = new OffscreenCanvas(w, h).getContext('2d')!
    c.imageSmoothingQuality = 'high'
    c.drawImage(toCanvas(f), 0, 0, w, h)
    const small = new Pixels(w, h, 1, (await work(make(c.getImageData(0, 0, w, h).data as Uint8ClampedArray<ArrayBuffer>, w, h, k)))!)
    return warp(small, [w / f.w, 0, 0, h / f.h, 0, 0], new Pixels(f.w, f.h, 1))
  }

  async subject(): Promise<Pixels> {
    if (this.subjectCache?.doc.layers === this.doc!.layers && this.subjectCache.painted === this.painted) return this.subjectCache.mask
    const doc = this.doc!
    const painted = this.painted
    const mask = await this.small((data, w, h) => ({ kind: 'subject', data, w, h, model: new URL('subject.onnx', document.baseURI).href }))
    this.subjectCache = { doc, painted, mask }
    return mask
  }

  pickSubject(back = false) {
    return this.during(t.lookingSubject, async () => {
      const m = await this.subject()
      if (!m.bounds()) return this.say(t.noSubject, true)
      this.pick(back ? invert(m, m.w, m.h) : m.copy(), 'new', t.selectSubject)
    })
  }

  pickInside(r: Rect) {
    return this.during(t.cutting, async () => {
      this.pick(await this.small((data, w, h, k) => ({ kind: 'box', data, w, h, box: { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k } })), this.how, t.selectObject)
    })
  }

  cutout() {
    return this.during(t.lookingSubject, async () => {
      const m = await this.subject()
      const l = this.active
      if (!m.bounds() || !l) return this.say(t.noSubject, true)
      const target = drawn(l) ? l : this.doc!.layers.find(drawn)!
      this.picked = null
      this.doc = { ...this.with(target.id, { mask: this.fitMask(target, m), maskOff: false }), active: target.id }
      this.commit(t.removeBackground)
    })
  }

  // Painting

  /** The layer where the brush can paint, ready to cover the whole document. */
  canvas(): Raster | null {
    const { doc } = this
    const l = this.active
    if (!doc || !l) return null
    if (l.kind !== 'raster') {
      const n = raster(t.paint, new Pixels(doc.w, doc.h), centered(doc))
      this.add(n)
      return n
    }
    const m = toLayer(l)
    if ([[0, 0], [doc.w, 0], [doc.w, doc.h], [0, doc.h]].every(([x, y]) => { const [u, v] = apply(m, x, y); return u > -0.5 && v > -0.5 && u < l.px.w + 0.5 && v < l.px.h + 0.5 })) return l
    let next: Partial<Raster>
    const [x, y] = [l.t.x - l.px.w / 2, l.t.y - l.px.h / 2]
    if (l.t.sx === 1 && l.t.sy === 1 && !l.t.rot && Number.isInteger(x) && Number.isInteger(y)) {
      const [x0, y0, x1, y1] = [Math.min(0, x), Math.min(0, y), Math.max(doc.w, x + l.px.w), Math.max(doc.h, y + l.px.h)]
      next = { px: l.px.placed(x1 - x0, y1 - y0, x - x0, y - y0), mask: l.mask?.placed(x1 - x0, y1 - y0, x - x0, y - y0, 255), t: { ...l.t, x: (x0 + x1) / 2, y: (y0 + y1) / 2 } }
    } else next = { px: bake(this.renderer, doc, l), mask: l.mask && maskTo(l.mask, l, 'doc', doc), t: centered(doc) }
    this.doc = this.with(l.id, next)
    return this.active as Raster
  }

  stroke(kind: 'brush' | 'eraser' | 'clone' | 'heal', at: [number, number]): Stroke | null {
    const l = this.active
    if (!l || !this.doc) return null
    if (!l.visible) { this.say(t.hidden, true); return null }
    if (this.onMask && l.mask && (kind === 'brush' || kind === 'eraser')) {
      const own = l.kind === 'raster'
      const value = kind === 'eraser' ? 0 : Math.round((rgb(this.color)[0] * 0.299 + rgb(this.color)[1] * 0.587 + rgb(this.color)[2] * 0.114))
      return new Stroke(l.mask, { kind: 'mask', value: kind === 'eraser' ? 0 : value > 0 ? 255 : 0 }, this.tip, own ? toLayer(l) : [1, 0, 0, 1, 0, 0], own ? toDoc(l) : [1, 0, 0, 1, 0, 0], this.picked)
    }
    if (l.kind !== 'raster' && kind !== 'brush') { this.say(t.needsPixels, true); return null }
    const target = kind === 'eraser' ? (l as Raster) : this.canvas()
    if (!target) return null
    const m = toLayer(target)
    let ink: Ink = { kind: 'erase' }
    if (kind === 'brush') { const [r, g, b] = rgb(this.color); ink = { kind: 'color', r, g, b } }
    if (kind === 'heal') ink = { kind: 'none' }
    if (kind === 'clone') {
      if (!this.cloneFrom) { this.say(t.cloneFirst); return null }
      const [a, b] = [apply(m, ...this.cloneFrom), apply(m, ...at)]
      ink = { kind: 'clone', dx: a[0] - b[0], dy: a[1] - b[1] }
    }
    return new Stroke(target.px, ink, kind === 'heal' ? { ...this.tip, hard: 0.95, opacity: 1 } : this.tip, m, toDoc(target), this.picked)
  }

  /** Fills a hole of the active layer with what is around it. `hole` is as large as the layer. */
  async healHole(target: Raster, hole: Pixels, label = t.heal) {
    const area = hole.bounds()
    if (!area) return
    await this.during(t.healing, async () => {
      const margin = Math.max(80, Math.round(Math.max(area.w, area.h) * 0.9))
      const r = clip({ x: area.x - margin, y: area.y - margin, w: area.w + margin * 2, h: area.h + margin * 2 }, target.px.w, target.px.h)!
      const data = target.px.read(r)
      const cover = hole.read(r)
      const k = Math.min(1, 900 / Math.max(r.w, r.h), 420 / Math.max(area.w, area.h))
      let filled: Uint8ClampedArray
      if (k === 1) {
        const out = await work({ kind: 'heal', data, w: r.w, h: r.h, hole: Uint8Array.from(cover, v => (v > 8 ? 1 : 0)) })
        if (!out) throw new Error(t.noRoom)
        filled = out
      } else {
        const [sw, sh] = [Math.round(r.w * k), Math.round(r.h * k)]
        const scaled = (p: Pixels, w: number, h: number) => { const c = new OffscreenCanvas(w, h).getContext('2d')!; c.imageSmoothingQuality = 'high'; c.drawImage(toCanvas(p), 0, 0, w, h); return c.getImageData(0, 0, w, h).data as Uint8ClampedArray<ArrayBuffer> }
        const m = scaled(new Pixels(r.w, r.h, 1, cover), sw, sh)
        const out = await work({ kind: 'heal', data: scaled(new Pixels(r.w, r.h, 4, data), sw, sh), w: sw, h: sh, hole: Uint8Array.from({ length: sw * sh }, (_, i) => (m[i * 4] > 4 ? 1 : 0)) })
        if (!out) throw new Error(t.noRoom)
        filled = scaled(new Pixels(sw, sh, 4, out), r.w, r.h)
      }
      const px = target.px.copy()
      const now = px.read(r)
      for (let i = 0; i < cover.length; i++) {
        const a = Math.min(1, cover[i] / 160)
        if (a) for (let c = 0; c < 4; c++) now[i * 4 + c] += (filled[i * 4 + c] - now[i * 4 + c]) * a
      }
      px.write(r, now)
      this.doc = this.with(target.id, { px })
      this.commit(label)
    })
  }

  async healPicked() {
    if (!this.picked) return this.say(t.selectFirst, true)
    const l = this.active
    if (l?.kind !== 'raster') return this.say(t.needsPixels, true)
    const hole = grow(maskTo(this.picked, l, 'layer'), 4)
    this.picked = null
    await this.healHole(l, hole, t.removeObject)
  }

  clearPicked() {
    const l = this.active
    if (!l) return
    if (!this.picked) return this.remove()
    if (l.kind !== 'raster') return this.say(t.needsPixels, true)
    const m = maskTo(this.picked, l, 'layer')
    const px = l.px.copy()
    for (let i = 0; i < m.data.length; i++) px.data[i * 4 + 3] = (px.data[i * 4 + 3] * (255 - m.data[i])) / 255
    this.edit(l.id, { px }, t.clear)
  }

  pour(m: Pixels, color: string, label: string) {
    const area = this.picked ? new Pixels(m.w, m.h, 1, m.data.map((v, i) => Math.min(v, this.picked!.data[i]))) : m
    const l = this.canvas()
    if (!l) return
    const cover = maskTo(area, l, 'layer')
    const px = l.px.copy()
    const [r, g, b] = rgb(color)
    for (let i = 0; i < cover.data.length; i++) {
      const a = cover.data[i] / 255
      if (!a) continue
      const o = i * 4, was = px.data[o + 3] / 255, now = a + was * (1 - a), k = a / now
      px.data[o] += (r - px.data[o]) * k; px.data[o + 1] += (g - px.data[o + 1]) * k; px.data[o + 2] += (b - px.data[o + 2]) * k; px.data[o + 3] = now * 255
    }
    this.doc = this.with(l.id, { px })
    this.commit(label)
  }

  gradient(a: [number, number], b: [number, number]) {
    const { w, h } = this.doc!
    const c = new OffscreenCanvas(w, h).getContext('2d')!
    const g = c.createLinearGradient(...a, ...b)
    g.addColorStop(0, this.color)
    g.addColorStop(1, this.second)
    c.fillStyle = g
    c.fillRect(0, 0, w, h)
    const l = raster(t.gradient, new Pixels(w, h, 4, c.getImageData(0, 0, w, h).data as Uint8ClampedArray<ArrayBuffer>), centered(this.doc!))
    if (this.picked) l.mask = this.picked.copy()
    this.add(l)
  }

  // Adjustments

  addFx(fx: Fx, label = t.fx[PATHS[fx.type] as Fx['type']], m: Pixels | null = this.picked, above?: number) {
    const l = adjust(t.fx[fx.type], fx)
    if (m) l.mask = m.copy()
    this.picked = m === this.picked ? null : this.picked
    this.add(l, label, above)
    return l
  }

  /** The adjustment that a slider of the panel moves: the top one of its kind that covers everything. */
  global<K extends Fx['type']>(type: K) { return this.doc?.layers.findLast((l): l is Adjust => l.kind === 'adjust' && l.fx.type === type && !l.mask && !l.clip && l.visible) }

  slide(type: Fx['type'], patch: Partial<Fx>) {
    const own = this.active
    const l = own?.kind === 'adjust' && own.fx.type === type ? own : this.global(type)
    if (l) this.doc = this.with(l.id, { fx: { ...l.fx, ...patch } as Fx })
    else {
      const n = adjust(t.fx[type], { ...defaults[type], ...patch } as Fx)
      const layers = [...this.doc!.layers, n]
      this.doc = { ...this.doc!, layers }
    }
    this.tell()
  }

  look(name: string, m: Pixels | null = null) {
    const parts = Object.entries(looks[name]).map(([type, v]) => ({ ...adjust(t.fx[type as Fx['type']], { ...defaults[type as Fx['type']], ...v } as Fx), look: name, name: `${t.looks[name]}: ${t.fx[type as Fx['type']]}`, mask: m?.copy() }))
    const layers = [...this.doc!.layers.filter(l => m || !('look' in l) || l.mask), ...parts]
    this.change(t.looks[name], { ...this.doc!, layers, active: layers.some(l => l.id === this.doc!.active) ? this.doc!.active : layers[0].id })
  }
  noLook() {
    const layers = this.doc!.layers.filter(l => !('look' in l) || l.mask)
    this.change(t.original, { ...this.doc!, layers, active: layers.some(l => l.id === this.doc!.active) ? this.doc!.active : layers.at(-1)!.id })
  }
  get lookNow() { return (this.doc?.layers.find(l => 'look' in l && !l.mask) as { look?: string } | undefined)?.look }

  /** Stretches the light to the whole range and removes a color cast, looking at the photo. */
  auto() {
    const { data } = this.flat()
    const count = new Uint32Array(256)
    let [r, g, b, n] = [0, 0, 0, 0]
    for (let i = 0; i < data.length; i += 16) {
      if (data[i + 3] < 128) continue
      count[Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114)]++
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++
    }
    if (!n) return
    const at = (q: number) => { let s = 0; for (let v = 0; v < 256; v++) if ((s += count[v]) >= n * q) return v; return 255 }
    const [low, mid, high] = [at(0.005), at(0.5), at(0.995)]
    const limit = (v: number, a: number) => Math.round(Math.max(-a, Math.min(a, v)))
    const light = { ...defaults.light, blacks: limit((-low / 255) * 500, 60), whites: limit(((255 - high) / 255) * 400, 70), exposure: Math.max(-0.7, Math.min(0.7, Math.round((118 - ((mid - low) * 255) / Math.max(40, high - low)) / 1.4) / 100)), shadows: mid < 90 ? 15 : 0 }
    const color = { ...defaults.color, temperature: limit(((b - r) / n / 255) * 60, 18), tint: limit(((g - (r + b) / 2) / n / 255) * 60, 12), vibrance: 15 }
    const parts = [adjust(t.fx.light, light), adjust(t.fx.color, color)]
    this.change(t.auto, { ...this.doc!, layers: [...this.doc!.layers, ...parts] })
  }

  // The document

  /** Turns, scales and moves everything at once. Nothing is lost: photos keep their pixels. */
  private map(angle: number, k: number, from: [number, number], w: number, h: number): Doc {
    const [c, s] = [Math.cos(angle) * k, Math.sin(angle) * k]
    const at = (x: number, y: number): [number, number] => [c * (x - from[0]) - s * (y - from[1]) + w / 2, s * (x - from[0]) + c * (y - from[1]) + h / 2]
    const [ic, is] = [Math.cos(angle) / k, Math.sin(angle) / k]
    const back = [ic, -is, is, ic, from[0] - (ic * w) / 2 - (is * h) / 2, from[1] + (is * w) / 2 - (ic * h) / 2]
    return { ...this.doc!, w, h, layers: this.doc!.layers.map(l => {
      const mask = l.mask && l.kind !== 'raster' ? warp(l.mask, back, new Pixels(w, h, 1), 0) : l.mask
      if (!drawn(l)) return { ...l, mask }
      const [x, y] = at(l.t.x, l.t.y)
      return { ...l, mask, t: { x, y, sx: l.t.sx * k, sy: l.t.sy * k, rot: l.t.rot + angle } }
    }) }
  }

  private reshape(label: string, doc: Doc) { this.picked = null; this.crop = null; this.onMask = false; this.shade = null; this.cloneFrom = null; this.change(label, doc); this.fitView() }

  private turnedCache: { doc: Doc; angle: number; out: Doc } | null = null
  /** What the canvas shows: the photo turned while its frame is being adjusted, the original while comparing, or the document. */
  shown(): Doc {
    const doc = this.comparing ? this.original! : this.doc!
    const angle = this.crop?.angle ?? 0
    if (!angle || this.comparing) return doc
    if (this.turnedCache?.doc !== doc || this.turnedCache.angle !== angle) this.turnedCache = { doc, angle, out: this.map((angle * Math.PI) / 180, 1, [doc.w / 2, doc.h / 2], doc.w, doc.h) }
    return this.turnedCache.out
  }

  /** Turns the photo under the frame and makes the frame as large as it can be without empty corners. */
  straighten(angle: number) {
    const { w, h } = this.doc!
    const r = this.crop!.ratio || this.crop!.w / this.crop!.h
    const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.abs(Math.sin((angle * Math.PI) / 180))]
    const k = Math.min(w / (r * c + s), h / (r * s + c))
    this.crop = { ...this.crop!, angle, w: r * k, h: k, x: (w - r * k) / 2, y: (h - k) / 2 }
    this.tell()
  }

  startCrop(ratio = 0) {
    const { w, h } = this.doc!
    let [cw, ch] = [w, h]
    if (ratio) { if (w / h > ratio) cw = h * ratio; else ch = w / ratio }
    this.crop = { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch, angle: 0, ratio }
    this.tool = 'crop'
    this.tell()
  }

  applyCrop() {
    const c = this.crop
    if (!c) return
    const [w, h] = [Math.max(1, Math.round(c.w)), Math.max(1, Math.round(c.h))]
    const { w: dw, h: dh } = this.doc!
    const a = (-c.angle * Math.PI) / 180
    // The frame is drawn over the photo already turned around the center of the document.
    const [vx, vy] = [c.x + c.w / 2 - dw / 2, c.y + c.h / 2 - dh / 2]
    const [co, si] = [Math.cos(a), Math.sin(a)]
    this.tool = 'move'
    this.reshape(t.crop, this.map((c.angle * Math.PI) / 180, 1, c.angle ? [dw / 2 + co * vx - si * vy, dh / 2 + si * vx + co * vy] : [Math.round(c.x) + w / 2, Math.round(c.y) + h / 2], w, h))
  }

  resize(w: number) {
    const { w: dw, h: dh } = this.doc!
    const k = Math.max(1, Math.min(this.renderer.limit, Math.round(w))) / dw
    this.reshape(t.resize, this.map(0, k, [dw / 2, dh / 2], Math.round(dw * k), Math.max(1, Math.round(dh * k))))
  }

  extend(w: number, h: number, color: string | null) {
    const { w: dw, h: dh } = this.doc!
    let doc = this.map(0, 1, [dw / 2 + ((w - dw) % 2) / 2, dh / 2 + ((h - dh) % 2) / 2], w, h)
    if (color) { const px = new Pixels(w, h); new Uint32Array(px.data.buffer).fill((255 << 24) | (rgb(color)[2] << 16) | (rgb(color)[1] << 8) | rgb(color)[0]); doc = { ...doc, layers: [raster(t.background, px, centered({ w, h })), ...doc.layers] } }
    this.reshape(t.canvasSize, doc)
  }

  rotate(degrees: number) {
    const { w, h } = this.doc!
    const a = (degrees * Math.PI) / 180
    const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))]
    this.reshape(t.rotate, this.map(a, 1, [w / 2, h / 2], Math.round(w * c + h * s), Math.round(w * s + h * c)))
  }

  flip(axis: 'x' | 'y') {
    const { w, h } = this.doc!
    const x = axis === 'x'
    this.reshape(t.flip, { ...this.doc!, layers: this.doc!.layers.map(l => {
      const mask = l.mask && l.kind !== 'raster' ? warp(l.mask, x ? [-1, 0, 0, 1, w, 0] : [1, 0, 0, -1, 0, h], new Pixels(w, h, 1)) : l.mask
      if (!drawn(l)) return { ...l, mask }
      return { ...l, mask, t: { x: x ? w - l.t.x : l.t.x, y: x ? l.t.y : h - l.t.y, sx: x ? -l.t.sx : l.t.sx, sy: x ? l.t.sy : -l.t.sy, rot: -l.t.rot } }
    }) })
  }

  // Text and shapes

  addText(text: string, at?: [number, number]) {
    const d = this.doc!
    const l: TextLayer = { ...base(text.split('\n')[0].slice(0, 30)), kind: 'text', text, font: 'Bricolage Grotesque', size: Math.max(12, Math.round(Math.min(d.w, d.h) / 9)), bold: true, italic: false, align: 'center', color: this.color, spacing: 0, line: 1.1, px: new Pixels(1, 1), t: { ...centered(d), ...(at && { x: at[0], y: at[1] }) } }
    l.px = drawText(l)
    if (l.px.w > d.w * 1.05) { l.size = Math.floor((l.size * d.w) / l.px.w); l.px = drawText(l) }
    this.add(l, t.addText)
    return l
  }

  newShape(r: Rect): Shape {
    const l: Shape = { ...base(t.shapes[this.shape]), kind: 'shape', shape: this.shape, w: r.w, h: r.h, radius: 0, fill: this.color, stroke: this.color, strokeWidth: this.shape === 'line' ? Math.max(2, Math.round(this.doc!.w / 200)) : 0, px: new Pixels(1, 1), t: { ...centered(this.doc!), x: r.x + r.w / 2, y: r.y + r.h / 2 } }
    l.px = drawShape(l)
    return l
  }

  /** Text and shapes are drawn again at their new size, so they stay sharp. */
  settle(l: Drawn): Drawn {
    const { sx, sy } = l.t
    const [ax, ay] = [Math.abs(sx), Math.abs(sy)]
    if (l.kind === 'text' && (ax !== 1 || ay !== 1) && Math.abs(ax - ay) < 0.001) { const n = { ...l, size: Math.max(1, l.size * ax), spacing: l.spacing * ax, t: { ...l.t, sx: Math.sign(sx), sy: Math.sign(sy) } }; n.px = drawText(n); return n }
    if (l.kind === 'shape' && (ax !== 1 || ay !== 1)) { const n = { ...l, w: l.w * ax, h: l.h * ay, t: { ...l.t, sx: Math.sign(sx), sy: Math.sign(sy) } }; n.px = drawShape(n); return n }
    return l
  }

  place(id: number, tr: Transform, done = false) {
    const l = this.doc!.layers.find(x => x.id === id) as Drawn
    const n = done ? this.settle({ ...l, t: tr }) : { ...l, t: tr }
    this.doc = { ...this.doc!, layers: this.doc!.layers.map(x => (x.id === id ? n : x)) }
    if (done) this.commit(t.transform)
    else this.tell()
  }

  // View

  pan(x: number, y: number) { this.follows = false; this.view = { ...this.view, x, y }; this.tell() }

  fitView() {
    this.follows = true
    const { doc, view } = this
    if (!doc) return
    const [top, low, side] = [24 * view.ratio, 86 * view.ratio, 28 * view.ratio]
    const zoom = Math.min((view.w - side * 2) / doc.w, (view.h - top - low) / doc.h, 8)
    this.view = { ...view, zoom: Math.max(0.01, zoom), x: (view.w - doc.w * zoom) / 2, y: top + (view.h - top - low - doc.h * zoom) / 2 }
    this.tell()
  }

  zoomTo(zoom: number, cx = this.view.w / 2, cy = this.view.h / 2) {
    this.follows = false
    const z = Math.max(0.02, Math.min(48, zoom))
    const k = z / this.view.zoom
    this.view = { ...this.view, zoom: z, x: cx - (cx - this.view.x) * k, y: cy - (cy - this.view.y) * k }
    this.tell()
  }

  // Written orders

  private async whereMask(w: Where) {
    if (w === 'all') return this.picked?.copy() ?? null
    const m = await this.subject()
    if (!m.bounds()) throw new Error(t.noSubject)
    return w === 'subject' ? m : invert(m, m.w, m.h)
  }

  async run(actions: Action[], save: (f: 'png' | 'jpeg' | 'webp' | 'psd') => Promise<void>) {
    for (const a of actions) {
      switch (a.do) {
        case 'undo': this.undo(); break
        case 'redo': this.redo(); break
        case 'cutout': await this.cutout(); break
        case 'select': await this.pickSubject(); break
        case 'selectBack': await this.pickSubject(true); break
        case 'invertSelection': this.invertPick(); break
        case 'deselect': this.none(); break
        case 'heal': await this.healPicked(); break
        case 'duplicate': this.duplicate(); break
        case 'delete': this.remove(); break
        case 'flatten': this.flatten(); break
        case 'auto': this.auto(); break
        case 'newLayer': this.add(raster(t.layer, new Pixels(this.doc!.w, this.doc!.h), centered(this.doc!))); break
        case 'crop': this.startCrop(a.ratio); this.applyCrop(); break
        case 'resize': this.resize(a.percent ? (this.doc!.w * a.percent) / 100 : a.height ? (this.doc!.w * a.height) / this.doc!.h : a.width!); break
        case 'rotate': this.rotate(a.degrees); break
        case 'flip': this.flip(a.axis); break
        case 'text': this.addText(a.text); this.tool = 'move'; this.tell(); break
        case 'export': await save(a.format); break
        case 'fillBack': {
          await this.cutout()
          const px = new Pixels(this.doc!.w, this.doc!.h)
          const [r, g, b] = rgb(a.color)
          new Uint32Array(px.data.buffer).fill((255 << 24) | (b << 16) | (g << 8) | r)
          const l = raster(t.background, px, centered(this.doc!))
          this.change(t.backColor, { ...this.doc!, layers: [l, ...this.doc!.layers] })
          break
        }
        case 'look': await this.during(t.lookingSubject, async () => this.look(a.name, await this.whereMask(a.where))); break
        case 'adjust':
          await this.during(t.lookingSubject, async () => {
            const m = await this.whereMask(a.where)
            const parts = Object.entries(a.fx).map(([type, v]) => {
              const fx = { ...defaults[type as Fx['type']], ...(type === 'vignette' && !('amount' in v) ? { amount: 0 } : {}), ...v } as Fx
              return { ...adjust(a.where === 'all' ? t.fx[fx.type] : `${t.fx[fx.type]} (${t.where[a.where]})`, fx), mask: m?.copy() }
            })
            this.picked = null
            this.change(parts.map(p => p.name).join(', '), { ...this.doc!, layers: [...this.doc!.layers, ...parts], active: parts.at(-1)!.id })
          })
      }
    }
  }

  // Keeping the work

  async save(): Promise<Saved | null> { return this.doc && pack(this.doc) }
  async restore(key: string, find: () => Promise<Saved | undefined>) {
    await this.during(t.opening, async () => {
      const s = await find()
      if (!s) throw new Error(t.gone)
      this.start(await unpack(s), key)
    })
  }
}

export const boxOf = (a: [number, number], b: [number, number], square = false): Rect => {
  let [w, h] = [b[0] - a[0], b[1] - a[1]]
  if (square) { const s = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * s; h = Math.sign(h || 1) * s }
  return { x: Math.min(a[0], a[0] + w), y: Math.min(a[1], a[1] + h), w: Math.abs(w), h: Math.abs(h) }
}
export { boxMask }
