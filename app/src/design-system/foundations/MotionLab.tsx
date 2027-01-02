import { Button } from '../components/actions/Button/Button.tsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Spinner } from '../components/feedback/Spinner/Spinner.tsx'
import { Menu } from '../overlays/Menu/Menu.tsx'
import { usePopover } from '../overlays/Popover/Popover.tsx'
import { isViaKey, reduced } from '../overlays/modality.ts'
import { SegmentedControl } from '../components/navigation/SegmentedControl/SegmentedControl.tsx'
import { useFlip } from '../hooks/useFlip.ts'
import { Collapse } from '../components/disclosure/Collapse/Collapse.tsx'
import { ShimmerSheen } from './Shimmer.tsx'
import { Icon } from '../icons/Icon.tsx'
import '../overlays/Dialog/Dialog.css'
import '../overlays/Tooltip/Tooltip.css'
import { useDelayedPending } from '../hooks/useDelayedPending.ts'
import { curves, durations, curveNames, durationNames, milliseconds, useTokenValues } from '../docs/tokenValues.ts'
import './MotionLab.css'

const scale = durations.filter(([token]) => token.startsWith('--duration-'))

export interface MotionPattern {
  name: string
  use: string
  demo: string
}

type TokenValues = Record<string, string>

type Timed = (el: Element | null | undefined) => void

interface LabRow {
  id: string
  title: string
}

export const PATTERNS: MotionPattern[] = [
  { name: 'Pop', use: 'Popover and menu', demo: 'popover' },
  { name: 'Zoom', use: 'Dialog', demo: 'dialog' },
  { name: 'Tip', use: 'Tooltip', demo: 'tooltip' },
  { name: 'Enter', use: 'An item that arrived after the view opened', demo: 'arrived' },
  { name: 'Fade in', use: 'A part that appears in place', demo: 'fade-in' },
  { name: 'Pop in', use: 'A small mark that appears', demo: 'pop-in' },
  { name: 'Shimmer', use: 'Live status text', demo: 'shimmer' },
  { name: 'Collapse', use: 'Disclosure, content eases in', demo: 'collapse' },
]

function CurvePlot({ value }: { value: string | undefined }) {
  const points = value?.match(/^cubic-bezier\((.+)\)$/)?.[1]!.split(',').map(Number)
  if (!points) return <span className="mlab-plot" />
  const [x1, y1, x2, y2] = points as [number, number, number, number]
  const p = (x: number, y: number) => `${4 + x * 40} ${44 - y * 40}`
  return (
    <svg className="mlab-plot" viewBox="0 0 48 48" aria-hidden="true">
      <path className="mlab-plot-grid" d="M4 44H44V4" />
      <path className="mlab-plot-handle" d={`M${p(0, 0)}L${p(x1, y1)}M${p(1, 1)}L${p(x2, y2)}`} />
      <path className="mlab-plot-curve" d={`M${p(0, 0)}C${p(x1, y1)} ${p(x2, y2)} ${p(1, 1)}`} />
    </svg>
  )
}

export function CurveRacers() {
  const values = useTokenValues(curveNames)
  const [ms, setMs] = useState(600)
  const [done, setDone] = useState(false)
  return (
    <section className="mlab-section" aria-label="Easing curves">
      <header className="mlab-head">
        <h3>Easing curves</h3>
        <div className="mlab-controls">
          <label className="mlab-speed">
            <span>{ms}ms</span>
            <input type="range" min="150" max="1500" step="50" value={ms} onChange={e => setMs(+e.target.value)} aria-label="Race duration" />
          </label>
          <Button onClick={() => setDone(d => !d)}>{done ? 'Race back' : 'Race'}</Button>
        </div>
      </header>
      <div className="mlab-racers" data-done={done || undefined}>
        {curves.map(([token, use]) => (
          <div key={token} className="mlab-racer">
            <CurvePlot value={values[token]} />
            <div className="mlab-racer-meta">
              <strong>{token}</strong>
              <code>{values[token]}</code>
              <small>{use}</small>
            </div>
            <div className="mlab-track">
              <div className="mlab-runner" style={{ transitionDuration: ms + 'ms', transitionTimingFunction: 'var(' + token + ')' }}><span className="mlab-dot" /></div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export function DurationScale() {
  const [run, setRun] = useState<Record<string, boolean>>({})
  const values = useTokenValues(durationNames)
  const allOn = scale.every(([token]) => run[token])
  const playAll = () => {
    setRun({})
    requestAnimationFrame(() => requestAnimationFrame(() => setRun(Object.fromEntries(scale.map(([token]) => [token, true])))))
  }
  const toggle = (name: string) => setRun(r => ({ ...r, [name]: !r[name] }))
  return (
    <section className="mlab-section" aria-label="Durations">
      <header className="mlab-head">
        <h3>Durations</h3>
        <Button onClick={playAll} data-done={allOn || undefined}>Play all</Button>
      </header>
      <div className="mlab-durations">
        {scale.map(([token, use]) => (
          <button key={token} className="mlab-duration" aria-pressed={!!run[token]} onClick={() => toggle(token)} data-on={run[token] || undefined}>
            <span className="mlab-duration-name"><strong>{values[token] && milliseconds(values[token]) + 'ms'}</strong> {token.slice('--duration-'.length)}</span>
            <span className="mlab-bar"><span className="mlab-fill" style={{ transitionDuration: 'var(' + token + ')' }} /></span>
            <small>{use}</small>
          </button>
        ))}
      </div>
    </section>
  )
}

function timingOf(el: Element, curves: TokenValues) {
  const cs = getComputedStyle(el)
  const first = (list: string) => list.split(/,(?![^(]*\))/)[0]!.trim()
  const animated = first(cs.animationName) !== 'none'
  const seconds = parseFloat(first(animated ? cs.animationDuration : cs.transitionDuration))
  const easing = first(animated ? cs.animationTimingFunction : cs.transitionTimingFunction)
  const numbers = (s: string) => (s.match(/-?\d*\.?\d+/g) || []).map(Number).join()
  const token = Object.keys(curves).find(name => curves[name] && numbers(curves[name]!) === numbers(easing) && curves[name]!.split('(')[0] === easing.split('(')[0])
  const loops = animated && first(cs.animationIterationCount) === 'infinite'
  return Math.round(seconds * 1000) + 'ms ' + (token || easing) + (loops ? ', loops' : '')
}

function CollapseDemo({ timed }: { timed: Timed }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setOpen(true)))
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <span className="mlab-demo-collapse" ref={el => timed(el?.querySelector('.collapse'))}>
      <Icon name="chevronDown" className={'chev' + (open ? '' : ' shut')} />
      <Collapse open={open}><span className="mlab-demo-lines"><span className="mlab-demo-line" /><span className="mlab-demo-line short" /></span></Collapse>
    </span>
  )
}

function PatternDemo({ demo, timed }: { demo: string; timed: Timed }) {
  if (demo === 'collapse') return <CollapseDemo timed={timed} />
  if (demo === 'shimmer') return <span className="mlab-demo-text shimmer" ref={el => timed(el?.querySelector('.shimmer-sheen'))}>Legan is thinking…<ShimmerSheen text="Legan is thinking…" /></span>
  if (demo === 'tooltip') return <span ref={timed} className="tooltip">Copy link</span>
  if (demo === 'popover' || demo === 'dialog') return <span ref={timed} className={demo + ' mlab-demo-surface'}><span className="mlab-demo-line" /><span className="mlab-demo-line short" /></span>
  return <span ref={timed} className={'mlab-demo-card ' + demo} />
}

function PatternCard({ pattern, curves }: { pattern: MotionPattern; curves: TokenValues }) {
  const [plays, setPlays] = useState(0)
  const [timing, setTiming] = useState('')
  const target = useRef<Element | null>(null)
  useLayoutEffect(() => {
    if (target.current) setTiming(timingOf(target.current, curves))
  }, [curves])
  return (
    <button className="mlab-card" data-plays={plays} onClick={() => setPlays(n => n + 1)}>
      <span className="sr-only">Replay </span>
      <span className="mlab-stage" aria-hidden="true"><PatternDemo key={plays} demo={pattern.demo} timed={el => { if (el) target.current = el }} /></span>
      <span className="mlab-card-meta"><strong>{pattern.name}</strong><small>{pattern.use}</small><code>{timing}</code></span>
    </button>
  )
}

export function KeyframeCards() {
  const curves = useTokenValues(curveNames)
  return (
    <section className="mlab-section" aria-label="Keyframe patterns">
      <header className="mlab-head"><h3>Keyframes</h3></header>
      <div className="mlab-cards">
        {PATTERNS.map(p => <PatternCard key={p.name} pattern={p} curves={curves} />)}
      </div>
    </section>
  )
}

export function PointerVsKeyboard() {
  const menu = usePopover()
  const [choice, choose] = useState('List')
  const [source, setSource] = useState('')
  const toggle = () => {
    if (!menu.open) setSource(isViaKey() ? 'Keyboard' : 'Pointer')
    menu.toggle()
  }
  return (
    <section className="mlab-section" aria-label="Pointer and keyboard">
      <header className="mlab-head"><h3>Pointer and keyboard</h3></header>
      <div className="mlab-pk">
        <Button ref={menu.ref} onClick={toggle} aria-haspopup="menu" aria-expanded={menu.open}>Open menu</Button>
        {menu.open && (
          <Menu anchor={menu.anchor} onClose={menu.close} label="View"
            items={['List', 'Board', 'Timeline'].map(label => ({
              label, checked: choice === label, radio: true, onSelect: () => choose(label),
            }))} />
        )}
        <output className="mlab-pk-log">
          {menu.open ? source + (source === 'Keyboard' || reduced() ? ', instant' : ', animated') : choice + ' view'}
        </output>
      </div>
    </section>
  )
}

export function LinearTechniques() {
  const [view, setView] = useState('list')
  const [rows, setRows] = useState<LabRow[]>([
    { id: 'ADV-1', title: 'Draft the client tax alert' },
    { id: 'ADV-82', title: 'Review the client FAQ' },
    { id: 'ADV-84', title: 'Clean up the client mailing list' },
    { id: 'FIN-32', title: 'Follow up on invoice 1042' },
  ])
  const seq = useRef(95)
  const listRef = useRef<HTMLDivElement>(null)
  useFlip(listRef, [rows.map(r => r.id).join(',')], { insertAnimation: true, exit: true })

  const [busy, setBusy] = useState(false)
  const [elapsed, setElapsed] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const showLoader = useDelayedPending(busy, { delay: 100, minDuration: 500 })
  const simulate = (ms: number) => {
    setBusy(true)
    setElapsed(null)
    timer.current = setTimeout(() => {
      setBusy(false)
      setElapsed(ms)
    }, ms)
  }

  const insertRow = () => {
    const n = seq.current++
    setRows(r => [{ id: `ADV-${n}`, title: `Draft newsletter ${n}` }, ...r.slice(0, 4)])
  }
  const shuffleRows = () => setRows(r => [...r.slice(1), r[0]!])
  const removeRow = () => setRows(r => r.filter((_, i) => i !== 1))

  return (
    <section className="mlab-section" aria-label="Component motion">
      <header className="mlab-head"><h3>Component motion</h3></header>
      <div className="mlab-tech-grid">
        <div className="mlab-tech">
          <div className="mlab-tech-head">
            <strong>List order</strong>
            <div className="mlab-tech-acts">
              <Button size="sm" onClick={insertRow}>Insert row</Button>
              <Button size="sm" onClick={shuffleRows}>Move first to last</Button>
              <Button size="sm" onClick={removeRow} disabled={rows.length < 2}>Remove second</Button>
            </div>
          </div>
          <div ref={listRef} className="mlab-flip-list">
            {rows.map(r => (
              <div key={r.id} data-flip-key={r.id} className="mlab-flip-row">
                <code>{r.id}</code>
                <span>{r.title}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="mlab-tech">
          <div className="mlab-tech-head">
            <strong>Tabs and loading</strong>
          </div>
          <div className="mlab-tech-stack">
            <SegmentedControl label="View mode" options={[{ id: 'list', label: 'List' }, { id: 'board', label: 'Board' }, { id: 'timeline', label: 'Timeline' }]} value={view} onChange={setView} />
            <div className="mlab-tech-acts">
              {[60, 240].map(ms => (
                <Button key={ms} size="sm" disabled={busy || showLoader} onClick={() => simulate(ms)}>Load in {ms}ms</Button>
              ))}
            </div>
            <output className="mlab-pk-log">
              {showLoader ? <><Spinner size="sm" />Loading…</> : elapsed ? `Loaded in ${elapsed}ms` : 'Ready'}
            </output>
          </div>
        </div>
      </div>
    </section>
  )
}

export function MotionLab() {
  return (
    <div className="mlab">
      <CurveRacers />
      <DurationScale />
      <KeyframeCards />
      <LinearTechniques />
      <PointerVsKeyboard />
    </div>
  )
}
