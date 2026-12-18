import { useId, useLayoutEffect, useRef } from 'react'
import { Button, Icon, Input, Textarea, Tooltip } from '../../../design-system'
import { layoutLabel, makeSlide } from './deckModel.js'
import { chartNumbers, numericColumns, withCell, withColumn, withHeading, withSlide } from './deckSlides.js'
import { Bullets } from './SlideView.jsx'
import './DeckReading.css'
import './deckIcons.js'

const MARK_TEXT = { changed: 'Changed', added: 'Added', removed: 'Removed' }

export function DeckReading({ slides, onChange, onOpenSlide, onAsk, changed, marksArrived = false, review, active }) {
  const editable = !!onChange && !review
  const root = useRef(null)
  const added = useRef(null)
  useLayoutEffect(() => {
    if (!added.current) return
    root.current?.querySelector(`[data-slide="${added.current}"] textarea`)?.focus()
    added.current = null
  })
  const add = () => {
    const slide = makeSlide({ layout: 'action', title: '', body: '' })
    added.current = slide.id
    onChange([...slides, slide])
  }
  const rows = review ?? slides.map(slide => ({ kind: changed?.has(slide.id) ? 'changed' : 'same', slide }))
  let number = 0, step = -1
  return (
    <div className={'dr' + (!review && marksArrived && changed?.size ? ' dr-marks-new' : '')} ref={root} data-review={review ? '' : undefined}>
      {rows.length === 0 && <p className="dr-blank">This deck has no slides.</p>}
      {rows.map(({ kind, slide }) => {
        if (kind !== 'removed') number++
        const change = review && kind !== 'same' ? ++step : undefined
        return (
          <SlideSection key={(kind === 'removed' ? 'removed:' : '') + slide.id} slide={slide} number={kind === 'removed' ? null : number} mark={kind} change={change}
            active={change !== undefined && change === active} onOpen={review ? undefined : onOpenSlide} onAsk={review ? undefined : onAsk}
            set={editable ? changes => onChange(withSlide(slides, slide.id, changes)) : undefined} />
        )
      })}
      {editable && <div className="dr-add"><Button kind="ghost" size="sm" icon="plus" onClick={add}>Add slide</Button></div>}
    </div>
  )
}

function SlideSection({ slide, number, mark = 'same', change, active, onOpen, onAsk, set }) {
  const name = number == null ? 'Removed slide' : `Slide ${number}`
  const Body = BODIES[slide.layout] || ActionText
  const changed = mark === 'changed' || mark === 'added'
  return (
    <section className="dr-slide" data-slide={slide.id} data-changed={changed || undefined} data-removed={mark === 'removed' || undefined}
      data-change={change} data-active={active || undefined}>
      <div className="dr-meta">
        {onOpen
          ? <Tooltip label="Open in Layout"><Button kind="ghost" size="sm" className="dr-num" aria-label={`Open slide ${number} in Layout`}
            onClick={() => onOpen(slide.id)}>{name}</Button></Tooltip>
          : <span className="dr-num">{name}</span>}
        <span className="dr-layout">{layoutLabel(slide.layout)}</span>
        {MARK_TEXT[mark] && <span className="sr-only">{MARK_TEXT[mark]}</span>}
        {onAsk && number != null && <span className="dr-ask"><Button kind="ghost" size="sm" icon="agent" aria-label={`Ask Legan about slide ${number}`} onClick={() => onAsk(slide.id)}>Ask Legan</Button></span>}
      </div>
      <h2 className="dr-title">
        <span className="sr-only">{name}: </span>
        {set
          ? <Textarea bare autoSize rows={1} value={slide.title} placeholder={TITLE_HINTS[slide.layout] || 'Write the message of this slide'}
            aria-label={`${name} title`} onChange={e => set({ title: e.target.value.replace(/\n/g, ' ') })}
            onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
          : slide.title.trim() || <span className="dr-empty">Untitled</span>}
      </h2>
      <Body slide={slide} set={set} name={name} />
      {slide.layout !== 'title' && <Source slide={slide} set={set} name={name} />}
      <Notes slide={slide} set={set} name={name} />
    </section>
  )
}

const TITLE_HINTS = { title: 'Deck title', section: 'Section name' }

function Text({ value, set, label, placeholder }) {
  if (set) return <Textarea bare autoSize rows={1} className="dr-text" value={value} placeholder={placeholder} aria-label={label} onChange={e => set(e.target.value)} />
  return value.trim() ? <p className="dr-text">{value.trim()}</p> : null
}

function Points({ text, set, label }) {
  if (!set && !text.trim()) return null
  return <Bullets className="dr-bullets" text={text} editable={!!set} label={label} onChange={set} />
}

function CoverText({ slide, set, name }) {
  return <Text value={slide.body} set={set && (body => set({ body }))} label={`${name} subtitle`} placeholder="Client, purpose and date" />
}

function SectionText({ slide, set, name }) {
  return <Text value={slide.body} set={set && (body => set({ body }))} label={`${name} summary`} placeholder="What this section proves" />
}

function ActionText({ slide, set, name }) {
  return <Points text={slide.body} set={set && (body => set({ body }))} label={`${name} point`} />
}

function ChartText({ slide, set, name }) {
  const chart = slide.chart
  const max = Math.max(...(chart?.series || []).map(p => p.value), 1)
  const format = chartNumbers(slide)
  return (
    <>
      {chart?.series?.length > 0 && (
        <div className="dr-table-scroll">
          <table className="dr-table dr-chart">
            <caption>{chart.label}</caption>
            <tbody>
              {chart.series.map((p, i) => (
                <tr key={i}>
                  <th scope="row">{p.label}</th>
                  <td className="num">{format(p.value)}{chart.unit}</td>
                  <td className="dr-chart-bar" aria-hidden="true">
                    <span className={p.label.endsWith('E') ? 'estimate' : undefined} style={{ width: (p.value / max) * 100 + '%' }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Text value={slide.body} set={set && (body => set({ body }))} label={`${name} takeaway`} placeholder="One-line takeaway" />
    </>
  )
}

function ColumnsText({ slide, set, name }) {
  const columns = slide.columns || []
  const setColumn = (i, changes) => set({ columns: withColumn(columns, i, changes) })
  return (
    <div className="dr-columns">
      {columns.map((c, i) => (
        <div key={i} className="dr-column">
          <h3 className="dr-colhead">
            {set
              ? <Input bare value={c.heading} placeholder="Heading" aria-label={`${name} column ${i + 1} heading`} onChange={e => setColumn(i, { heading: e.target.value })} />
              : c.heading}
          </h3>
          <Points text={c.text} set={set && (text => setColumn(i, { text }))} label={`${name} column ${i + 1} point`} />
        </div>
      ))}
    </div>
  )
}

function TableText({ slide, set, name }) {
  const table = slide.table
  if (!table) return null
  const numeric = numericColumns(table)
  const cell = (value, onValue, label) => set ? <Input bare value={value} aria-label={label} onChange={e => onValue(e.target.value)} /> : value
  return (
    <div className="dr-table-scroll">
      <table className="dr-table">
        <thead>
          <tr>{table.columns.map((h, c) => <th key={c} scope="col" className={numeric[c] ? 'num' : undefined}>
            {cell(h, v => set({ table: withHeading(table, c, v) }), `${name} column ${c + 1} heading`)}
          </th>)}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>{row.map((v, c) => <td key={c} className={numeric[c] ? 'num' : undefined}>
              {cell(v, value => set({ table: withCell(table, r, c, value) }), `${name} row ${r + 1}, ${table.columns[c] || 'column ' + (c + 1)}`)}
            </td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const BODIES = { title: CoverText, section: SectionText, action: ActionText, chart: ChartText, twoColumn: ColumnsText, table: TableText }

function Source({ slide, set, name }) {
  if (set) return <Input bare className="dr-source" value={slide.source} placeholder="Add a source" aria-label={`${name} source`} onChange={e => set({ source: e.target.value })} />
  return slide.source?.trim() ? <p className="dr-source">{slide.source}</p> : null
}

function Notes({ slide, set, name }) {
  const id = useId()
  const notes = slide.notes || ''
  if (!set && !notes.trim()) return null
  return (
    <div className="dr-notes" role="note" aria-label={`${name} speaker notes`}>
      {set
        ? <>
          <label className="dr-notes-label" htmlFor={id}><Icon name="dkNotes" />Speaker notes</label>
          <Textarea id={id} bare autoSize rows={1} className="dr-notes-text" value={notes} placeholder="Add notes for the presenter"
            aria-label={`${name} speaker notes`} onChange={e => set({ notes: e.target.value })} />
        </>
        : <>
          <span className="dr-notes-label" aria-hidden="true"><Icon name="dkNotes" />Speaker notes</span>
          <p className="dr-notes-text">{notes.trim()}</p>
        </>}
    </div>
  )
}
