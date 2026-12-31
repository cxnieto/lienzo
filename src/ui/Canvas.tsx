import { useEffect, useRef, useState } from 'react'
import { boxOf, type Editor } from '../editor'
import type { Stroke } from '../engine/brush'
import { apply, corners, drawn, hex, toDoc, toLayer, type Drawn, type Point } from '../engine/doc'
import { Pixels, type Rect } from '../engine/pixels'
import { Renderer } from '../engine/render'
import { box, oval, polygon, wand } from '../engine/select'
import { t } from '../text'

type P = [number, number]
type Drag =
  | { kind: 'pan'; from: P; x: number; y: number }
  | { kind: 'move'; from: P; l: Drawn; copy: boolean; moved: boolean }
  | { kind: 'scale'; l: Drawn; hx: number; hy: number }
  | { kind: 'turn'; l: Drawn; start: number }
  | { kind: 'paint'; tool: 'brush' | 'eraser' | 'clone' | 'heal'; stroke: Stroke; trail: P[] }
  | { kind: 'box'; from: P; to: P }
  | { kind: 'lasso'; points: P[] }
  | { kind: 'crop'; hx: number; hy: number; from: P; was: Rect }

const handles: P[] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]

/** The photo that fills the document at the bottom stays still, so it is not moved by accident. */
export const isBackground = (e: Editor, l: Drawn) => {
  const { w, h, layers } = e.doc!
  const m = toLayer(l)
  return layers[0] === l && [[0, 0], [w, 0], [w, h], [0, h]].every(([x, y]) => { const [u, v] = apply(m, x, y); return u > -1 && v > -1 && u < l.px.w + 1 && v < l.px.h + 1 })
}

export function Canvas({ e, onText }: { e: Editor; onText: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<Drag | null>(null)
  const fingers = useRef(new Map<number, P>())
  const pinch = useRef<{ gap: number; zoom: number } | null>(null)
  const [cursor, setCursor] = useState<P | null>(null)
  const [, redraw] = useState(0)
  const [space, setSpace] = useState(false)
  const [snap, setSnap] = useState<{ x?: number; y?: number }>({})

  useEffect(() => {
    const el = canvas.current!
    e.renderer = new Renderer(el)
    let asked = 0
    let last = 0
    const frame = (time: number) => {
      asked = 0
      if (!e.doc) return
      e.renderer.compose(e.shown())
      e.renderer.show(e.view, e.picked && !e.comparing ? e.picked : null, e.shade, time / 1000)
      if (e.picked) { clearTimeout(last); last = window.setTimeout(ask, 90) }
    }
    const ask = () => { asked ||= requestAnimationFrame(frame) }
    e.onPaint = ask
    const measure = new ResizeObserver(() => {
      const ratio = window.devicePixelRatio || 1
      const [w, h] = [Math.round(el.clientWidth * ratio), Math.round(el.clientHeight * ratio)]
      const [dw, dh] = [w - e.view.w, h - e.view.h]
      el.width = w
      el.height = h
      e.view = { ...e.view, w, h, ratio, x: e.view.x + dw / 2, y: e.view.y + dh / 2 }
      if (e.follows) e.fitView()
      else e.tell()
    })
    measure.observe(el)
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault()
      const r = e.view.ratio
      const mouse = !ev.deltaX && Math.abs(ev.deltaY) >= 80
      if (ev.ctrlKey || ev.metaKey || mouse) e.zoomTo(e.view.zoom * Math.exp(-ev.deltaY * (mouse ? 0.0016 : 0.012)), ev.offsetX * r, ev.offsetY * r)
      else e.pan(e.view.x - ev.deltaX * r, e.view.y - ev.deltaY * r)
    }
    el.parentElement!.addEventListener('wheel', wheel, { passive: false })
    const key = (ev: KeyboardEvent) => { if (ev.code === 'Space' && !(ev.target as HTMLElement).closest('input, textarea, select, button')) { setSpace(ev.type === 'keydown'); ev.preventDefault() } }
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', key)
    const away = () => setSpace(false)
    window.addEventListener('blur', away)
    return () => { measure.disconnect(); cancelAnimationFrame(asked); clearTimeout(last); window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('blur', away); el.parentElement?.removeEventListener('wheel', wheel) }
  }, [e])

  const { view, doc } = e
  const css = (p: Point): P => [(p[0] * view.zoom + view.x) / view.ratio, (p[1] * view.zoom + view.y) / view.ratio]
  const at = (ev: { clientX: number; clientY: number }): P => {
    const r = canvas.current!.getBoundingClientRect()
    return [((ev.clientX - r.left) * view.ratio - view.x) / view.zoom, ((ev.clientY - r.top) * view.ratio - view.y) / view.zoom]
  }

  const hit = (p: P) => doc!.layers.findLast((l): l is Drawn => {
    if (!drawn(l) || !l.visible || !l.opacity) return false
    const [x, y] = apply(toLayer(l), ...p).map(Math.floor)
    if (x < 0 || y < 0 || x >= l.px.w || y >= l.px.h) return false
    if (l.kind === 'text') return true
    return l.px.data[(y * l.px.w + x) * 4 + 3] > 12 && (!l.mask || l.maskOff || (l.kind === 'raster' ? l.mask.data[y * l.px.w + x] : 255) > 12)
  })

  const down = (ev: React.PointerEvent) => {
    if (!doc || e.busy) return
    ;(ev.currentTarget as Element).setPointerCapture(ev.pointerId)
    fingers.current.set(ev.pointerId, [ev.clientX, ev.clientY])
    if (fingers.current.size === 2) {
      if (drag.current?.kind === 'paint') { const done = drag.current.stroke.end(); if (done) done.px.write(done.rect, done.before) }
      const [a, b] = [...fingers.current.values()]
      drag.current = null
      pinch.current = { gap: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: view.zoom }
      return
    }
    const p = at(ev)
    const pan = () => { drag.current = { kind: 'pan', from: [ev.clientX, ev.clientY], x: view.x, y: view.y } }
    if (space || ev.button === 1 || e.tool === 'hand') return pan()
    if (ev.button !== 0) return
    const part = (ev.target as Element).closest<SVGElement>('[data-h]')?.dataset.h?.split(',').map(Number)
    const { tool } = e
    if (tool === 'crop' && e.crop) { drag.current = { kind: 'crop', hx: part?.[0] ?? 9, hy: part?.[1] ?? 9, from: p, was: { ...e.crop } }; return }
    if (tool === 'move') {
      const l = e.active
      if (part && l && drawn(l)) {
        drag.current = part[0] === 5 ? { kind: 'turn', l, start: Math.atan2(p[1] - l.t.y, p[0] - l.t.x) } : { kind: 'scale', l, hx: part[0], hy: part[1] }
        return
      }
      const found = hit(p)
      if (!found) return pan()
      if (isBackground(e, found)) { e.choose(found.id); return pan() }
      e.choose(found.id)
      drag.current = { kind: 'move', from: p, l: found, copy: ev.altKey, moved: false }
      return
    }
    if (tool === 'brush' || tool === 'eraser' || tool === 'heal' || tool === 'clone') {
      if (tool === 'clone' && ev.altKey) { e.cloneFrom = p; e.tell(); return }
      const stroke = e.stroke(tool, p)
      if (!stroke) return
      drag.current = { kind: 'paint', tool, stroke, trail: [p] }
      stroke.to(...p, ev.pointerType === 'pen' ? ev.pressure : 1)
      e.tell()
      return
    }
    if (tool === 'pick') { take(p); return }
    if (tool === 'wand') { const f = e.flat(); e.pick(wand(f, p[0], p[1], e.tolerance, e.touching), ev.shiftKey ? 'add' : ev.altKey ? 'cut' : e.how); return }
    if (tool === 'fill') { e.pour(wand(e.flat(), p[0], p[1], e.tolerance, e.touching), e.color, t.fill); return }
    if (tool === 'text') {
      const found = hit(p)
      if (found?.kind === 'text') e.choose(found.id)
      else e.addText(t.textHere, p)
      onText()
      return
    }
    drag.current = tool === 'lasso' ? { kind: 'lasso', points: [p] } : { kind: 'box', from: p, to: p }
  }

  const take = (p: P) => {
    const f = e.flat()
    const [x, y] = p.map(Math.floor)
    if (x < 0 || y < 0 || x >= f.w || y >= f.h) return
    const o = (y * f.w + x) * 4
    if (f.data[o + 3]) { e.color = hex(f.data[o], f.data[o + 1], f.data[o + 2]); e.tell() }
  }

  const move = (ev: React.PointerEvent) => {
    if (!doc) return
    const p = at(ev)
    const r = canvas.current!.getBoundingClientRect()
    setCursor([ev.clientX - r.left, ev.clientY - r.top])
    if (fingers.current.has(ev.pointerId)) {
      const before = fingers.current.get(ev.pointerId)!
      fingers.current.set(ev.pointerId, [ev.clientX, ev.clientY])
      if (pinch.current && fingers.current.size === 2) {
        const [a, b] = [...fingers.current.values()]
        const mid: P = [((a[0] + b[0]) / 2 - r.left) * view.ratio, ((a[1] + b[1]) / 2 - r.top) * view.ratio]
        e.view = { ...e.view, x: e.view.x + ((ev.clientX - before[0]) * view.ratio) / 2, y: e.view.y + ((ev.clientY - before[1]) * view.ratio) / 2 }
        e.zoomTo((pinch.current.zoom * Math.hypot(a[0] - b[0], a[1] - b[1])) / pinch.current.gap, ...mid)
        return
      }
    }
    const d = drag.current
    if (!d) return
    if (d.kind === 'pan') { e.pan(d.x + (ev.clientX - d.from[0]) * view.ratio, d.y + (ev.clientY - d.from[1]) * view.ratio); return }
    if (d.kind === 'paint') {
      const list = ev.nativeEvent.getCoalescedEvents?.() ?? []
      for (const c of list.length ? list : [ev.nativeEvent]) { const q = at(c); d.stroke.to(...q, ev.pointerType === 'pen' ? c.pressure : 1); d.trail.push(q) }
      e.onPaint()
      if (d.tool === 'heal') redraw(n => n + 1)
      return
    }
    if (d.kind === 'lasso') { d.points.push(p); redraw(n => n + 1); return }
    if (d.kind === 'box') { d.to = p; redraw(n => n + 1); return }
    if (d.kind === 'move') {
      let [dx, dy] = [p[0] - d.from[0], p[1] - d.from[1]]
      if (!d.moved && Math.hypot(dx, dy) * view.zoom < 4 * view.ratio) return
      if (!d.moved && d.copy) { e.duplicate(); d.l = e.active as Drawn }
      d.moved = true
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0 }
      let [x, y] = [d.l.t.x + dx, d.l.t.y + dy]
      const near = (7 * view.ratio) / view.zoom
      const c = corners({ ...d.l, t: { ...d.l.t, x, y } })
      const guide: { x?: number; y?: number } = {}
      const pull = (values: number[], targets: number[]) => { let best: [number, number] | null = null; for (const v of values) for (const g of targets) if (Math.abs(g - v) < near && (!best || Math.abs(g - v) < Math.abs(best[0]))) best = [g - v, g]; return best }
      const xs = c.map(q => q[0]), ys = c.map(q => q[1])
      const sx = pull([x, Math.min(...xs), Math.max(...xs)], [0, doc.w / 2, doc.w]), sy = pull([y, Math.min(...ys), Math.max(...ys)], [0, doc.h / 2, doc.h])
      if (sx && !ev.ctrlKey) { x += sx[0]; guide.x = sx[1] }
      if (sy && !ev.ctrlKey) { y += sy[0]; guide.y = sy[1] }
      setSnap(guide)
      if (d.l.t.rot === 0) { x = Math.round(x - d.l.px.w / 2) + d.l.px.w / 2; y = Math.round(y - d.l.px.h / 2) + d.l.px.h / 2 }
      e.place(d.l.id, { ...d.l.t, x, y })
      return
    }
    if (d.kind === 'turn') {
      let rot = d.l.t.rot + Math.atan2(p[1] - d.l.t.y, p[0] - d.l.t.x) - d.start
      const step = Math.PI / 12
      const close = Math.round(rot / step) * step
      if (ev.shiftKey || Math.abs(close - rot) < 0.02) rot = close
      e.place(d.l.id, { ...d.l.t, rot })
      return
    }
    if (d.kind === 'scale') {
      const { l, hx, hy } = d
      const m = toDoc(l)
      const { w, h } = l.px
      const still = apply(m, w / 2 - (hx * w) / 2, h / 2 - (hy * h) / 2)
      const [cos, sin] = [Math.cos(l.t.rot), Math.sin(l.t.rot)]
      const [dx, dy] = [p[0] - still[0], p[1] - still[1]]
      const [u, v] = [cos * dx + sin * dy, -sin * dx + cos * dy]
      let sx = hx ? (u * hx) / w : l.t.sx, sy = hy ? (v * hy) / h : l.t.sy
      if (hx && hy && !ev.shiftKey) {
        const k = Math.max(Math.abs(sx / l.t.sx), Math.abs(sy / l.t.sy))
        sx = Math.abs(l.t.sx) * k * Math.sign(sx || 1)
        sy = Math.abs(l.t.sy) * k * Math.sign(sy || 1)
      }
      const least = 2 / Math.max(w, h)
      if (Math.abs(sx) < least) sx = least * Math.sign(sx || 1)
      if (Math.abs(sy) < least) sy = least * Math.sign(sy || 1)
      const [ox, oy] = [(hx * w * sx) / 2, (hy * h * sy) / 2]
      e.place(l.id, { ...l.t, sx, sy, x: still[0] + cos * ox - sin * oy, y: still[1] + sin * ox + cos * oy })
      return
    }
    const c = e.crop!
    const [dx, dy] = [p[0] - d.from[0], p[1] - d.from[1]]
    let { x, y, w, h } = d.was
    if (d.hx === 9) { x = Math.max(0, Math.min(doc.w - w, x + dx)); y = Math.max(0, Math.min(doc.h - h, y + dy)) }
    else {
      const right = x + w, bottom = y + h
      if (d.hx < 0) { x = Math.max(0, Math.min(right - 8, x + dx)); w = right - x }
      if (d.hx > 0) w = Math.max(8, Math.min(doc.w - x, w + dx))
      if (d.hy < 0) { y = Math.max(0, Math.min(bottom - 8, y + dy)); h = bottom - y }
      if (d.hy > 0) h = Math.max(8, Math.min(doc.h - y, h + dy))
      if (c.ratio) {
        if (!d.hx || (d.hy && w / h > c.ratio)) w = h * c.ratio
        else h = w / c.ratio
        const k = Math.min(1, (d.hx < 0 ? right : doc.w - d.was.x) / w, (d.hy < 0 ? bottom : doc.h - d.was.y) / h)
        w *= k; h *= k
        x = d.hx < 0 ? right - w : d.was.x
        y = d.hy < 0 ? bottom - h : d.was.y
      }
    }
    e.crop = { ...c, x, y, w, h }
    e.tell()
  }

  const up = (ev: React.PointerEvent) => {
    fingers.current.delete(ev.pointerId)
    if (pinch.current) { if (!fingers.current.size) pinch.current = null; return }
    const d = drag.current
    drag.current = null
    setSnap({})
    if (!d || !doc) return
    const how = ev.shiftKey ? 'add' : ev.altKey ? 'cut' : e.how
    if (d.kind === 'paint') {
      const done = d.stroke.end()
      if (!done) return
      if (d.tool === 'heal') {
        if (e.active?.kind === 'raster') { const l = e.active; e.commit(t.heal); void e.healHole(l, new Pixels(l.px.w, l.px.h, 1, d.stroke.cover as Uint8ClampedArray<ArrayBuffer>)) }
        return
      }
      e.commit(d.tool === 'brush' ? t.stroke : d.tool === 'clone' ? t.clone : t.erase, [done])
      if (e.onMask) { e.shade = e.shadeNow(); e.tell() }
      return
    }
    if (d.kind === 'move' && d.moved) e.place(d.l.id, (e.active as Drawn).t, true)
    if (d.kind === 'scale' || d.kind === 'turn') e.place(d.l.id, (e.active as Drawn).t, true)
    if (d.kind === 'lasso') { if (d.points.length > 3) e.pick(polygon(doc.w, doc.h, d.points), how); else if (e.how === 'new') e.none() }
    if (d.kind === 'box') {
      if (e.tool === 'gradient') { if (Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]) > 2) e.gradient(d.from, d.to); return }
      const r = boxOf(d.from, d.to, ev.shiftKey && e.tool === 'shape')
      if (e.tool === 'shape' && e.shape === 'line') {
        const [dx, dy] = [d.to[0] - d.from[0], d.to[1] - d.from[1]]
        const long = Math.hypot(dx, dy)
        if (long < 3) return
        const l = e.newShape({ x: 0, y: 0, w: long, h: 1 })
        l.t = { ...l.t, x: d.from[0] + dx / 2, y: d.from[1] + dy / 2, rot: ev.shiftKey ? Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4) : Math.atan2(dy, dx) }
        e.add(l)
        e.tool = 'move'
        return e.tell()
      }
      if (r.w < 2 || r.h < 2) { if (e.how === 'new' && e.tool !== 'shape') e.none(); return redraw(n => n + 1) }
      if (e.tool === 'shape') { e.add(e.newShape(r)); e.tool = 'move'; e.tell() }
      if (e.tool === 'rect') e.pick(box(doc.w, doc.h, r), how)
      if (e.tool === 'oval') e.pick(oval(doc.w, doc.h, r), how)
      if (e.tool === 'smart') void e.pickInside(r)
    }
  }

  const d = drag.current
  const painting = ['brush', 'eraser', 'heal', 'clone'].includes(e.tool)
  const radius = ((e.tip.size / 2) * view.zoom) / view.ratio
  const l = e.active
  const framed = doc && e.tool === 'move' && l && drawn(l) && l.visible && !isBackground(e, l) && !e.comparing ? l : null
  const line = (ps: Point[]) => ps.map(p => css(p).join()).join(' ')
  let turn: P | null = null
  let rise: P = [0, 0]
  if (framed) {
    const c = corners(framed)
    const top: P = css([(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2])
    rise = top
    const mid = css([framed.t.x, framed.t.y])
    const long = Math.hypot(top[0] - mid[0], top[1] - mid[1]) || 1
    turn = [top[0] + ((top[0] - mid[0]) / long) * 24, top[1] + ((top[1] - mid[1]) / long) * 24]
  }
  const c = e.tool === 'crop' ? e.crop : null

  return (
    <div className={`stage tool-${space ? 'hand' : e.tool}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setCursor(null)} onDoubleClick={ev => { if (e.tool === 'move' && doc && hit(at(ev))?.kind === 'text') onText() }}>
      <canvas ref={canvas} aria-label={doc?.name} />
      <svg className="overlay" aria-hidden="true">
        {snap.x !== undefined && doc && <line className="guide" x1={css([snap.x, 0])[0]} x2={css([snap.x, 0])[0]} y1={0} y2="100%" />}
        {snap.y !== undefined && doc && <line className="guide" y1={css([0, snap.y])[1]} y2={css([0, snap.y])[1]} x1={0} x2="100%" />}
        {framed && turn && <g className="frame">
          <polygon points={line(corners(framed))} />
          <line x1={rise[0]} y1={rise[1]} x2={turn[0]} y2={turn[1]} className="stem" />
          {handles.filter(([x, y]) => framed.kind !== 'text' || (x && y)).map(([x, y]) => { const p = css(apply(toDoc(framed), framed.px.w / 2 + (x * framed.px.w) / 2, framed.px.h / 2 + (y * framed.px.h) / 2)); return <g key={`${x}${y}`} data-h={`${x},${y}`}><circle className="grip" cx={p[0]} cy={p[1]} r={14} /><rect x={p[0] - 4.5} y={p[1] - 4.5} width={9} height={9} /></g> })}
          <g data-h="5,0"><circle className="grip" cx={turn[0]} cy={turn[1]} r={14} /><circle cx={turn[0]} cy={turn[1]} r={5} /></g>
        </g>}
        {c && doc && (() => {
          const [x0, y0] = css([c.x, c.y]), [x1, y1] = css([c.x + c.w, c.y + c.h])
          return <g className="frame crop">
            <path className="outside" fillRule="evenodd" d={`M-9 -9H9999V9999H-9ZM${x0} ${y0}H${x1}V${y1}H${x0}Z`} />
            {[1, 2].map(i => <g key={i} className="thirds"><line x1={x0 + ((x1 - x0) * i) / 3} x2={x0 + ((x1 - x0) * i) / 3} y1={y0} y2={y1} /><line y1={y0 + ((y1 - y0) * i) / 3} y2={y0 + ((y1 - y0) * i) / 3} x1={x0} x2={x1} /></g>)}
            <rect className="edge" x={x0} y={y0} width={x1 - x0} height={y1 - y0} />
            {handles.map(([x, y]) => { const p: P = [x0 + ((x1 - x0) * (x + 1)) / 2, y0 + ((y1 - y0) * (y + 1)) / 2]; return <g key={`${x}${y}`} data-h={`${x},${y}`}><circle className="grip" cx={p[0]} cy={p[1]} r={16} /><rect x={p[0] - 5} y={p[1] - 5} width={10} height={10} /></g> })}
          </g>
        })()}
        {d?.kind === 'lasso' && <polyline className="ants" points={line(d.points)} />}
        {d?.kind === 'box' && (e.tool === 'gradient' || (e.tool === 'shape' && e.shape === 'line') ? <polyline className="ants" points={line([d.from, d.to])} /> : (() => {
          const r = boxOf(d.from, d.to), [x0, y0] = css([r.x, r.y]), [x1, y1] = css([r.x + r.w, r.y + r.h])
          return e.tool === 'oval' || (e.tool === 'shape' && e.shape === 'ellipse') ? <ellipse className="ants" cx={(x0 + x1) / 2} cy={(y0 + y1) / 2} rx={(x1 - x0) / 2} ry={(y1 - y0) / 2} /> : <rect className="ants" x={x0} y={y0} width={x1 - x0} height={y1 - y0} />
        })())}
        {d?.kind === 'paint' && d.tool === 'heal' && <polyline className="hole" points={line(d.trail.length > 1 ? d.trail : [d.trail[0], [d.trail[0][0] + 0.1, d.trail[0][1]]])} strokeWidth={radius * 2} />}
        {e.tool === 'clone' && e.cloneFrom && <path className="source" d={`M${css(e.cloneFrom)[0] - 8} ${css(e.cloneFrom)[1]}h16M${css(e.cloneFrom)[0]} ${css(e.cloneFrom)[1] - 8}v16`} />}
        {painting && cursor && !space && <><circle className="tip dark" cx={cursor[0]} cy={cursor[1]} r={Math.max(2, radius)} /><circle className="tip" cx={cursor[0]} cy={cursor[1]} r={Math.max(1, radius - 1)} /></>}
      </svg>
    </div>
  )
}
