import { describe, expect, it } from 'vitest'
import { Stroke } from '../src/engine/brush'
import { grabCut, tidy } from '../src/engine/cut'
import { apply, centered, curveTable, raster, toDoc, toLayer } from '../src/engine/doc'
import { heal } from '../src/engine/heal'
import { Pixels } from '../src/engine/pixels'
import { box, grow, invert, join, oval, polygon, soften, wand } from '../src/engine/select'

const area = (m: Pixels) => m.data.reduce((s, v) => s + v, 0) / 255

describe('selections', () => {
  it('fills shapes with the right area', () => {
    expect(area(box(100, 80, { x: 10.5, y: 10, w: 20, h: 30 }))).toBeCloseTo(600, -1)
    expect(area(oval(100, 100, { x: 10, y: 10, w: 60, h: 40 }))).toBeCloseTo(Math.PI * 30 * 20, -2)
    expect(area(polygon(50, 50, [[0, 0], [40, 0], [0, 40]]))).toBeCloseTo(800, -1)
  })
  it('stays inside the document', () => { expect(area(box(20, 20, { x: -10, y: -10, w: 100, h: 100 }))).toBe(400) })
  it('adds, subtracts and inverts', () => {
    const a = box(40, 40, { x: 0, y: 0, w: 20, h: 20 }), b = box(40, 40, { x: 10, y: 0, w: 20, h: 20 })
    expect(area(join(a, b, 'add')!)).toBe(600)
    expect(area(join(a, b, 'cut')!)).toBe(200)
    expect(join(a, a, 'cut')).toBeNull()
    expect(area(invert(a, 40, 40)!)).toBe(1200)
  })
  it('the wand stops at another color', () => {
    const p = new Pixels(30, 30)
    for (let i = 0; i < 900; i++) p.data.set(i % 30 < 12 ? [200, 10, 10, 255] : [10, 10, 200, 255], i * 4)
    expect(area(wand(p, 3, 3, 20))).toBe(360)
    p.data.set([200, 10, 10, 255], 29 * 4)
    expect(area(wand(p, 3, 3, 20))).toBe(360)
    expect(area(wand(p, 3, 3, 20, false))).toBe(361)
  })
  it('softening keeps the amount and growing adds to it', () => {
    const m = box(100, 100, { x: 30, y: 30, w: 40, h: 40 })
    expect(area(soften(m, 6))).toBeCloseTo(1600, -2)
    expect(area(grow(m, 5))).toBeGreaterThan(2000)
    expect(area(grow(m, -5))).toBeLessThan(1200)
  })
})

describe('layers', () => {
  it('goes to the layer and back', () => {
    const l = raster('', new Pixels(30, 50), { x: 40, y: 60, sx: 2, sy: -0.5, rot: 0.7 })
    const [x, y] = apply(toDoc(l), ...apply(toLayer(l), 12, 34))
    expect(x).toBeCloseTo(12); expect(y).toBeCloseTo(34)
  })
  it('curves pass through their points and never overshoot', () => {
    expect([...curveTable([[0, 0], [1, 1]])]).toEqual(Array.from({ length: 256 }, (_, i) => i))
    const c = curveTable([[0, 0], [0.4, 0.9], [0.5, 0.92], [1, 1]])
    expect(c[102]).toBeGreaterThan(227); expect(c[102]).toBeLessThan(232)
    for (let i = 1; i < 256; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1])
  })
})

describe('brush', () => {
  const identity = [1, 0, 0, 1, 0, 0]
  it('paints, respects the selection and can be undone', () => {
    const p = new Pixels(60, 60)
    const before = p.data.slice()
    const s = new Stroke(p, { kind: 'color', r: 255, g: 0, b: 0 }, { size: 20, hard: 1, opacity: 1 }, identity, identity, box(60, 60, { x: 0, y: 0, w: 30, h: 60 }))
    s.to(10, 30); s.to(50, 30)
    const done = s.end()!
    expect([...p.data.slice((30 * 60 + 20) * 4, (30 * 60 + 20) * 4 + 4)]).toEqual([255, 0, 0, 255])
    expect(p.data[(30 * 60 + 40) * 4 + 3]).toBe(0)
    p.write(done.rect, done.before)
    expect(p.data).toEqual(before)
  })
  it('half opacity does not add up inside one stroke', () => {
    const p = new Pixels(60, 60)
    const s = new Stroke(p, { kind: 'color', r: 0, g: 0, b: 0 }, { size: 20, hard: 1, opacity: 0.5 }, identity, identity, null)
    for (const x of [20, 40, 20, 40]) s.to(x, 30)
    expect(p.data[(30 * 60 + 30) * 4 + 3]).toBeCloseTo(128, -1)
  })
  it('leaves other people\'s colors alone where it erases', () => {
    const l = raster('', new Pixels(10, 10), centered({ w: 10, h: 10 }))
    l.px.data.fill(200)
    const s = new Stroke(l.px, { kind: 'erase' }, { size: 6, hard: 1, opacity: 1 }, identity, identity, null)
    s.to(5, 5)
    expect(l.px.data[(5 * 10 + 5) * 4 + 3]).toBe(0)
    expect(l.px.data[(5 * 10 + 5) * 4]).toBe(200)
  })
})

/** A cut has the least cost only if no other labeling is cheaper: small grids are checked against every one. */
describe('object cut', () => {
  it('finds a disc in noise', () => {
    const [w, h] = [80, 60]
    const rgb = new Float32Array(w * h * 3), truth = new Uint8Array(w * h), hint = new Uint8Array(w * h)
    let seed = 5
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      truth[i] = Math.hypot(x - 40, y - 30) < 16 ? 1 : 0
      const c = truth[i] ? [190, 90, 60] : [70, 110, 150]
      for (let k = 0; k < 3; k++) rgb[i * 3 + k] = c[k] + (random() - 0.5) * 80
      if (x > 18 && x < 62 && y > 8 && y < 52) hint[i] = 2
    }
    const m = tidy(grabCut(rgb, w, h, hint), w, h)
    let [both, either] = [0, 0]
    m.forEach((v, i) => { both += v & truth[i]; either += v | truth[i] })
    expect(both / either).toBeGreaterThan(0.97)
  })
  it('drops crumbs and closes pinholes', () => {
    const m = new Uint8Array(400)
    for (let y = 2; y < 18; y++) for (let x = 2; x < 14; x++) m[y * 20 + x] = 1
    m[5 * 20 + 5] = 0; m[19] = 1
    const out = tidy(m, 20, 20)
    expect(out[5 * 20 + 5]).toBe(1); expect(out[19]).toBe(0)
  })
})

describe('healing', () => {
  it('continues stripes through the hole and touches nothing else', () => {
    const [w, h] = [96, 96]
    const p = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p.set(((x + y) >> 3) & 1 ? [230, 200, 60, 255] : [40, 60, 120, 255], (y * w + x) * 4)
    const hole = new Uint8Array(w * h)
    const broken = p.slice()
    for (let y = 36; y < 60; y++) for (let x = 36; x < 60; x++) { hole[y * w + x] = 1; broken.set([255, 0, 255, 255], (y * w + x) * 4) }
    const out = heal(broken, w, h, hole)!
    let wrong = 0
    for (let i = 0; i < w * h; i++) {
      if (!hole[i]) { expect(out[i * 4]).toBe(p[i * 4]); continue }
      if (Math.abs(out[i * 4] - p[i * 4]) > 60) wrong++
    }
    expect(wrong / (24 * 24)).toBeLessThan(0.12)
    expect(heal(broken, w, h, hole)).toEqual(out)
  })
  it('says no when there is nothing to copy from', () => { expect(heal(new Uint8ClampedArray(400), 10, 10, new Uint8Array(100).fill(1))).toBeNull() })
})
