import { useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import type { PaintedSlide, Slide, SlideColumn, SlideLayout, SlideTable } from '../../../../../shared/index.ts'
import { Button, Icon, Input, Textarea, Tooltip, useCut } from '../../../design-system/index.ts'
import { layoutLabel, makeSlide } from './deckModel.ts'
import { chartWords } from './chartLabel.ts'
import { chartPoints, isEstimate, numericColumns, withCell, withColumn, withHeading, withSlide } from './deckSlides.ts'
import { OLD_DEFAULTS, OLD_TEMPLATE_SLIDES } from './starterText.ts'
import { cellPaste, enterAddsNoLine, oneLine, useTableActions } from './tableActions.ts'
import { Bullets } from './SlideView.tsx'
import { PaintedSlideView } from './PaintedSlideView.tsx'
import { isPainted, type AnySlide } from './anySlide.ts'
import './DeckReading.css'
import './deckIcons.ts'

type SetSlide = (changes: Partial<Slide>) => void
type OpenSlide = (slideId: string) => void

type Props = {
  slides: readonly AnySlide[]
  title?: string
  onChange?: ((slides: Slide[]) => void) | undefined
  onOpenSlide?: OpenSlide | undefined
  onAsk?: OpenSlide | undefined
  changed?: ReadonlySet<string> | undefined
  removed?: ReadonlySet<string> | undefined
  marksArrived?: boolean
  reviewing?: boolean
}

export function DeckReading({ slides, title = '', onChange, onOpenSlide, onAsk, changed, removed, marksArrived = false, reviewing = false }: Props) {
  const own = slides.filter((slide): slide is Slide => !isPainted(slide))
  const editable = !!onChange
  const root = useRef<HTMLDivElement>(null)
  const added = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!added.current) return
    root.current?.querySelector<HTMLElement>(`[data-slide="${added.current}"] textarea`)?.focus()
    added.current = null
  })
  const anchor = useRef<Anchor[] | null>(null)
  const was = useRef(reviewing)
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current)
    const kept = was.current !== reviewing && anchor.current?.find(([el]) => el.isConnected)
    if (kept && scroller) scroller.scrollTop += kept[0].getBoundingClientRect().top - kept[1]
    was.current = reviewing
  })
  useLayoutEffect(() => {
    const note = () => { anchor.current = anchorsOf(root.current) }
    note()
    const scroller = scrollerOf(root.current)
    scroller?.addEventListener('scroll', note, { passive: true })
    return () => scroller?.removeEventListener('scroll', note)
  })
  const cover = useRef<string | null>(null)
  const [opening] = slides
  if (cover.current === null && opening) cover.current = !isPainted(opening) && opening.layout === 'title' && sameTitle(opening.title, title) ? opening.id : ''
  const add = () => {
    const slide = makeSlide({ layout: 'action', title: '', body: '' })
    added.current = slide.id
    onChange!([...own, slide])
  }
  return (
    <div className={'dr' + (marksArrived && changed?.size ? ' dr-marks-new' : '')} ref={root}>
      {slides.length === 0 && <p className="dr-blank">This deck has no slides.</p>}
      {slides.map((slide, i) => {
        const at = {
          number: i + 1 - slides.slice(0, i).filter(s => removed?.has(s.id)).length,
          changed: !!changed?.has(slide.id), removed: !!removed?.has(slide.id), onOpen: onOpenSlide, onAsk,
        }
        return isPainted(slide) ? <PaintedSection key={slide.id} slide={slide} {...at} />
          : <SlideSection key={slide.id} slide={slide} {...at} quiet={reviewing}
            cover={i === 0 && slide.layout === 'title' && slide.id === cover.current}
            set={editable ? changes => onChange(withSlide(own, slide.id, changes)) : undefined} />
      })}
      {editable && !reviewing && <div className="dr-add"><Button kind="ghost" size="sm" icon="plus" onClick={add}>Add slide</Button></div>}
    </div>
  )
}

type FrameProps = {
  number: number
  changed: boolean
  removed: boolean
  onOpen: OpenSlide | undefined
  onAsk: OpenSlide | undefined
}

type SectionFrameProps = FrameProps & { slide: AnySlide; asking?: 'ghost' | 'secondary'; layout?: string; children: (name: string) => ReactNode }

function SectionFrame({ slide, number, changed, removed, onOpen, onAsk, asking = 'ghost', layout, children }: SectionFrameProps) {
  const name = removed ? 'Removed slide' : `Slide ${number}`
  return (
    <section className="dr-slide" data-slide={slide.id} data-changed={changed || undefined} data-removed={removed || undefined}
      aria-description={changed ? CHANGED : undefined}>
      <div className="dr-meta">
        {onOpen
          ? <Tooltip label="Open in Layout"><Button kind="ghost" size="sm" className="dr-num" aria-label={`Open slide ${number} in Layout`}
            onClick={() => onOpen(slide.id)}>{name}</Button></Tooltip>
          : <span className="dr-num">{name}</span>}
        {layout && <span className="dr-layout">{layout}</span>}
        {onAsk && <span className="dr-ask"><Button kind={asking} size="sm" icon="agent" aria-label={`Ask Legan about slide ${number}`} onClick={() => onAsk(slide.id)}>Ask Legan</Button></span>}
      </div>
      {children(name)}
    </section>
  )
}

function PaintedSection({ slide, ...frame }: FrameProps & { slide: PaintedSlide }) {
  return (
    <SectionFrame slide={slide} {...frame} asking="secondary">
      {name => (
        <>
          <h2 className="sr-only">{name}: {slide.title || 'Untitled'}</h2>
          <PaintedSlideView slide={slide} label={`${name}: ${slide.title || 'Untitled'}`} className="dr-painted" />
          <NotesText notes={slide.notes} name={name} />
        </>
      )}
    </SectionFrame>
  )
}

type SectionProps = FrameProps & {
  slide: Slide
  set: SetSlide | undefined
  quiet: boolean
  cover: boolean
}

function SlideSection({ slide, set, quiet, cover, ...frame }: SectionProps) {
  const Body = BODIES[slide.layout] || ActionText
  const unnamed = quiet && blank('title', slide.title)
  const title = unnamed ? '' : slide.title.trim()
  return (
    <SectionFrame slide={slide} {...frame} layout={layoutLabel(slide.layout)}>{name => <>
      {cover || unnamed ? <h2 className="sr-only">{name}: {title || 'Untitled'}</h2> : <h2 className="dr-title" aria-label={title ? undefined : `${name}: Untitled`}>
        <span className="sr-only">{name}: </span>
        {set
          ? <Textarea bare autoSize rows={1} value={slide.title} placeholder={TITLE_HINTS[slide.layout] || 'Write the message of this slide'}
            aria-label={`${name} title`} onChange={e => set({ title: e.target.value.replace(/\n/g, ' ') })}
            onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
          : title}
      </h2>}
      <Body slide={slide} set={set} name={name} quiet={quiet} onOpen={frame.onOpen} />
      {slide.layout !== 'title' && <Source slide={slide} set={set} name={name} quiet={quiet} />}
      <Notes slide={slide} set={set} name={name} quiet={quiet} />
    </>}</SectionFrame>
  )
}

const CHANGED = 'Changed by Legan'

type Anchor = [Element, number]

const scrollerOf = (el: Element | null | undefined) => {
  for (let at = el?.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return null
}

const anchorsOf = (el: Element | null) => {
  if (!el) return null
  const edge = scrollerOf(el)?.getBoundingClientRect().top ?? 0
  return [...el.querySelectorAll('.dr-slide, .dr-slide > :not(.sr-only)')].map((b): Anchor => [b, b.getBoundingClientRect().top]).filter(([, top]) => top >= edge - 0.5)
}

const STARTERS = new Set([...Object.values(OLD_DEFAULTS), ...OLD_TEMPLATE_SLIDES].flatMap(s => [
  ...(['title', 'body', 'source'] as const).map(f => f + ':' + (s[f] ?? '')),
  ...(s.columns ?? []).flatMap(c => ['heading:' + c.heading, 'text:' + c.text]),
]))
const blank = (field: string, value: string | undefined) => !value?.trim() || STARTERS.has(field + ':' + value)

const sameTitle = (a: string | undefined, b: string | undefined) => !!a?.trim() && a.trim().toLowerCase() === (b ?? '').trim().toLowerCase()

type BodyProps = {
  slide: Slide
  set: SetSlide | undefined
  name: string
  quiet: boolean
  onOpen?: OpenSlide | undefined
}

const TITLE_HINTS: Partial<Record<SlideLayout, string>> = { title: 'Deck title', section: 'Section name' }

type TextProps = {
  value: string
  set: ((value: string) => void) | undefined
  label: string
  placeholder: string
  quiet: boolean
}

function Text({ value, set, label, placeholder, quiet }: TextProps) {
  if (quiet && blank('body', value)) return null
  if (set) return <Textarea bare autoSize rows={1} className="dr-text" value={value} placeholder={placeholder} aria-label={label} onChange={e => set(e.target.value)} />
  return value.trim() ? <p className="dr-text">{value.trim()}</p> : null
}

type PointsProps = {
  text: string
  set: ((text: string) => void) | undefined
  label: string
  quiet: boolean
  field?: string
}

function Points({ text, set, label, quiet, field = 'body' }: PointsProps) {
  if (quiet ? blank(field, text) : !set && !text.trim()) return null
  return <Bullets className="dr-bullets" text={text} editable={!!set} label={label} onChange={set} />
}

function CoverText({ slide, set, name, quiet }: BodyProps) {
  return <Text quiet={quiet} value={slide.body} set={set && (body => set({ body }))} label={`${name} subtitle`} placeholder="Client, purpose and date" />
}

function SectionText({ slide, set, name, quiet }: BodyProps) {
  return <Text quiet={quiet} value={slide.body} set={set && (body => set({ body }))} label={`${name} summary`} placeholder="What this section proves" />
}

function ActionText({ slide, set, name, quiet }: BodyProps) {
  return <Points quiet={quiet} text={slide.body} set={set && (body => set({ body }))} label={`${name} point`} />
}

function ChartText({ slide, set, name, quiet, onOpen }: BodyProps) {
  const chart = slide.chart
  const points = chartPoints(chart)
  const top = Math.max(0, ...points.map(p => p.value))
  const floor = Math.min(0, ...points.map(p => p.value))
  const split = floor < 0
  const reach = (split ? Math.max(top, -floor) : top) || 1
  const bar = (value: number): CSSProperties => {
    const width = (Math.abs(value) / reach) * (split ? 50 : 100)
    return split ? { width: width + '%', marginLeft: (value < 0 ? 50 - width : 50) + '%' } : { width: width + '%' }
  }
  const words = chartWords(slide)
  const values = points.map(p => words.value(p.value))
  return (
    <>
      {points.length > 0 && (
        <div className="dr-table-scroll">
          <table className="dr-table dr-chart" role="table">
            <caption>{words.label}</caption>
            <tbody role="rowgroup">
              {points.map((p, i) => (
                <tr key={i} role="row">
                  <th scope="row" role="rowheader">{p.label}</th>
                  <td className="num" role="cell">{values[i]!.number}{values[i]!.unit && <span className="sr-only">{values[i]!.unit}</span>}</td>
                  <td className={'dr-chart-bar' + (split ? ' dr-chart-split' : '')} aria-hidden="true">
                    <span className={isEstimate(p.label) ? 'estimate' : undefined} style={bar(p.value)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!points.length && !quiet && (
        <div className="dr-chart-none">
          <span>{chart?.label ? `${chart.label}: no data yet` : 'Chart with no data yet'}</span>
          {set && onOpen && <Button kind="secondary" size="sm" icon="plus" aria-label={`Add data to the ${name.toLowerCase()} chart in Layout`} onClick={() => onOpen(slide.id)}>Add data</Button>}
        </div>
      )}
      <Text quiet={quiet} value={slide.body} set={set && (body => set({ body }))} label={`${name} takeaway`} placeholder="One-line takeaway" />
    </>
  )
}

function ColumnsText({ slide, set, name, quiet }: BodyProps) {
  const columns = slide.columns || []
  const setColumn = (i: number, changes: Partial<SlideColumn>) => set!({ columns: withColumn(columns, i, changes) })
  return (
    <div className="dr-columns">
      {columns.map((c, i) => (
        <div key={i} className="dr-column">
          {(quiet ? !blank('heading', c.heading) : c.heading || set) && <h3 className="dr-colhead">
            {set
              ? <Input bare value={c.heading} placeholder="Heading" aria-label={`${name} column ${i + 1} heading`} onChange={e => setColumn(i, { heading: e.target.value })} />
              : c.heading}
          </h3>}
          <Points quiet={quiet} field="text" text={c.text} set={set && (text => setColumn(i, { text }))} label={`${name} column ${i + 1} point`} />
        </div>
      ))}
    </div>
  )
}

function TableText(props: BodyProps) {
  return props.slide.table ? <TableWords {...props} table={props.slide.table} /> : null
}

function TableWords({ slide, table, set, name }: BodyProps & { table: SlideTable }) {
  const [scroll, scrolls] = useCut()
  const act = useTableActions(table, next => set?.({ table: next }), slide.id, !!set)
  const numeric = numericColumns(table)
  const cell = (value: string, onValue: (value: string) => void, label: string, row: number, column: number) => set
    ? <Textarea bare autoSize rows={1} value={value} aria-label={label} onKeyDown={enterAddsNoLine} onPaste={e => cellPaste(e, act, row, column)} onChange={e => onValue(oneLine(e.target.value))} />
    : <span className="dr-cell">{value}</span>
  return (
    <div className="dr-table-scroll table-fade" ref={scroll} data-scrolls={scrolls || undefined} {...(!set && scrolls && { role: 'region', 'aria-label': `${name} table`, tabIndex: 0 })}>
      <table className="dr-table">
        <thead>
          <tr>{table.columns.map((h, c) => <th key={c} scope="col" className={numeric[c] ? 'num' : undefined}>
            {cell(h, v => act.edit(withHeading(table, c, v)), `${name} column ${c + 1} heading`, -1, c)}
          </th>)}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>{row.map((v, c) => <td key={c} className={numeric[c] ? 'num' : undefined}>
              {set && !numeric[c] && <span className="dr-size" aria-hidden="true">{v}</span>}
              {cell(v, value => act.edit(withCell(table, r, c, value)), `${name} row ${r + 1}, ${table.columns[c] || 'column ' + (c + 1)}`, r, c)}
            </td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const BODIES: Record<SlideLayout, (props: BodyProps) => ReactNode> = { title: CoverText, section: SectionText, action: ActionText, chart: ChartText, twoColumn: ColumnsText, table: TableText }

function Source({ slide, set, name, quiet }: BodyProps) {
  const written = useRef(false)
  if (slide.source?.trim()) written.current = true
  if (quiet && blank('source', slide.source)) return null
  if (set && written.current) return <Input bare className="dr-source" value={slide.source} placeholder="Add a source" aria-label={`${name} source`} onChange={e => set({ source: e.target.value })} />
  return slide.source?.trim() ? <p className="dr-source">{slide.source}</p> : null
}

function Notes({ slide, set, name, quiet }: BodyProps) {
  const id = useId()
  const notes = slide.notes || ''
  const written = useRef(false)
  if (notes.trim()) written.current = true
  if (!written.current || ((!set || quiet) && !notes.trim())) return null
  if (!set) return <NotesText notes={notes} name={name} />
  return (
    <div className="dr-notes" role="note" aria-label={`${name} speaker notes`}>
      <label className="dr-notes-label" htmlFor={id}><Icon name="dkNotes" />Speaker notes</label>
      <Textarea id={id} bare autoSize rows={1} className="dr-notes-text" value={notes} placeholder="Add notes for the presenter"
        aria-label={`${name} speaker notes`} onChange={e => set({ notes: e.target.value })} />
    </div>
  )
}

function NotesText({ notes, name }: { notes: string; name: string }) {
  if (!notes.trim()) return null
  return (
    <div className="dr-notes" role="note" aria-label={`${name} speaker notes`}>
      <span className="dr-notes-label" aria-hidden="true"><Icon name="dkNotes" />Speaker notes</span>
      <p className="dr-notes-text">{notes.trim()}</p>
    </div>
  )
}
