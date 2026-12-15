import { useRef, useState } from 'react'
import { SegmentedControl } from '../components/navigation/SegmentedControl/SegmentedControl.jsx'
import { useFlip } from '../hooks/useFlip.js'
import { useDelayedPending } from '../hooks/useDelayedPending.js'
import './MotionLab.css'

// Linear's motion system, measured from linear.app (Dec 2026), as something you can play with.
// Curves and durations are literal here until tokens.css carries them.
export const CURVES = [
  { name: 'ease-out', bezier: [0.23, 1, 0.32, 1], use: 'Popovers, entrances, press' },
  { name: 'ease-quad-out', bezier: [0.25, 0.46, 0.45, 0.94], use: 'Hover, fade, micro-interactions. Linear\'s most used' },
  { name: 'ease-quart-out', bezier: [0.165, 0.84, 0.44, 1], use: 'Crisp card and menu settle' },
  { name: 'ease-expo-out', bezier: [0.16, 1, 0.3, 1], use: 'Command palette and modal entrance' },
  { name: 'ease-cubic-in-out', bezier: [0.65, 0, 0.35, 1], use: 'Toggle, tab glide, board reorder' },
  { name: 'ease-drawer', bezier: [0.32, 0.72, 0, 1], use: 'Sidebar peek and drawers' },
  { name: 'ease-spring-gentle', bezier: [0.43, 0.07, 0.59, 0.94], use: 'Smooth sheet settle' },
]

export const DURATIONS = [
  { name: 'instant', ms: 80, use: 'Button and row color' },
  { name: 'fast', ms: 100, use: 'Opacity, small fades' },
  { name: 'base', ms: 150, use: 'Hover backgrounds, popovers' },
  { name: 'medium', ms: 200, use: 'Dialogs, toasts' },
  { name: 'slow', ms: 250, use: 'Larger moves, settle' },
  { name: 'drawer', ms: 320, use: 'Sidebars and drawers' },
]

// keyframe patterns: the class plays the animation, ms and curve are what Linear ships
export const PATTERNS = [
  { name: 'Pop', use: 'Popover, menu', cls: 'mlab-k-pop', timing: '150ms ease-out' },
  { name: 'Zoom', use: 'Dialog', cls: 'mlab-k-zoom', timing: '200ms ease-expo-out' },
  { name: 'Rise', use: 'Toast', cls: 'mlab-k-rise', timing: '200ms ease-out' },
  { name: 'Tip', use: 'Tooltip', cls: 'mlab-k-tip', timing: '125ms ease-out' },
  { name: 'Shimmer', use: 'Loading text', cls: 'mlab-k-shimmer', timing: '1.6s linear, loops' },
  { name: 'Pulse', use: 'Agent and Work activity', cls: 'mlab-k-pulse', timing: '3.2s ease-out, loops' },
  { name: 'Highlight flash', use: 'New or focused row', cls: 'mlab-k-flash', timing: '1s ease-quad-out' },
  { name: 'Collapse', use: 'Disclosure, then unclip', cls: 'mlab-k-collapse', timing: '220ms ease-out' },
]

export const cubic = b => `cubic-bezier(${b.join(', ')})`

// the curve drawn on a 0..1 square, y up, with the control-point handles
function CurvePlot({ bezier: [x1, y1, x2, y2] }) {
  const p = (x, y) => `${4 + x * 40} ${44 - y * 40}`
  return (
    <svg className="mlab-plot" viewBox="0 0 48 48" aria-hidden="true">
      <path className="mlab-plot-grid" d="M4 44H44V4" />
      <path className="mlab-plot-handle" d={`M${p(0, 0)}L${p(x1, y1)}M${p(1, 1)}L${p(x2, y2)}`} />
      <path className="mlab-plot-curve" d={`M${p(0, 0)}C${p(x1, y1)} ${p(x2, y2)} ${p(1, 1)}`} />
    </svg>
  )
}

export function CurveRacers() {
  const [ms, setMs] = useState(600)
  const [done, setDone] = useState(false)
  return (
    <section className="mlab-section" aria-label="Easing curves">
      <header className="mlab-head">
        <div><h3>Easing curves</h3><p>Every curve runs the same distance in the same time. Strong ease-outs feel fast because most of the move lands early.</p></div>
        <div className="mlab-controls">
          <label className="mlab-speed">
            <span>{ms}ms</span>
            <input type="range" min="150" max="1500" step="50" value={ms} onChange={e => setMs(+e.target.value)} aria-label="Race duration" />
          </label>
          <button className="btn primary md" onClick={() => setDone(d => !d)}>{done ? 'Race back' : 'Race'}</button>
        </div>
      </header>
      <div className="mlab-racers" data-done={done || undefined}>
        {CURVES.map(c => (
          <div key={c.name} className="mlab-racer">
            <CurvePlot bezier={c.bezier} />
            <div className="mlab-racer-meta">
              <strong>{c.name}</strong>
              <code>{cubic(c.bezier)}</code>
              <small>{c.use}</small>
            </div>
            <div className="mlab-track">
              <div className="mlab-runner" style={{ transitionDuration: ms + 'ms', transitionTimingFunction: cubic(c.bezier) }}><span className="mlab-dot" /></div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export function DurationScale() {
  const [run, setRun] = useState({})
  const allOn = DURATIONS.every(d => run[d.name])
  // empty every bar, then fill them all on the next frame so the race always starts from zero
  const playAll = () => {
    setRun({})
    requestAnimationFrame(() => requestAnimationFrame(() => setRun(Object.fromEntries(DURATIONS.map(d => [d.name, true])))))
  }
  const toggle = name => setRun(r => ({ ...r, [name]: !r[name] }))
  return (
    <section className="mlab-section" aria-label="Durations">
      <header className="mlab-head">
        <div><h3>Durations</h3><p>Linear keeps UI motion between 80 and 320ms. Each bar fills in its own time on ease-quad-out; click one to play it alone.</p></div>
        <button className="btn primary md" onClick={playAll} data-done={allOn || undefined}>Play all</button>
      </header>
      <div className="mlab-durations">
        {DURATIONS.map(d => (
          <button key={d.name} className="mlab-duration" onClick={() => toggle(d.name)} data-on={run[d.name] || undefined}>
            <span className="mlab-duration-name"><strong>{d.ms}ms</strong> {d.name}</span>
            <span className="mlab-bar"><span className="mlab-fill" style={{ transitionDuration: d.ms + 'ms' }} /></span>
            <small>{d.use}</small>
          </button>
        ))}
      </div>
    </section>
  )
}

function PatternDemo({ cls }) {
  if (cls === 'mlab-k-shimmer') return <span className={'mlab-demo-text ' + cls}>Legan is thinking…</span>
  if (cls === 'mlab-k-pulse') return <span className="mlab-demo-pulse"><span className={cls} /><span className="mlab-demo-core" /></span>
  if (cls === 'mlab-k-flash') return <span className="mlab-demo-row"><span className={'mlab-demo-row-in ' + cls}>MKT-12 Client memo</span></span>
  if (cls === 'mlab-k-collapse') return <span className={'mlab-demo-collapse ' + cls}><span><span className="mlab-demo-line" /><span className="mlab-demo-line short" /></span></span>
  if (cls === 'mlab-k-tip') return <span className={'mlab-demo-tip ' + cls}>Copy link</span>
  return <span className={'mlab-demo-card ' + cls} />
}

export function KeyframeCards() {
  const [plays, setPlays] = useState({})
  return (
    <section className="mlab-section" aria-label="Keyframe patterns">
      <header className="mlab-head"><div><h3>Keyframe patterns</h3><p>Click a card to replay it. Entrances only animate from a small offset; exits are shorter and never block clicks.</p></div></header>
      <div className="mlab-cards">
        {PATTERNS.map(p => (
          <button key={p.name} className="mlab-card" aria-label={`Replay ${p.name}`} data-plays={plays[p.name] || 0} onClick={() => setPlays(s => ({ ...s, [p.name]: (s[p.name] || 0) + 1 }))}>
            <span className="mlab-stage"><PatternDemo key={plays[p.name] || 0} cls={p.cls} /></span>
            <span className="mlab-card-meta"><strong>{p.name}</strong><small>{p.use}</small><code>{p.timing}</code></span>
          </button>
        ))}
      </div>
    </section>
  )
}

// a click from the keyboard has event.detail 0; that open sets data-instant and skips the animation
export function PointerVsKeyboard() {
  const [open, setOpen] = useState(null)
  const [count, setCount] = useState(0)
  const toggle = e => {
    if (open) return setOpen(null)
    setOpen(e.detail === 0 ? 'keyboard' : 'pointer')
    setCount(n => n + 1)
  }
  return (
    <section className="mlab-section" aria-label="Pointer and keyboard">
      <header className="mlab-head"><div><h3>Pointer animates, keyboard is instant</h3><p>Click the button, then Tab to it and press Enter. Anything opened from the keyboard gets <code>data-instant</code> and appears at once, because the person is already moving fast.</p></div></header>
      <div className="mlab-pk">
        <div className="mlab-pk-anchor">
          <button className="btn secondary md" onClick={toggle} aria-expanded={!!open}>Open menu</button>
          {open && (
            <div key={count} className="mlab-pk-menu" data-instant={open === 'keyboard' || undefined} role="menu">
              {['Assign to me', 'Change status', 'Copy link'].map(t => <span key={t} className="mlab-pk-item" role="menuitem">{t}</span>)}
            </div>
          )}
        </div>
        <output className="mlab-pk-log" data-source={open || undefined}>
          {open === 'pointer' && <>Opened with the pointer: <strong>pop, 150ms ease-out</strong></>}
          {open === 'keyboard' && <>Opened from the keyboard: <strong>instant</strong></>}
          {!open && 'Closed'}
        </output>
      </div>
    </section>
  )
}

export function LinearTechniques() {
  const [view, setView] = useState('list')
  const [rows, setRows] = useState([
    { id: 'MKT-1', title: 'Draft the Q1 launch email' },
    { id: 'MKT-82', title: 'Review the launch FAQ' },
    { id: 'MKT-84', title: 'Prepare the audience survey' },
    { id: 'FIN-32', title: 'Follow up on invoice 1042' },
  ])
  const seq = useRef(95)
  const listRef = useRef(null)
  useFlip(listRef, [rows.map(r => r.id).join(',')], { duration: 300, easing: 'cubic-bezier(.28, .48, .04, 1)', insertAnimation: true })

  const [busy, setBusy] = useState(false)
  const [runKind, setRunKind] = useState(null)
  const showLoader = useDelayedPending(busy, { delay: 100, minDuration: 500 })
  const simulate = (ms, label) => {
    setRunKind(label)
    setBusy(true)
    setTimeout(() => setBusy(false), ms)
  }

  const insertRow = () => {
    const n = seq.current++
    setRows(r => [{ id: `MKT-${n}`, title: `Inserted row ${n}` }, ...r.slice(0, 4)])
  }
  const shuffleRows = () => setRows(r => [...r.slice(1), r[0]])

  return (
    <section className="mlab-section" aria-label="Linear production techniques">
      <header className="mlab-head">
        <div>
          <h3>Linear production techniques</h3>
          <p>Four details extracted from Linear's bundles: asymmetric hover (0ms in, 150ms out), sliding pill indicator, WAAPI FLIP row shifts with clip-path insert, and anti-flicker delayed loaders (100ms delay, 500ms min hold).</p>
        </div>
      </header>
      <div className="mlab-tech-grid">
        <div className="mlab-tech">
          <div className="mlab-tech-head">
            <strong>Asymmetric hover + FLIP row shift</strong>
            <div className="mlab-tech-acts">
              <button type="button" className="btn secondary sm" onClick={insertRow}>Insert row</button>
              <button type="button" className="btn secondary sm" onClick={shuffleRows}>Shift order</button>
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
            <strong>Sliding pill + anti-flicker loader</strong>
          </div>
          <div className="mlab-tech-stack">
            <SegmentedControl label="View mode" options={[{ id: 'list', label: 'List' }, { id: 'board', label: 'Board' }, { id: 'timeline', label: 'Timeline' }]} value={view} onChange={setView} />
            <div className="mlab-tech-acts">
              <button type="button" className="btn secondary sm" onClick={() => simulate(60, 'fast')}>60ms fast op (no flash)</button>
              <button type="button" className="btn secondary sm" onClick={() => simulate(240, 'slow')}>240ms slow op (500ms hold)</button>
            </div>
            <output className="mlab-pk-log" data-source={showLoader ? 'pointer' : undefined}>
              {showLoader ? 'Loading indicator visible (minimum 500ms hold)' : runKind === 'fast' && !busy ? 'Fast op finished in 60ms with zero spinner flash' : 'Idle'}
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
