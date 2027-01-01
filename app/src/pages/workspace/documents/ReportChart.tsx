import { memo, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { TableBlock } from '../../../../../shared/index.ts'
import { Button, Input } from '../../../design-system/index.ts'
import { amountStyle, numberFrom, numberText, withRow } from './rowEdits.ts'
import { NOT_A_NUMBER } from './slideEdits.ts'
import './ReportChart.css'

const COLORS = ['var(--accent-dot)', 'var(--pending)', 'var(--status)', 'var(--status-triage)']
const FEW_NAMES = 8
const FEW_ROWS = 12
const ROW = 28
const WIDEST_BAR = 8
const THINNEST_BAR = 0.6
const NEAR_ZERO = 0.12

const seriesStyle = (at: number) => ({ '--series': COLORS[at] ?? 'var(--chart-neutral)' }) as CSSProperties
const numberIn = (cell: string) => (cell !== '' && Number.isFinite(Number(cell)) ? Number(cell) : null)
const shownIn = (cell: string, locale: string) => { const value = numberIn(cell); return value === null ? cell : numberText(value, locale) }

function chartScale(values: readonly (number | null)[]) {
  const held = values.filter(value => value !== null)
  const low = Math.min(0, ...held)
  const high = Math.max(0, ...held)
  const size = Math.max(high, -low) || 1
  const span = high / size - low / size || 1
  const at = (value: number) => (value / size - low / size) / span
  return { at, ticks: [low, 0, high].filter((value, i) => i === 1 || Math.abs(at(value) - at(0)) > NEAR_ZERO) }
}

function linePaths(points: readonly (readonly [number, number] | null)[]) {
  let line = ''
  let dots = ''
  points.forEach((point, i) => {
    if (!point) return
    const [x, y] = point
    line += points[i - 1] ? `L${x} ${y}` : `M${x} ${y}`
    if (!points[i - 1] && !points[i + 1]) dots += `M${x} ${y}h0`
  })
  return { line, dots }
}

type PlotProps = { kind: TableBlock['chartKind']; rows: string[][]; locale: string }

const Plot = memo(function Plot({ kind, rows, locale }: PlotProps) {
  const [head = [], ...body] = rows
  const names = head.slice(1)
  const values = body.map(row => row.slice(1).map(numberIn))
  const { at, ticks } = chartScale(values.flat())
  const flat = kind === 'bar'
  const band = 100 / body.length
  const bar = Math.min(WIDEST_BAR, band * 0.7 / names.length)
  const step = Math.ceil(body.length / (flat ? FEW_ROWS : FEW_NAMES))
  const middle = (row: number) => (row + 0.5) * band
  const mark = (value: number, row: number, series: number) => {
    const across = { from: middle(row) + (series - names.length / 2) * bar, size: bar * 0.9 }
    const size = Math.max(THINNEST_BAR, Math.abs(at(value) - at(0)) * 100)
    const from = value < 0 ? at(0) * 100 - size : at(0) * 100
    return flat ? { x: from, width: size, y: across.from, height: across.size } : { x: across.from, width: across.size, y: 100 - from - size, height: size }
  }
  return (
    <div className="rc-plot" data-flat={flat || undefined} style={{ '--tall': `${Math.min(FEW_ROWS, Math.max(3, body.length)) * ROW}px` } as CSSProperties}>
      <div className="rc-values">{ticks.map(tick => <span key={tick} style={{ [flat ? 'left' : 'bottom']: at(tick) * 100 + '%' }}>{tick.toLocaleString(locale, { notation: 'compact', maximumSignificantDigits: 3 })}</span>)}</div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        {names.map((name, s) => {
          if (kind !== 'line') return <g key={s} style={seriesStyle(s)}>{values.map((row, r) => row[s] != null && <rect key={r} className="rc-bar" {...mark(row[s], r, s)}><title>{`${body[r]![0]}, ${name}: ${numberText(row[s], locale)}`}</title></rect>)}</g>
          const { line, dots } = linePaths(values.map((row, r) => (row[s] == null ? null : [middle(r), 100 - at(row[s]) * 100])))
          return <g key={s} style={seriesStyle(s)}><title>{name}</title><path className="rc-line" d={line} /><path className="rc-dots" d={dots} /></g>
        })}
        <line className="rc-zero" {...(flat ? { x1: at(0) * 100, x2: at(0) * 100, y1: 0, y2: 100 } : { x1: 0, x2: 100, y1: 100 - at(0) * 100, y2: 100 - at(0) * 100 })} />
      </svg>
      <div className="rc-names">{body.map((row, r) => r % step === 0 && <span key={r} style={flat ? { top: middle(r) + '%' } : { left: middle(r) + '%', width: step * band + '%' }}>{row[0]}</span>)}</div>
    </div>
  )
})

const GAP = '–'

type AmountProps = { cell: string; at: string; label: string; locale: string; onWrite: (at: string, cell: string) => void; onInvalid: () => () => void }

const Amount = memo(function Amount({ cell, at, label, locale, onWrite, onInvalid }: AmountProps) {
  const [typed, setTyped] = useState<{ text: string; cell: string } | null>(null)
  const text = typed?.cell === cell ? typed.text : null
  const wrong = !!text?.trim() && numberFrom(text, locale) === null
  useLayoutEffect(() => wrong ? onInvalid() : undefined, [wrong, onInvalid])
  const change = (next: string) => {
    const value = numberFrom(next, locale)
    const written = value !== null ? String(value) : next.trim() ? cell : ''
    setTyped({ text: next, cell: written })
    onWrite(at, written)
  }
  return <Input size="sm" inputMode="decimal" autoComplete="off" placeholder={GAP} data-at={at} aria-label={label} invalid={wrong} value={text ?? shownIn(cell, locale)} onChange={e => change(e.target.value)} onBlur={() => { if (!wrong) setTyped(null) }} />
})

function down(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return
  e.preventDefault()
  const [row = 0, column = 0] = e.target.dataset['at']!.split(',').map(Number)
  e.currentTarget.querySelector<HTMLInputElement>(`[data-at="${row + (e.shiftKey ? -1 : 1)},${column}"]`)?.select()
}

type Props = { block: TableBlock; locale: string; readOnly?: boolean | undefined; changed?: string | undefined; onRows: (rows: string[][]) => void; onRemove: () => void }

export function ReportChart({ block, locale, readOnly, changed, onRows, onRemove }: Props) {
  const { rows } = block
  const [head = [], ...body] = rows
  const names = head.slice(1).map((name, i) => name || (head.length > 2 ? `Series ${i + 1}` : 'Value'))
  const latest = useRef({ rows, onRows })
  const [invalid, setInvalid] = useState(0)
  const [onInvalid] = useState(() => () => {
    setInvalid(count => count + 1)
    return () => setInvalid(count => count - 1)
  })
  useLayoutEffect(() => { latest.current = { rows, onRows } })
  const [write] = useState(() => (at: string, cell: string) => {
    const now = latest.current
    const [r = 0, c = 0] = at.split(',').map(Number)
    if (now.rows[r]?.[c] !== undefined && now.rows[r][c] !== cell) now.onRows(withRow(now.rows, r, withRow(now.rows[r], c, cell)))
  })
  return (
    <div data-block={block.id} className="rc ed-table-wrap ed-node" data-changed={changed ? '' : undefined} aria-description={changed}>
      <div aria-hidden="true">
        {(names.length > 1 || !!head[1]) && <div className="rc-legend">{names.map((name, i) => <span key={i} style={seriesStyle(i)}><i />{name}</span>)}</div>}
      </div>
      <div aria-hidden="true"><Plot kind={block.chartKind} rows={rows} locale={locale} /></div>
      <div className="ed-table-scroll table-fade" onKeyDown={down}>
        <table className="rc-table" aria-label="Chart data" style={amountStyle(body.flatMap(row => row.slice(1).map(cell => shownIn(cell, locale))))}>
          <thead><tr><td />{names.map((name, i) => <th key={i} scope="col">{name}</th>)}</tr></thead>
          <tbody>{body.map((row, r) => (
            <tr key={r}><th scope="row">{row[0]}</th>{row.slice(1).map((cell, c) => (
              <td key={c}>{readOnly ? shownIn(cell, locale) || GAP : <Amount cell={cell} at={`${r + 1},${c + 1}`} label={`${row[0]}, ${names[c]}`} locale={locale} onWrite={write} onInvalid={onInvalid} />}</td>
            ))}</tr>
          ))}</tbody>
        </table>
      </div>
      {invalid > 0 && <div role="alert" className="rc-error">{NOT_A_NUMBER}</div>}
      {!readOnly && <div className="ed-table-tools"><Button size="sm" kind="ghost" onClick={onRemove}>Remove chart</Button></div>}
    </div>
  )
}
