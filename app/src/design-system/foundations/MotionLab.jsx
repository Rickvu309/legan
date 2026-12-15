import { Button } from '../components/actions/Button/Button.jsx'
import { useRef, useState } from 'react'
import { SegmentedControl } from '../components/navigation/SegmentedControl/SegmentedControl.jsx'
import { useFlip } from '../hooks/useFlip.js'
import { useDelayedPending } from '../hooks/useDelayedPending.js'
import { curves, durations, curveNames, durationNames, useTokenValues } from '../docs/tokenValues.js'
import './MotionLab.css'

const scale = durations.filter(([token]) => token.startsWith('--duration-'))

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

// the curve drawn on a 0..1 square, y up, with the control-point handles
function CurvePlot({ value }) {
  const points = value?.match(/^cubic-bezier\((.+)\)$/)?.[1].split(',').map(Number)
  if (!points) return <span className="mlab-plot" />
  const [x1, y1, x2, y2] = points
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
  const values = useTokenValues(curveNames)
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
          <Button kind="primary" onClick={() => setDone(d => !d)}>{done ? 'Race back' : 'Race'}</Button>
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
  const [run, setRun] = useState({})
  const values = useTokenValues(durationNames)
  const allOn = scale.every(([token]) => run[token])
  // empty every bar, then fill them all on the next frame so the race always starts from zero
  const playAll = () => {
    setRun({})
    requestAnimationFrame(() => requestAnimationFrame(() => setRun(Object.fromEntries(scale.map(([token]) => [token, true])))))
  }
  const toggle = name => setRun(r => ({ ...r, [name]: !r[name] }))
  return (
    <section className="mlab-section" aria-label="Durations">
      <header className="mlab-head">
        <div><h3>Durations</h3><p>Each bar uses its own duration with the same easing curve. Click a bar to play it alone.</p></div>
        <Button kind="primary" onClick={playAll} data-done={allOn || undefined}>Play all</Button>
      </header>
      <div className="mlab-durations">
        {scale.map(([token, use]) => (
          <button key={token} className="mlab-duration" onClick={() => toggle(token)} data-on={run[token] || undefined}>
            <span className="mlab-duration-name"><strong>{values[token]}</strong> {token.slice('--duration-'.length)}</span>
            <span className="mlab-bar"><span className="mlab-fill" style={{ transitionDuration: 'var(' + token + ')' }} /></span>
            <small>{use}</small>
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
          <button key={p.name} className="mlab-card" data-plays={plays[p.name] || 0} onClick={() => setPlays(s => ({ ...s, [p.name]: (s[p.name] || 0) + 1 }))}>
            <span className="sr-only">Replay </span>
            <span className="mlab-stage" aria-hidden="true"><PatternDemo key={plays[p.name] || 0} cls={p.cls} /></span>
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
          <Button onClick={toggle} aria-expanded={!!open}>Open menu</Button>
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
              <Button size="sm" onClick={insertRow}>Insert row</Button>
              <Button size="sm" onClick={shuffleRows}>Shift order</Button>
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
              <Button size="sm" onClick={() => simulate(60, 'fast')}>60ms fast op (no flash)</Button>
              <Button size="sm" onClick={() => simulate(240, 'slow')}>240ms slow op (500ms hold)</Button>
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
