import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Editor, type Tool } from '../editor'
import { understand } from '../engine/commands'
import { drawn } from '../engine/doc'
import { fonts } from '../engine/draw'
import { writeImage, writeProject, writePsd, type Format } from '../engine/files'
import { Pixels } from '../engine/pixels'
import { forget, keep, load, recents, type Recent } from '../store'
import { language, switchLanguage, t } from '../text'
import { Canvas } from './Canvas'
import { Button, Dialog, Select, Slider, Swatch } from './controls'
import { Icon, Logo } from './icons'
import { AdjustPanel, HistoryPanel, LayersPanel } from './Panels'

const rail: [Tool, string][][] = [
  [['move', 'V'], ['crop', 'C']],
  [['smart', 'O'], ['rect', 'M'], ['oval', 'N'], ['lasso', 'L'], ['wand', 'W']],
  [['heal', 'J'], ['brush', 'B'], ['eraser', 'E'], ['clone', 'S'], ['fill', 'K'], ['gradient', 'G']],
  [['text', 'T'], ['shape', 'U'], ['pick', 'I'], ['hand', 'H']]
]

function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}

const editor = new Editor()
/** Writes wait for each other, and the start page waits for them. */
let writing = Promise.resolve()
const frames: [string, string][] = ([[1, 1], [4, 5], [3, 2], [16, 9], [9, 16]] as const).map(([a, b]) => [String(a / b), `${a}:${b}`])
const sizes = { square: [1080, 1080], story: [1080, 1920], wide: [1280, 720], page: [2480, 3508] } as const

export function App() {
  const e = editor
  useSyncExternalStore(e.subscribe, e.snapshot)
  const [tab, setTab] = useState<'adjust' | 'layers' | 'history'>('adjust')
  const [dialog, setDialog] = useState<'export' | 'size' | 'help' | null>(null)
  const [dropping, setDropping] = useState(false)
  const [side, setSide] = useState(() => window.innerWidth > 860)
  const [status, setStatus] = useState<'saved' | 'notSaved' | ''>('')
  const picker = useRef<HTMLInputElement>(null)
  const asLayer = useRef(false)
  const words = useRef<HTMLTextAreaElement>(null)
  const { doc } = e

  const ask = (layer = false) => { asLayer.current = layer; picker.current!.click() }
  const focusText = () => requestAnimationFrame(() => { words.current?.focus(); words.current?.select() })

  const save = useCallback(async (f: Format | 'psd' | 'lienzo', quality = 0.92, width?: number) => {
    await e.during(t.saving, async () => {
      const d = e.doc!
      const name = `${d.name || 'lienzo'}.${f === 'jpeg' ? 'jpg' : f}`
      const blob = f === 'psd' ? await writePsd(e.renderer, d) : f === 'lienzo' ? await writeProject(d) : await writeImage(e.flat(), f, quality, width)
      download(blob, name)
      e.say(t.downloaded(name))
    })
  }, [e])

  const copyOut = useCallback(async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': writeImage(e.flat(), 'png', 1) })]); e.say(t.copied) } catch (x) { e.say(t.failed((x as Error).message), true) }
  }, [e])

  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (!e.doc || e.busy || document.querySelector('dialog[open]')) return
      const typing = (ev.target as HTMLElement).closest('input:not([type=range]):not([type=checkbox]), textarea, select')
      const k = ev.key.toLowerCase()
      if (ev.key === 'Escape') { if (e.crop) { e.crop = null; e.tool = 'move'; e.tell() } else if (typing) (ev.target as HTMLElement).blur(); else e.none(); return }
      if (typing) return
      const ctrl = ev.ctrlKey || ev.metaKey
      const done = () => ev.preventDefault()
      if (ctrl) {
        if (k === 'z') { done(); return ev.shiftKey ? e.redo() : e.undo() }
        if (k === 'y') { done(); return e.redo() }
        if (k === 'a') { done(); return e.all() }
        if (k === 'd') { done(); return e.none() }
        if (k === 'i' && ev.shiftKey) { done(); return e.invertPick() }
        if (k === 'i') { done(); e.addFx({ type: 'invert' }); return }
        if (k === 'j') { done(); return e.duplicate() }
        if (k === 'e' && ev.shiftKey) { done(); return setDialog('export') }
        if (k === 'e') { done(); return e.mergeDown() }
        if (k === 's') { done(); return void save('lienzo') }
        if (k === 'o') { done(); return ask() }
        if (k === 'c') { done(); return void copyOut() }
        if (k === '0') { done(); return e.fitView() }
        if (k === '1') { done(); return e.zoomTo(1) }
        if (k === '=' || k === '+') { done(); return e.zoomTo(e.view.zoom * 1.25) }
        if (k === '-') { done(); return e.zoomTo(e.view.zoom / 1.25) }
        if (k === 'k') { done(); return document.querySelector<HTMLInputElement>('.ask input')?.focus() }
        return
      }
      if (ev.key === 'Enter' && e.crop) return e.applyCrop()
      if (ev.key === 'Delete' || ev.key === 'Backspace') { done(); return e.clearPicked() }
      if (ev.key === '[' || ev.key === ']') { const s = e.tip.size; e.tip = { ...e.tip, size: Math.max(1, Math.min(1000, Math.round(ev.key === ']' ? s * 1.15 + 1 : s / 1.15 - 0.5))) }; return e.tell() }
      if (ev.key.startsWith('Arrow') && e.tool === 'move' && !(ev.target as HTMLElement).closest('input, [role=tab]')) {
        const l = e.active
        if (l && drawn(l)) { done(); const s = ev.shiftKey ? 10 : 1; return e.place(l.id, { ...l.t, x: l.t.x + (k === 'arrowleft' ? -s : k === 'arrowright' ? s : 0), y: l.t.y + (k === 'arrowup' ? -s : k === 'arrowdown' ? s : 0) }, true) }
      }
      if (k === 'x') { [e.color, e.second] = [e.second, e.color]; return e.tell() }
      if (k === '?') return setDialog('help')
      const found = rail.flat().find(([, l]) => l.toLowerCase() === k)
      if (found && !ev.altKey) pickTool(e, found[0])
    }
    const paste = (ev: ClipboardEvent) => {
      if ((ev.target as HTMLElement).closest('input, textarea')) return
      const files = [...(ev.clipboardData?.files ?? [])].filter(f => f.type.startsWith('image/'))
      if (files.length) { ev.preventDefault(); void e.open(files, true) }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('paste', paste)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('paste', paste) }
  }, [e, save, copyOut])

  // Every finished change is kept on this device: a moment later, or at once when the page is left.
  useEffect(() => {
    e.onLeave = () => {
      const d = e.doc
      if (!d || e.stored === e.changes) return
      const { key, changes } = e
      e.stored = changes
      const work = Promise.all([e.save(), writeImage(e.flat(), 'jpeg', 0.8, Math.min(320, d.w))])
      writing = writing.then(async () => {
        try {
          const [s, thumb] = await work
          await keep(key, { ...s!, at: Date.now(), name: d.name, thumb })
          setStatus('saved')
        } catch (x) { console.error(x); if (e.key === key) e.stored = -1; setStatus('notSaved') }
      })
    }
    const hide = () => { if (document.visibilityState === 'hidden' && !e.busy) e.onLeave() }
    const close = (ev: BeforeUnloadEvent) => { if (e.doc && e.stored !== e.changes) { e.onLeave(); ev.preventDefault() } }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('beforeunload', close)
    // Installed as an app, the files that are opened with it arrive here.
    ;(window as { launchQueue?: { setConsumer: (f: (p: { files: { getFile: () => Promise<File> }[] }) => void) => void } }).launchQueue?.setConsumer(async p => { if (p.files.length) await e.open(await Promise.all(p.files.map(f => f.getFile()))) })
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('beforeunload', close) }
  }, [e])
  useEffect(() => {
    if (!doc || e.stored === e.changes) return
    const wait = () => { if (e.busy) timer = window.setTimeout(wait, 500); else e.onLeave() }
    let timer = window.setTimeout(wait, 1500)
    return () => clearTimeout(timer)
  }, [e, doc && `${e.key} ${e.changes}`])

  useEffect(() => {
    if (!e.note) return
    const id = e.note.id
    const timer = setTimeout(() => { if (e.note?.id === id) { e.note = null; e.tell() } }, 6000)
    return () => clearTimeout(timer)
  }, [e, e.note])

  const drop = (ev: React.DragEvent) => { ev.preventDefault(); setDropping(false); const f = [...ev.dataTransfer.files]; if (f.length) void e.open(f, !!e.doc) }

  return (
    <div className={`app ${doc ? '' : 'home'} ${side ? 'with-side' : ''}`} onDragOver={ev => { if (ev.dataTransfer.types.includes('Files')) { ev.preventDefault(); setDropping(true) } }} onDragLeave={ev => { if (!ev.relatedTarget) setDropping(false) }} onDrop={drop}>
      <input ref={picker} type="file" hidden multiple accept="image/*,.psd,.lienzo" onChange={ev => { const f = [...(ev.target.files ?? [])]; ev.target.value = ''; if (f.length) void e.open(f, asLayer.current) }} />
      {doc && <header className="top">
        <button type="button" className="brand" title={t.start} aria-label={t.start} onClick={() => e.leave()}><Logo /></button>
        <input className="title" aria-label={t.file} value={doc.name} onChange={ev => e.rename(ev.target.value)} />
        <span className="status">{status && t[status]}</span>
        <span className="gap" />
        <Button icon="undo" label={`${t.undo} (Ctrl+Z)`} disabled={!e.at} onClick={e.undo} />
        <Button icon="redo" label={`${t.redo} (Ctrl+Y)`} disabled={e.at === e.steps.length} onClick={e.redo} />
        <Button icon="compare" label={t.compare} on={e.comparing} onPointerDown={() => { e.comparing = true; e.tell() }} onPointerUp={() => { e.comparing = false; e.tell() }} onPointerLeave={() => { if (e.comparing) { e.comparing = false; e.tell() } }} onKeyDown={ev => { if (ev.key === ' ' && !ev.repeat) { e.comparing = !e.comparing; e.tell() } }} />
        <Menu e={e} ask={ask} save={save} copyOut={copyOut} setDialog={setDialog} />
        <Button icon="panels" label={t.panels} on={side} onClick={() => setSide(s => !s)} />
        <button type="button" className="primary" onClick={() => setDialog('export')}>{t.exportIt}</button>
      </header>}
      {doc && <nav className="rail" inert={!!e.busy} aria-label={t.file}>{rail.map((group, i) => <div key={i}>{group.map(([id, k]) => <Button key={id} icon={id} label={`${t.tools[id]} (${k})`} on={e.tool === id} onClick={() => pickTool(e, id)} />)}</div>)}<Colors e={e} /></nav>}
      <main>
        {doc && <Options e={e} words={words} />}
        <Canvas e={e} onText={focusText} />
        {!doc && <Home e={e} ask={() => ask()} />}
        {doc && <Ask e={e} save={save} />}
        {doc && <div className="zoom"><Button text label={`${Math.round((e.view.zoom / e.view.ratio) * 100)} %`} title={t.fit} onClick={() => e.fitView()} /></div>}
        {e.busy && <div className="busy" role="status"><i />{e.busy}</div>}
        <div aria-live="polite">{e.note && <p className={`note ${e.note.bad ? 'bad' : ''}`} key={e.note.id}>{e.note.text}</p>}</div>
      </main>
      {doc && side && <aside inert={!!e.busy}>
        <div className="tabs" role="tablist">{(['adjust', 'layers', 'history'] as const).map(x => <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{t[`${x}Tab`]}</button>)}</div>
        {tab === 'adjust' ? <AdjustPanel e={e} /> : tab === 'layers' ? <LayersPanel e={e} /> : <HistoryPanel e={e} />}
      </aside>}
      {dropping && <div className="dropping">{t.dropHere}</div>}
      {dialog === 'export' && <Export e={e} save={save} onClose={() => setDialog(null)} />}
      {dialog === 'size' && <SizeDialog e={e} onClose={() => setDialog(null)} />}
      {dialog === 'help' && <Help onClose={() => setDialog(null)} />}
    </div>
  )
}

function pickTool(e: Editor, tool: Tool) {
  if (e.tool === 'crop' && tool !== 'crop') e.crop = null
  if (e.onMask && !['brush', 'eraser', 'move', 'hand'].includes(tool)) e.editMask(false)
  if (tool === 'crop') return e.startCrop()
  e.tool = tool
  e.tell()
}

function Colors({ e }: { e: Editor }) {
  return <div className="colors"><Swatch label={t.color} value={e.color} onInput={v => { e.color = v; e.tell() }} /><Swatch label={t.second} value={e.second} onInput={v => { e.second = v; e.tell() }} /><Button icon="swap" label={`${t.swap} (X)`} onClick={() => { [e.color, e.second] = [e.second, e.color]; e.tell() }} /></div>
}

function Options({ e, words }: { e: Editor; words: React.RefObject<HTMLTextAreaElement | null> }) {
  const { tool } = e
  const l = e.active
  const set = (patch: Partial<typeof e.tip>) => { e.tip = { ...e.tip, ...patch }; e.tell() }
  const paints = ['brush', 'eraser', 'heal', 'clone'].includes(tool)
  const selects = ['rect', 'oval', 'lasso', 'wand', 'smart'].includes(tool)
  const text = l?.kind === 'text' && (tool === 'text' || tool === 'move') ? l : null
  const shape = l?.kind === 'shape' && (tool === 'shape' || tool === 'move') ? l : null
  const edit = (p: object, label?: string) => e.edit(l!.id, p, label)
  return (
    <div className="options">
      {tool === 'crop' && e.crop && <>
        <Select label={t.ratio} value={String(e.crop.ratio)} options={[['0', t.free] as [string, string], [String(e.doc!.w / e.doc!.h), t.original] as [string, string], ...frames.filter(([r]) => r !== String(e.doc!.w / e.doc!.h))]} onChange={v => { const a = e.crop!.angle; e.startCrop(Number(v)); if (a) e.straighten(a) }} />
        <Slider label={t.straighten} value={e.crop.angle} min={-45} max={45} step={0.5} onInput={v => e.straighten(v)} />
        <Button text label={t.cancel} onClick={() => { e.crop = null; e.tool = 'move'; e.tell() }} /><button type="button" className="primary" onClick={() => e.applyCrop()}>{t.apply}</button>
      </>}
      {paints && <>
        <Slider label={t.size} value={e.tip.size} min={1} max={400} zero={40} onInput={size => set({ size })} />
        {tool !== 'heal' && <><Slider label={t.hardness} value={e.tip.hard * 100} min={0} max={100} zero={70} onInput={v => set({ hard: v / 100 })} /><Slider label={t.opacity} value={e.tip.opacity * 100} min={1} max={100} zero={100} onInput={v => set({ opacity: v / 100 })} /></>}
      </>}
      {selects && <div className="segments">{(['new', 'add', 'cut'] as const).map((k, i) => <button key={k} type="button" aria-pressed={e.how === k} onClick={() => { e.how = k; e.tell() }}>{[t.joinNew, t.joinAdd, t.joinCut][i]}</button>)}</div>}
      {(tool === 'wand' || tool === 'fill') && <><Slider label={t.tolerance} value={e.tolerance} min={0} max={160} zero={32} onInput={v => { e.tolerance = v; e.tell() }} /><label className="check"><input type="checkbox" checked={e.touching} onChange={ev => { e.touching = ev.target.checked; e.tell() }} />{t.touching}</label></>}
      {selects && !e.picked && <Button text icon="auto" label={t.selectSubject} onClick={() => void e.pickSubject()} />}
      {tool === 'move' && !text && !shape && !e.picked && <Button text icon="auto" label={t.removeBackground} onClick={() => void e.cutout()} />}
      {tool === 'shape' && !shape && <div className="segments">{(['rect', 'ellipse', 'line'] as const).map(k => <button key={k} type="button" aria-pressed={e.shape === k} onClick={() => { e.shape = k; e.tell() }}>{t.shapes[k]}</button>)}</div>}
      {text && <>
        <textarea ref={words} rows={1} aria-label={t.tools.text} value={text.text} onChange={ev => edit({ text: ev.target.value, name: ev.target.value.split('\n')[0].slice(0, 30) || t.tools.text })} onBlur={() => e.commit(t.tools.text)} />
        <Select label={t.font} value={text.font} options={fonts.map(f => [f, f])} onChange={font => void document.fonts.load(`${text.bold ? 700 : 400} 20px "${font}${font === 'Anton' ? '' : ' Variable'}"`).then(() => edit({ font }, t.font))} />
        <Slider label={t.size} value={text.size} min={8} max={Math.max(400, Math.round(e.doc!.h / 2))} zero={60} onInput={size => edit({ size })} onDone={() => e.commit(t.size)} />
        <Swatch label={t.color} value={text.color} onInput={color => edit({ color })} onDone={() => e.commit(t.color)} />
        <Button text label="B" title={t.bold} on={text.bold} onClick={() => edit({ bold: !text.bold }, t.bold)} />
        {(['left', 'center', 'right'] as const).map(a => <Button key={a} icon={a} label={`${t.align}: ${t[a]}`} on={text.align === a} onClick={() => edit({ align: a }, t.align)} />)}
        <Slider label={t.spacing} value={text.spacing} min={-20} max={80} onInput={spacing => edit({ spacing })} onDone={() => e.commit(t.spacing)} />
      </>}
      {shape && <>
        {shape.shape !== 'line' && <Swatch label={t.fillColor} value={shape.fill || '#ffffff'} onInput={fill => edit({ fill })} onDone={() => e.commit(t.fillColor)} />}
        <Swatch label={t.strokeColor} value={shape.stroke} onInput={stroke => edit({ stroke })} onDone={() => e.commit(t.strokeColor)} />
        <Slider label={t.strokeWidth} value={shape.strokeWidth} min={0} max={80} onInput={strokeWidth => edit({ strokeWidth })} onDone={() => e.commit(t.strokeWidth)} />
        {shape.shape === 'rect' && <Slider label={t.radius} value={shape.radius} min={0} max={Math.round(Math.min(shape.w, shape.h) / 2)} onInput={radius => edit({ radius })} onDone={() => e.commit(t.radius)} />}
      </>}
      {e.picked && tool !== 'crop' && <div className="picked" role="group" aria-label={t.selectionBar}>
        <Button text icon="heal" label={t.removeObject} onClick={() => void e.healPicked()} />
        <Button text label={t.clear} onClick={() => e.clearPicked()} />
        <Button text label={t.cutSelection} onClick={() => { const l = e.active; if (l && drawn(l)) { const m = e.picked; e.duplicate(); e.picked = m; e.active!.mask = undefined; e.mask('selection'); e.editMask(false) } }} />
        <Button text label={t.fill} onClick={() => e.pour(Pixels.mask(e.doc!.w, e.doc!.h, 255), e.color, t.fill)} />
        <Button text label={t.feather} onClick={() => e.feather(6)} />
        <Button text label={t.grow} onClick={() => e.growPick(4)} /><Button text label={t.shrink} onClick={() => e.growPick(-4)} />
        <Button text label={t.invertSelection} onClick={() => e.invertPick()} />
        <Button text label={t.deselect} onClick={() => e.none()} />
      </div>}
      {e.onMask ? <p className="hint">{t.maskHint} <button type="button" className="quiet" onClick={() => e.editMask(false)}>{t.done}</button></p> : !text && !shape && !e.picked && <p className="hint">{t.hints[tool]}</p>}
    </div>
  )
}

function Ask({ e, save }: { e: Editor; save: (f: Format | 'psd') => Promise<void> }) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const go = async (words: string) => {
    const { actions, unknown } = understand(words)
    if (!actions.length) return e.say(t.notUnderstood(words), true)
    setText('')
    setOpen(false)
    const before = e.note
    await e.run(actions, save)
    if (unknown.length) e.say(t.partly(unknown.join(', ')))
    else if (e.note === before) e.say(t.doneNote)
  }
  return (
    <form className="ask" onSubmit={ev => { ev.preventDefault(); if (text.trim()) void go(text) }} onFocus={() => setOpen(true)} onBlur={ev => { if (!ev.currentTarget.contains(ev.relatedTarget)) setOpen(false) }}>
      {open && !text && <div className="examples">{t.examples.map(x => <button key={x} type="button" onClick={() => void go(x)}>{x}</button>)}</div>}
      <input aria-label={t.askLabel} placeholder={t.ask} value={text} disabled={!!e.busy} onChange={ev => setText(ev.target.value)} />
      <button type="submit" className="send" aria-label={t.send} disabled={!text.trim() || !!e.busy}><Icon name="send" /></button>
    </form>
  )
}

function Menu({ e, ask, save, copyOut, setDialog }: { e: Editor; ask: (layer?: boolean) => void; save: (f: 'psd' | 'lienzo') => Promise<void>; copyOut: () => void; setDialog: (d: 'size' | 'help') => void }) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => { const close = (ev: Event) => { if (!ref.current?.contains(ev.target as Node)) ref.current?.removeAttribute('open') }; window.addEventListener('pointerdown', close); return () => window.removeEventListener('pointerdown', close) }, [])
  const item = (label: string, f: () => void, k?: string) => <button type="button" onClick={() => { ref.current!.removeAttribute('open'); f() }}><span>{label}</span>{k && <kbd>{k}</kbd>}</button>
  return (
    <details className="menu" ref={ref} onKeyDown={ev => { if (ev.key === 'Escape') ref.current!.removeAttribute('open') }}>
      <summary title={t.file} aria-label={t.file}><Icon name="file" /></summary>
      <div>
        {item(t.open, () => ask(), 'Ctrl+O')}{item(t.addImage, () => ask(true))}{item(t.saveProject, () => void save('lienzo'), 'Ctrl+S')}{item(t.copyImage, copyOut, 'Ctrl+C')}<hr />
        {item(t.resize, () => setDialog('size'))}{item(t.rotateLeft, () => e.rotate(-90))}{item(t.rotateRight, () => e.rotate(90))}{item(t.flipX, () => e.flip('x'))}{item(t.flipY, () => e.flip('y'))}{item(t.flatten, () => e.flatten())}<hr />
        {item(t.help, () => setDialog('help'), '?')}{item(t.language, switchLanguage)}
      </div>
    </details>
  )
}

const weight = (n: number) => (n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`)

function Export({ e, save, onClose }: { e: Editor; save: (f: Format | 'psd' | 'lienzo', q?: number, w?: number) => Promise<void>; onClose: () => void }) {
  const doc = e.doc!
  const flat = useRef(e.flat())
  const [format, setFormat] = useState<Format | 'psd' | 'lienzo'>(() => { const { data } = flat.current; for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return 'png'; return 'jpeg' })
  const [quality, setQuality] = useState(90)
  const [width, setWidth] = useState(doc.w)
  const [made, setMade] = useState<{ url: string; size: number } | null>(null)
  const plain = format !== 'psd' && format !== 'lienzo'
  useEffect(() => {
    if (!plain) return setMade(null)
    let url = ''
    let gone = false
    const timer = setTimeout(async () => { const b = await writeImage(flat.current, format, quality / 100, Math.max(1, width)); if (gone) return; url = URL.createObjectURL(b); setMade({ url, size: b.size }) }, 200)
    return () => { gone = true; clearTimeout(timer); if (url) URL.revokeObjectURL(url) }
  }, [format, quality, width, plain])
  return (
    <Dialog title={t.exportIt} onClose={onClose} wide>
      <div className="export">
        <div className="view">{made ? <img src={made.url} alt="" /> : <Icon name="copy" />}</div>
        <div className="fields">
          <div className="segments tall">{([['jpeg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP'], ['psd', 'Photoshop'], ['lienzo', 'Lienzo']] as const).map(([v, n]) => <button key={v} type="button" aria-pressed={format === v} onClick={() => setFormat(v)}>{n}</button>)}</div>
          {(format === 'jpeg' || format === 'webp') && <Slider label={t.quality} value={quality} min={10} max={100} zero={90} onInput={setQuality} />}
          {plain && <><Slider label={t.width} value={width} min={16} max={doc.w} zero={doc.w} onInput={v => setWidth(Math.round(v))} /><p>{width} × {Math.max(1, Math.round((doc.h * width) / doc.w))} px{made && `, ${weight(made.size)}`}</p></>}
          <button type="button" className="primary" onClick={() => { onClose(); void save(format, quality / 100, width) }}>{t.download}</button>
        </div>
      </div>
    </Dialog>
  )
}

function SizeDialog({ e, onClose }: { e: Editor; onClose: () => void }) {
  const doc = e.doc!
  const [mode, setMode] = useState<'image' | 'canvas'>('image')
  const [w, setW] = useState(doc.w)
  const [h, setH] = useState(doc.h)
  const [color, setColor] = useState<string | null>(null)
  const max = e.renderer.limit
  const limit = (n: number) => Math.max(1, Math.min(max, Math.round(n) || 1))
  return (
    <Dialog title={t.resize} onClose={onClose}>
      <form className="fields" onSubmit={ev => { ev.preventDefault(); onClose(); if (mode === 'image') e.resize(w); else e.extend(w, h, color) }}>
        <div className="segments"><button type="button" aria-pressed={mode === 'image'} onClick={() => { setMode('image'); setH(limit((w * doc.h) / doc.w)) }}>{t.image}</button><button type="button" aria-pressed={mode === 'canvas'} onClick={() => setMode('canvas')}>{t.canvasSize}</button></div>
        <div className="pair"><label>{t.width}<input type="number" min={1} max={max} value={w} onChange={ev => { const v = Number(ev.target.value); setW(v); if (mode === 'image') setH(limit((v * doc.h) / doc.w)) }} /></label><label>{t.height}<input type="number" min={1} max={max} value={h} onChange={ev => { const v = Number(ev.target.value); setH(v); if (mode === 'image') setW(limit((v * doc.w) / doc.h)) }} /></label></div>
        {mode === 'canvas' && <div className="row"><label className="check"><input type="checkbox" checked={color === null} onChange={ev => setColor(ev.target.checked ? null : '#ffffff')} />{t.transparent}</label>{color !== null && <Swatch label={t.color} value={color} onInput={setColor} />}</div>}
        <button type="submit" className="primary" disabled={!(w >= 1 && h >= 1 && w <= max && h <= max)}>{t.apply}</button>
      </form>
    </Dialog>
  )
}

function Help({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [...rail.flat().map(([id, k]): [string, string] => [k, t.tools[id]]), ['Ctrl+Z', t.undo], ['Ctrl+Y', t.redo], ['Ctrl+J', t.duplicate], ['Ctrl+E', t.mergeDown], ['Ctrl+D', t.deselect], ['Ctrl+Shift+I', t.invertSelection], ['Ctrl+0', t.fit], ['Ctrl+K', t.askLabel], ['[ ]', t.size], ['X', t.swap], ['Ctrl+S', t.saveProject], ['Ctrl+Shift+E', t.exportIt]]
  return <Dialog title={t.help} onClose={onClose} wide><dl className="keys">{rows.map(([k, n]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{n}</dd></div>)}</dl></Dialog>
}

function Home({ e, ask }: { e: Editor; ask: () => void }) {
  const [works, setWorks] = useState<(Recent & { url: string })[]>([])
  const urls = useRef<string[]>([])
  const read = useCallback(async () => {
    await writing
    const list = await recents().catch(() => [])
    for (const u of urls.current) URL.revokeObjectURL(u)
    const shown = list.map(r => ({ ...r, url: r.thumb ? URL.createObjectURL(r.thumb) : '' }))
    urls.current = shown.map(r => r.url).filter(Boolean)
    setWorks(shown)
  }, [])
  useEffect(() => { void read(); return () => { for (const u of urls.current) URL.revokeObjectURL(u) } }, [read])
  const again = (r: Recent) => void e.restore(r.key, () => load(r.key))
  const [latest, ...older] = works
  const sample = async (name: string, file: string) => { const b = await (await fetch(`samples/${file}`)).blob(); await e.open([new File([b], `${name}.${file.split('.').pop()}`, { type: b.type })]) }
  return (
    <div className="start">
      <header><Logo /><strong>Lienzo</strong><button type="button" className="quiet" onClick={switchLanguage} lang={language === 'es' ? 'en' : 'es'}>{t.language}</button></header>
      <section className="open">
        <h1>{t.tagline}</h1>
        <p>{t.lead}</p>
        <button type="button" className="primary big" onClick={ask}>{t.openPhoto}</button>
        <p className="small">{t.orDrop}</p>
      </section>
      <section className="ways">
        {latest && <button type="button" className="last" onClick={() => again(latest)}>{latest.url && <img src={latest.url} alt="" />}<span><b>{t.continueLast}</b>{latest.name}</span></button>}
        {older.length > 0 && <div><h2>{t.recents}</h2><ul className="works">{older.map(r => <li key={r.key}><button type="button" onClick={() => again(r)}>{r.url && <img src={r.url} alt="" />}<span>{r.name}</span></button><Button icon="close" label={t.forgetWork(r.name)} onClick={() => { if (confirm(t.sureWork(r.name))) void forget(r.key).then(read) }} /></li>)}</ul></div>}
        <div><h2>{t.trySample}</h2><div className="samples">{([['cat', 'cat.jpg'], ['coffee', 'coffee.jpg'], ['game', 'moplight.webp']] as const).map(([k, f]) => <button key={k} type="button" onClick={() => void sample(t.samples[k], f)}><img src={`samples/${f}`} alt="" />{t.samples[k]}</button>)}</div></div>
        <div><h2>{t.blank}</h2><div className="sizes">{(Object.keys(sizes) as (keyof typeof sizes)[]).map(k => <button key={k} type="button" onClick={() => e.blank(...(sizes[k] as unknown as [number, number]), '#ffffff')}><i style={{ aspectRatio: sizes[k].join('/') }} />{t.sizes[k]}<small>{sizes[k].join(' × ')}</small></button>)}</div></div>
      </section>
    </div>
  )
}
if (import.meta.env.MODE !== 'production' || location.hash === '#test') Object.assign(window, { editor })
