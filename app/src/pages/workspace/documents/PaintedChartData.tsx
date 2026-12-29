import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { PaintedChart, SlideEdit } from '../../../../../shared/index.ts'
import { Button, Icon, Input } from '../../../design-system/index.ts'
import { amountStyle, numberFrom, numberText } from './rowEdits.ts'
import { EditNotice } from './EditNotice.tsx'
import { moved, type OpenEdit, type SlideEdits } from './slideEdits.ts'

type Series = PaintedChart['series']

const cellsOf = (series: Series, locale: string) => series.map(s => s.values.map(v => (v === null ? '' : numberText(v, locale))))

const valueOf = (text: string, locale: string) => (text.trim() ? numberFrom(text, locale) : null)

const wrong = (text: string, locale: string) => !!text.trim() && numberFrom(text, locale) === null

export interface ChartEntry extends OpenEdit {
  edit: Extract<SlideEdit, { kind: 'chart' }>
}

type Props = {
  entry: ChartEntry
  edits: SlideEdits
  chart: PaintedChart | undefined
  locale: string
  hidden: boolean
  onFocusLeft: (node: string | null) => void
}

export function PaintedChartData({ entry, edits, chart, locale: shownLocale, hidden, onFocusLeft }: Props) {
  const id = useId()
  const panel = useRef<HTMLElement>(null)
  const { node, series: start } = entry.edit
  const [locale] = useState(shownLocale)
  const [categories] = useState(chart?.categories ?? [])
  const [cells, setCells] = useState(() => cellsOf(start, locale))
  const saving = entry.status === 'saving'

  useLayoutEffect(() => {
    const whole = panel.current!
    onFocusLeft(null)
    whole.querySelector<HTMLElement>('input')?.focus()
    return () => { if (whole.contains(document.activeElement)) onFocusLeft(node) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const write = (row: number, column: number, text: string) => {
    const next = cells.map((values, s) => (s === column ? values.map((v, i) => (i === row ? text : v)) : values))
    setCells(next)
    const bad = next.some(values => values.some(v => wrong(v, locale)))
    edits.write(node, bad ? null : { ...entry.edit, series: start.map((s, c) => ({ ...s, values: next[c]!.map(v => valueOf(v, locale)) })) })
  }
  const tidy = (row: number, column: number) => {
    const value = valueOf(cells[column]![row]!, locale)
    if (value !== null) setCells(now => now.map((values, s) => (s === column ? values.map((v, i) => (i === row ? numberText(value, locale) : v)) : values)))
  }
  const save = () => { void edits.save(node) }
  const keyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (!saving) edits.close(node)
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault()
      e.stopPropagation()
      if (e.metaKey || e.ctrlKey) return save()
      const [row, column] = e.target.dataset['at']!.split(',').map(Number) as [number, number]
      panel.current!.querySelector<HTMLInputElement>(`[data-at="${row + (e.shiftKey ? -1 : 1)},${column}"]`)?.select()
    }
  }
  return (
    <section ref={panel} className="dk-data se-chart" aria-labelledby={id} hidden={hidden} onKeyDown={keyDown}>
      <div className="dk-data-bar">
        <h2 id={id} className="dk-data-title"><Icon name="dkLayoutChart" />Chart data</h2>
        <span className="dk-data-gap" />
        <Button size="sm" kind="ghost" disabled={saving} onClick={() => edits.close(node)}>Cancel</Button>
        <Button size="sm" kind="primary" loading={saving} onClick={save}>Save</Button>
      </div>
      <EditNotice entry={entry} gone={!chart} moved={moved(chart?.categories, entry.edit)} noun="chart" onSave={save} onClose={() => edits.close(node)} />
      <div className="se-table" style={amountStyle(cells.flat())}>
        <table>
          <thead>
            <tr><td />{start.map((s, c) => <th key={c} scope="col">{s.name || (start.length > 1 ? `Series ${c + 1}` : 'Value')}</th>)}</tr>
          </thead>
          <tbody>
            {categories.map((category, row) => (
              <tr key={row}>
                <th scope="row">{category}</th>
                {start.map((s, c) => (
                  <td key={c}>
                    <Input size="sm" inputMode="decimal" autoComplete="off" data-at={`${row},${c}`} value={cells[c]?.[row] ?? ''} readOnly={saving} invalid={wrong(cells[c]?.[row] ?? '', locale)}
                      aria-label={`${category.trim() || `Point ${row + 1}`}${start.length > 1 || s.name ? `, ${s.name || `series ${c + 1}`}` : ''}`} onChange={e => write(row, c, e.target.value)} onBlur={() => tidy(row, c)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
