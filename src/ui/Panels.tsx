import { useEffect, useRef, useState } from 'react'
import type { Editor } from '../editor'
import { looks } from '../engine/commands'
import { blends, centered, curveTable, defaults, drawn, raster, type Curves, type Fx, type Layer, type Point } from '../engine/doc'
import { toCanvas } from '../engine/files'
import { Pixels } from '../engine/pixels'
import { Renderer } from '../engine/render'
import { t } from '../text'
import { Button, Select, Slider, Swatch } from './controls'
import { Icon } from './icons'

const ranges: Partial<Record<string, [number, number, number?]>> = { exposure: [-2, 2, 0.02], hue: [-180, 180], radius: [0.5, 80, 0.5], red: [-50, 150], green: [-50, 150], blue: [-50, 150], tone: [0, 100], grain: [0, 100], size: [0, 100] }

export function FxControls({ e, fx, set, done }: { e: Editor; fx: Fx; set: (p: Partial<Fx>) => void; done: () => void }) {
  if (fx.type === 'curves') return <CurveBox key={e.active?.id} curves={fx.curves} set={curves => set({ curves })} done={done} />
  if (fx.type === 'duotone') return <div className="row"><Swatch label={t.props.dark} value={fx.dark} onInput={dark => set({ dark })} onDone={done} /><Swatch label={t.props.light} value={fx.light} onInput={light => set({ light })} onDone={done} /></div>
  if (fx.type === 'invert') return null
  const zero = defaults[fx.type] as unknown as Record<string, number>
  return <>{Object.entries(fx).filter(([k]) => k !== 'type').map(([k, v]) => {
    const [min, max, step] = fx.type === 'pixelate' ? [2, 120, 1] : fx.type === 'sharpen' && k === 'amount' ? [0, 200, 1] : fx.type === 'sharpen' ? [0.5, 10, 0.5] : (ranges[k] ?? [-100, 100])
    return <Slider key={k} label={t.props[k]} value={v as number} min={min} max={max} step={step} zero={fx.type === 'light' || fx.type === 'color' || k === 'grain' ? 0 : zero[k]} onInput={n => set({ [k]: n } as Partial<Fx>)} onDone={done} />
  })}</>
}

function CurveBox({ curves, set, done }: { curves: Curves; set: (c: Curves) => void; done: () => void }) {
  const [channel, choose] = useState<keyof Curves>('rgb')
  const drag = useRef(-1)
  const box = useRef<SVGSVGElement>(null)
  const points = curves[channel]
  const S = 240
  const at = (ev: React.PointerEvent): Point => { const r = box.current!.getBoundingClientRect(); return [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (ev.clientY - r.top) / r.height))] }
  const put = (p: Point[]) => set({ ...curves, [channel]: p })
  const table = curveTable(points)
  return (
    <div className={`curves ${channel}`}>
      <div className="segments">{(['rgb', 'r', 'g', 'b'] as const).map(c => <button key={c} type="button" aria-pressed={c === channel} onClick={() => choose(c)}>{c === 'rgb' ? t.all : t.props[{ r: 'red', g: 'green', b: 'blue' }[c]]}</button>)}</div>
      <svg ref={box} viewBox={`0 0 ${S} ${S}`} role="img" aria-label={t.fx.curves}
        onPointerDown={ev => {
          ev.currentTarget.setPointerCapture(ev.pointerId)
          const p = at(ev)
          let i = points.findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.07)
          if (i < 0) { const next = [...points, p].sort((a, b) => a[0] - b[0]); i = next.indexOf(p); put(next) }
          drag.current = i
        }}
        onPointerMove={ev => {
          const i = drag.current
          if (i < 0) return
          const p = at(ev)
          const low = i ? points[i - 1][0] + 0.02 : 0, high = i < points.length - 1 ? points[i + 1][0] - 0.02 : 1
          put(points.map((q, k) => (k === i ? [Math.min(high, Math.max(low, p[0])), p[1]] : q)))
        }}
        onPointerUp={() => { drag.current = -1; done() }}
        onDoubleClick={ev => { const p = at(ev as unknown as React.PointerEvent); const i = points.findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.07); if (i > 0 && i < points.length - 1) { put(points.filter((_, k) => k !== i)); done() } }}>
        {[1, 2, 3].map(i => <path key={i} className="grid" d={`M${(i * S) / 4} 0V${S}M0 ${(i * S) / 4}H${S}`} />)}
        <path className="grid" d={`M0 ${S}L${S} 0`} />
        <path className="curve" d={`M${Array.from(table, (v, i) => `${((i / 255) * S).toFixed(1)} ${(S - (v / 255) * S).toFixed(1)}`).join('L')}`} />
        {points.map((p, i) => <circle key={i} cx={p[0] * S} cy={S - p[1] * S} r="5" />)}
      </svg>
      <Button text label={t.reset} onClick={() => { put([[0, 0], [1, 1]]); done() }} />
    </div>
  )
}

const quick: Fx['type'][] = ['light', 'color', 'curves', 'bw', 'vignette', 'sharpen', 'blur']

export function AdjustPanel({ e }: { e: Editor }) {
  const [open, setOpen] = useState<Set<Fx['type']>>(new Set(['light', 'color']))
  return (
    <div className="scroll">
      <Looks e={e} />
      <Button className="wide" icon="auto" text label={t.auto} onClick={() => e.auto()} />
      {quick.map(type => {
        const now = e.global(type)
        return (
          <details key={type} open={open.has(type)} onToggle={ev => { const on = ev.currentTarget.open; setOpen(s => { if (s.has(type) === on) return s; const n = new Set(s); if (on) n.add(type); else n.delete(type); return n }) }}>
            <summary><Icon name="down" />{t.fx[type]}{now && <button type="button" className="quiet" onClick={ev => { ev.preventDefault(); if (e.doc!.layers.length > 1) e.remove(now.id) }}>{t.reset}</button>}</summary>
            {open.has(type) && <FxControls e={e} fx={now?.fx ?? idle(type)} set={p => e.slide(type, p)} done={() => e.commit(t.fx[type])} />}
          </details>
        )
      })}
    </div>
  )
}

/** Before the first move the sliders rest where they change nothing. */
function idle(type: Fx['type']): Fx {
  const d = defaults[type]
  if (d.type === 'vignette') return { ...d, amount: 0 }
  if (d.type === 'sharpen') return { ...d, amount: 0 }
  return d
}

let small: Renderer | null = null

function Looks({ e }: { e: Editor }) {
  const [images, setImages] = useState<Record<string, string>>({})
  const base = e.doc!.layers.filter(l => !('look' in l) || l.mask)
  const key = base.map(l => l.id).join() + e.steps.length + e.at
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!e.doc) return
      const k = 132 / Math.max(e.doc.w, e.doc.h)
      const [w, h] = [Math.max(1, Math.round(e.doc.w * k)), Math.max(1, Math.round(e.doc.h * k))]
      const c = new OffscreenCanvas(w, h).getContext('2d')!
      c.imageSmoothingQuality = 'high'
      c.drawImage(toCanvas(e.flat()), 0, 0, w, h)
      const px = new Pixels(w, h, 4, c.getImageData(0, 0, w, h).data as Uint8ClampedArray<ArrayBuffer>)
      small ??= new Renderer(new OffscreenCanvas(8, 8))
      const out: Record<string, string> = {}
      const doc = { name: '', w, h, active: 0, layers: [raster('', px, centered({ w, h }))] as Layer[] }
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      for (const [name, parts] of Object.entries({ '': {}, ...looks })) {
        small.compose({ ...doc, layers: [...doc.layers, ...Object.entries(parts).map(([type, v], i) => ({ id: -i - 1, name: '', visible: true, opacity: 1, blend: 'normal' as const, kind: 'adjust' as const, fx: { ...defaults[type as Fx['type']], ...(v as object) } as Fx }))] })
        canvas.getContext('2d')!.putImageData(new ImageData(small.read().data, w, h), 0, 0)
        out[name] = canvas.toDataURL('image/jpeg', 0.8)
      }
      setImages(out)
    }, 350)
    return () => clearTimeout(timer)
  }, [e, key, e.doc!.w, e.doc!.h])
  const now = e.lookNow
  return (
    <section className="looks" aria-label={t.looksTitle}>
      {['', ...Object.keys(looks)].map(name => <button key={name} type="button" aria-pressed={(now ?? '') === name} onClick={() => (name ? e.look(name) : now && e.noLook())}><span className="thumb" style={{ backgroundImage: images[name] && `url(${images[name]})` }} />{name ? t.looks[name] : t.original}</button>)}
    </section>
  )
}

function Thumb({ px, version, mask }: { px: Pixels; version: number; mask?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const [S, k] = [44, Math.max(px.w, px.h) / 44]
    const c = ref.current!.getContext('2d')!
    const out = c.createImageData(S, S)
    const [ox, oy] = [(S - px.w / k) / 2, (S - px.h / k) / 2]
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const [u, v] = [Math.floor((x - ox + 0.5) * k), Math.floor((y - oy + 0.5) * k)]
      if (u < 0 || v < 0 || u >= px.w || v >= px.h) continue
      const o = (y * S + x) * 4
      const i = v * px.w + u
      if (px.channels === 1) { out.data[o] = out.data[o + 1] = out.data[o + 2] = px.data[i]; out.data[o + 3] = 255 } else out.data.set(px.data.subarray(i * 4, i * 4 + 4), o)
    }
    c.putImageData(out, 0, 0)
  }, [px, version])
  return <canvas ref={ref} width="44" height="44" className={mask ? 'mini mask' : 'mini'} />
}

export function LayersPanel({ e }: { e: Editor }) {
  const doc = e.doc!
  const l = e.active
  const [naming, setNaming] = useState(0)
  const [over, setOver] = useState<number | null>(null)
  const dragged = useRef(0)
  const list = [...doc.layers].reverse()
  return (
    <>
      <div className="scroll">
        <ul className="layers" onDragOver={ev => ev.preventDefault()}>
          {list.map((x, i) => (
            <li key={x.id} className={`${x.id === doc.active ? 'active' : ''} ${x.visible ? '' : 'hidden'} ${x.clip ? 'clipped' : ''} ${over === i ? 'over' : ''}`} draggable={naming !== x.id}
              onDragStart={ev => { dragged.current = x.id; ev.dataTransfer.effectAllowed = 'move' }} onDragEnter={() => setOver(i)} onDragEnd={() => setOver(null)}
              onDrop={ev => { ev.preventDefault(); ev.stopPropagation(); setOver(null); if (dragged.current && dragged.current !== x.id) e.reorder(dragged.current, doc.layers.length - 1 - i); dragged.current = 0 }}>
              <button type="button" className="see" aria-label={`${x.visible ? t.hide : t.show}: ${x.name}`} aria-pressed={x.visible} onClick={() => e.edit(x.id, { visible: !x.visible }, x.visible ? t.hide : t.show)}><Icon name={x.visible ? 'eye' : 'off'} /></button>
              {naming === x.id
                ? <input autoFocus className="name" defaultValue={x.name} onBlur={ev => { setNaming(0); const name = ev.target.value.trim(); if (name && name !== x.name) e.edit(x.id, { name }, t.layer) }} onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === 'Escape') ev.currentTarget.blur() }} />
                : <button type="button" className="name" aria-current={x.id === doc.active} onClick={() => { e.choose(x.id); if (e.onMask) e.editMask(false) }} onDoubleClick={() => setNaming(x.id)}>
                    {drawn(x) ? <Thumb px={x.px} version={x.px.version} /> : <span className="mini fx"><Icon name="fx" /></span>}<span>{x.name}</span>
                  </button>}
              {x.mask && <button type="button" className={`see ${e.onMask && x.id === doc.active ? 'on' : ''} ${x.maskOff ? 'dim' : ''}`} aria-label={`${t.editMask}: ${x.name}`} aria-pressed={e.onMask && x.id === doc.active} title={t.editMask} onClick={() => { const on = !(e.onMask && x.id === doc.active); e.choose(x.id); e.editMask(on) }}><Thumb mask px={x.mask} version={x.mask.version} /></button>}
            </li>
          ))}
        </ul>
        {l && <section className="props">
          <h3>{l.name}</h3>
          <Slider label={t.opacity} value={l.opacity * 100} min={0} max={100} zero={100} onInput={v => e.edit(l.id, { opacity: v / 100 })} onDone={() => e.commit(t.opacity)} />
          <div className="row"><span>{t.blend}</span><Select label={t.blendWith} value={l.blend} options={blends.map(b => [b, t.blends[b]])} onChange={blend => e.edit(l.id, { blend }, t.blends[blend])} /></div>
          {doc.layers.indexOf(l) > 0 && <label className="check"><input type="checkbox" checked={!!l.clip} onChange={ev => e.edit(l.id, { clip: ev.target.checked }, t.clipTo)} />{t.clipTo}</label>}
          {l.mask && <div className="buttons"><Button text label={t.invertMask} onClick={() => e.invertMask()} /><Button text on={!!l.maskOff} label={t.maskOff} onClick={() => e.edit(l.id, { maskOff: !l.maskOff }, t.maskOff)} /><Button text label={t.removeMask} onClick={() => e.dropMask()} /></div>}
          {l.kind === 'adjust' && <FxControls e={e} fx={l.fx} set={p => e.edit(l.id, { fx: { ...l.fx, ...p } as Fx })} done={() => e.commit(t.fx[l.fx.type])} />}
        </section>}
      </div>
      <footer className="tools">
        <Button icon="plus" label={t.newLayer} onClick={() => e.add(raster(t.layer, new Pixels(doc.w, doc.h), centered(doc)))} />
        <span className="picker" title={t.newFx}><Icon name="fx" /><select aria-label={t.newFx} value="" onChange={ev => { const type = ev.target.value as Fx['type']; e.addFx(structuredClone(defaults[type])) }}><option value="" disabled>{t.newFx}</option>{(Object.keys(defaults) as Fx['type'][]).map(k => <option key={k} value={k}>{t.fx[k]}</option>)}</select></span>
        <Button icon="mask" label={t.addMask} disabled={!!l?.mask} onClick={() => e.mask()} />
        <Button icon="copy" label={t.duplicate} onClick={() => e.duplicate()} />
        <Button icon="merge" label={t.mergeDown} disabled={!l || doc.layers.indexOf(l) < 1} onClick={() => e.mergeDown()} />
        <Button icon="trash" label={t.deleteLayer} onClick={() => e.remove()} />
      </footer>
    </>
  )
}

export function HistoryPanel({ e }: { e: Editor }) {
  return <div className="scroll"><ol className="history">{[t.opened, ...e.steps.map(s => s.label)].map((name, i) => <li key={i}><button type="button" aria-current={i === e.at} className={i > e.at ? 'later' : ''} onClick={() => e.go(i)}>{name}</button></li>)}</ol></div>
}
