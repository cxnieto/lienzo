import { useEffect, useRef, type ReactNode } from 'react'
import { Icon, type IconName } from './icons'

export function Slider({ label, value, min, max, step = 1, zero = 0, onInput, onDone }: { label: string; value: number; min: number; max: number; step?: number; zero?: number; onInput: (v: number) => void; onDone?: () => void }) {
  const at = (v: number) => ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100
  const [a, b] = [at(zero), at(value)].sort((x, y) => x - y)
  const shown = Math.round(value * 100) / 100
  return (
    <label className="slider" onDoubleClick={() => { onInput(zero); onDone?.() }}>
      <span>{label}</span>
      <input type="number" aria-label={label} value={shown} min={min} max={max} step={step} onChange={e => { const v = Number(e.target.value); if (!Number.isNaN(v)) onInput(Math.min(max, Math.max(min, v))) }} onBlur={onDone} onKeyDown={e => { if (e.key === 'Enter') onDone?.() }} onDoubleClick={e => e.stopPropagation()} />
      <input type="range" aria-label={label} style={{ '--a': `${a}%`, '--b': `${b}%` } as React.CSSProperties} min={min} max={max} step={step} value={value} onChange={e => onInput(Number(e.target.value))} onPointerUp={onDone} onKeyUp={onDone} />
    </label>
  )
}

export function Button({ icon, label, on, text, ...rest }: { icon?: IconName; label: string; on?: boolean; text?: boolean } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return <button type="button" title={label} aria-label={label} aria-pressed={on} {...rest} className={`button ${text ? 'worded' : ''} ${rest.className ?? ''}`}>{icon && <Icon name={icon} />}{text && <span>{label}</span>}</button>
}

export const Swatch = ({ label, value, onInput, onDone }: { label: string; value: string; onInput: (v: string) => void; onDone?: () => void }) => {
  const el = useRef<HTMLInputElement>(null)
  const done = useRef(onDone)
  done.current = onDone
  useEffect(() => { const i = el.current!; const f = () => done.current?.(); i.addEventListener('change', f); return () => i.removeEventListener('change', f) }, [])
  return <label className="swatch" title={label}><input ref={el} type="color" aria-label={label} value={value} onInput={e => onInput(e.currentTarget.value)} onChange={() => {}} /></label>
}

export const Select = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) => (
  <select className="select" aria-label={label} title={label} value={value} onChange={e => onChange(e.target.value as T)}>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
)

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current!.showModal() }, [])
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onClose={onClose} onPointerDown={e => { if (e.target === ref.current) ref.current!.close() }}><div className="sheet"><header><h2>{title}</h2><Button icon="close" label="Esc" onClick={() => ref.current!.close()} /></header>{children}</div></dialog>
}
