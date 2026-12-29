import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ClipboardEvent, type CSSProperties, type FocusEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ChartPoint, Slide, SlideChart, SlideColumn, SlideLayout } from '../../../../../shared/index.ts'
import { Button, ContextMenu, Input, Textarea, toast } from '../../../design-system/index.ts'
import './SlideView.css'
import './deckIcons.ts'
import { TAKEAWAY, deckLanguage } from './documentLanguage.ts'
import type { DocumentLanguage } from './documentLanguage.ts'
import { cellItems, cellKey, cellKeyDown, cellPaste, oneLine, useTableActions } from './tableActions.ts'
import { chartPoints, chartValuesShown, isEstimate, numericColumns, withCell, withColumn, withHeading } from './deckSlides.ts'
import { pastedPoints, withPoints, withoutPoints } from './slidePaste.ts'
import { counted, pointsMore, rowsMore, rowsOff } from './tableEdits.ts'
import { chainScale, fitKey, fitOf, onFits, tellFit } from './tableFits.ts'

const DESIGN_WIDTH = 1280

type SetSlide = (changes: Partial<Slide>) => void

type BodyProps = {
  slide: Slide
  language: DocumentLanguage
  editable: boolean
  set: SetSlide
  section?: number | undefined
  onOverflow?: ((over: number) => void) | undefined
  below?: Element | null | undefined
  chain: readonly Slide[]
}

type ChartStyle = CSSProperties & { '--n': number; '--step': number }
type ZeroStyle = CSSProperties & { '--zero': number }
type IndexStyle = CSSProperties & { '--i': number }
type TableStyle = CSSProperties & { '--dk-table-scale': number | undefined }
const indexStyle = (i: number): IndexStyle => ({ '--i': i })

function useSlideScale() {
  const frame = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = frame.current
    if (!node) return undefined
    const scale = () => node.style.setProperty('--slide-scale', String(node.clientWidth / DESIGN_WIDTH))
    scale()
    const observer = new ResizeObserver(scale)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return frame
}

const ALONE: readonly Slide[] = []
const Skeleton = createContext(false)
const Bar = ({ className = '' }: { className?: string }) => <span className={'dk-skel ' + className} aria-hidden="true" />

type Props = {
  slide: Slide
  language?: DocumentLanguage
  number: number
  chain?: readonly Slide[]
  section?: number
  onChange?: SetSlide | undefined
  onOverflow?: (over: number) => void
  below?: Element | null | undefined
  label?: string
  className?: string
  skeleton?: boolean
}

export function SlideView({ slide, language = deckLanguage([slide]), number, chain = ALONE, section, onChange, onOverflow, below, label, className = '', skeleton = false }: Props) {
  const frame = useSlideScale()
  const editable = !!onChange
  const set: SetSlide = changes => onChange?.(changes)
  const Body = LAYOUTS[slide.layout] || ActionBody
  return (
    <div ref={frame} className={'dk-slide ' + className} data-layout={slide.layout} role={editable ? 'group' : label === '' ? undefined : 'img'}
      aria-hidden={label === '' || undefined} aria-label={label === '' ? undefined : label || `Slide ${number}: ${slide.title || 'Untitled'}`}>
      <div className="dk-slide-canvas">
        <div className="dk-slide-page">
          {slide.layout !== 'title' && slide.layout !== 'section' && <span className="dk-slide-tracker" aria-hidden="true" />}
          <Skeleton.Provider value={skeleton && !editable}>
            <Body slide={slide} language={language} editable={editable} set={set} section={section} onOverflow={onOverflow} below={below} chain={chain} />
          </Skeleton.Provider>
          {slide.layout !== 'title' && (
            <footer className="dk-slide-foot">
              {editable
                ? <Input bare className="dk-slide-source" value={slide.source} placeholder="Add a source footnote" aria-label="Source"
                  onChange={e => set({ source: e.target.value })} />
                : <span className="dk-slide-source">{slide.source}</span>}
              <span className="dk-slide-num">{number}</span>
            </footer>
          )}
        </div>
      </div>
    </div>
  )
}

const TITLE_HINTS: Partial<Record<SlideLayout, string>> = { title: 'Deck title', section: 'Section name' }

function Title({ slide, editable, set, className = 'dk-slide-title' }: Pick<BodyProps, 'slide' | 'editable' | 'set'> & { className?: string }) {
  const skeleton = useContext(Skeleton)
  if (!editable) {
    if (slide.title) return <h2 className={className}>{slide.title}</h2>
    return skeleton ? <div className={className}><Bar className="dk-skel-title" /></div> : null
  }
  return (
    <Textarea bare autoSize rows={1} className={className} value={slide.title} placeholder={TITLE_HINTS[slide.layout] || 'Write the message of this slide'}
      aria-label="Slide title" onChange={e => set({ title: e.target.value.replace(/\n/g, ' ') })}
      onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
  )
}

type LinesProps = {
  text: string
  editable: boolean
  onChange: (text: string) => void
  label: string
  className: string
  placeholder: string
}

function Lines({ text, editable, onChange, label, className, placeholder }: LinesProps) {
  const skeleton = useContext(Skeleton)
  if (!editable) {
    const shown = text.split('\n').filter(Boolean)
    return <div className={className}>{shown.length ? shown.map((line, i) => <p key={i}>{line}</p>) : skeleton && <Bar />}</div>
  }
  return <Textarea bare autoSize rows={1} className={className} value={text} placeholder={placeholder} aria-label={label}
    onChange={e => onChange(e.target.value)} />
}

type BulletsProps = {
  text: string
  editable: boolean
  onChange?: ((text: string) => void) | undefined
  label?: string
  className?: string
}

const POINTS_FLOOR = 10 / 16.8
const POINTS_STEPS = 12

function fitPoints(list: HTMLElement, more: HTMLElement, editable: boolean) {
  const points = [...list.children] as HTMLElement[]
  const fields = [...list.querySelectorAll('textarea')]
  const fits = () => list.scrollHeight <= list.clientHeight + 1
  const scale = (step: number) => {
    list.style.setProperty('--dk-points-scale', String(1 - (1 - POINTS_FLOOR) * step / POINTS_STEPS))
    fitHeights(fields)
    return fits()
  }
  const { scrollTop } = list
  if (list.style.length || more.textContent) {
    more.textContent = ''
    delete list.dataset['over']
    for (const point of points) delete point.dataset['off']
    list.style.removeProperty('--dk-points-scale')
    fitHeights(fields)
  }
  if (!list.clientHeight || fits()) return
  for (let step = 1; step <= POINTS_STEPS; step++) if (scale(step)) return
  more.textContent = pointsMore(points.length)
  const room = list.offsetTop + list.clientHeight + 1
  const off = points.filter(point => point.offsetTop + point.offsetHeight > room)
  more.textContent = pointsMore(off.length)
  list.dataset['over'] = ''
  if (!editable) for (const point of off) point.dataset['off'] = ''
  const at = points.find(point => point.contains(document.activeElement))
  const top = at ? at.offsetTop - list.offsetTop : 0
  list.scrollTop = at ? Math.min(top, Math.max(scrollTop, top + at.offsetHeight - list.clientHeight)) : scrollTop
}

function SlidePoints(props: BulletsProps) {
  const box = useRef<HTMLDivElement>(null)
  const { editable = false } = props
  const fit = () => {
    const list = box.current?.querySelector('ul')
    if (list) fitPoints(list, box.current!.querySelector('p')!, editable)
  }
  useLayoutEffect(fit)
  useEffect(() => {
    document.fonts.addEventListener('loadingdone', fit)
    return () => document.fonts.removeEventListener('loadingdone', fit)
  }, [editable]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={box} className="dk-slide-points"><Bullets {...props} /><p className="dk-slide-points-more" /></div>
}

export function Bullets({ text, editable, onChange, label = 'Point', className = 'dk-slide-bullets' }: BulletsProps) {
  const list = useRef<HTMLUListElement>(null)
  const next = useRef<{ index: number; caret: number } | null>(null)
  const lines = text ? text.split('\n') : ['']
  const latest = useRef({ text, onChange })
  const undo = useRef<ReturnType<typeof toast>>(undefined)
  useLayoutEffect(() => { latest.current = { text, onChange } })
  useLayoutEffect(() => () => undo.current?.(), [])
  const skeleton = useContext(Skeleton)
  useLayoutEffect(() => {
    if (!next.current) return
    const field = list.current?.querySelectorAll('textarea')[next.current.index]
    field?.focus()
    field?.setSelectionRange(next.current.caret, next.current.caret)
    next.current = null
  })
  if (!editable) {
    const shown = lines.filter(Boolean)
    if (!shown.length && skeleton) return <ul className={className}><li><Bar /></li><li><Bar className="dk-skel-short" /></li></ul>
    return <ul className={className}>{shown.map((line, i) => <li key={i}>{line}</li>)}</ul>
  }
  const focus = (index: number, caret = 0) => { next.current = { index, caret } }
  const write = (next: string[]) => onChange!(next.join('\n'))
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>, at: number) => {
    const points = pastedPoints(e.clipboardData.getData('text/plain'))
    if (!points) return
    e.preventDefault()
    const was = lines[at]!
    const { selectionStart: from, selectionEnd: to } = e.currentTarget
    const pasted = withPoints(lines, at, from, to, points)
    write(pasted.lines)
    focus(at + points.length - 1, points.at(-1)!.length)
    undo.current = toast(`Pasted ${counted(points.length, 'point')}`, { replaceKey: 'dk-points-paste', action: 'Undo', onAction: () => {
      const back = withoutPoints(latest.current.text.split('\n'), at, pasted.added, was)
      if (back) latest.current.onChange!(back.join('\n'))
      else toast('These points changed again, so they stay as they are.', { replaceKey: 'dk-points-paste' })
    } })
  }
  return (
    <ul className={className} ref={list}>
      {lines.map((line, i) => (
        <li key={i}>
          <Textarea bare autoSize rows={1} value={line} placeholder={i === 0 ? 'Add a point' : ''} aria-label={`${label} ${i + 1}`}
            onChange={e => write(lines.map((l, j) => j === i ? e.target.value.replace(/\n/g, ' ') : l))}
            onPaste={e => paste(e, i)}
            onKeyDown={e => {
              const field = e.currentTarget
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                const at = field.selectionStart
                write([...lines.slice(0, i), line.slice(0, at), line.slice(at), ...lines.slice(i + 1)])
                focus(i + 1)
              } else if (e.key === 'Backspace' && field.selectionStart === 0 && field.selectionEnd === 0 && i > 0) {
                e.preventDefault()
                write([...lines.slice(0, i - 1), lines[i - 1]! + line, ...lines.slice(i + 1)])
                focus(i - 1, lines[i - 1]!.length)
              }
            }} />
        </li>
      ))}
    </ul>
  )
}

function TitleBody({ slide, editable, set }: BodyProps) {
  return (
    <div className="dk-slide-cover">
      <span className="dk-slide-band" aria-hidden="true" />
      <Title slide={slide} editable={editable} set={set} className="dk-slide-title dk-slide-cover-title" />
      <Lines text={slide.body} editable={editable} onChange={body => set({ body })} label="Subtitle" placeholder="Client, purpose and date"
        className="dk-slide-subtitle" />
    </div>
  )
}

function SectionBody({ slide, editable, set, section }: BodyProps) {
  return (
    <div className="dk-slide-section">
      <span className="dk-slide-section-no">{String(section || 1).padStart(2, '0')}</span>
      <Title slide={slide} editable={editable} set={set} className="dk-slide-title dk-slide-section-title" />
      <Lines text={slide.body} editable={editable} onChange={body => set({ body })} label="Section summary" placeholder="What this section proves"
        className="dk-slide-subtitle" />
    </div>
  )
}

function ActionBody({ slide, editable, set }: BodyProps) {
  return (
    <>
      <Title slide={slide} editable={editable} set={set} />
      <div className="dk-slide-rule" />
      <SlidePoints text={slide.body} editable={editable} onChange={body => set({ body })} />
    </>
  )
}

const MOST_LABELS = 12
const PLOT_WIDTH = 57.5
const CHAR_WIDTH = 0.62

const widest = (pieces: string[], size: number) => Math.max(0, ...pieces.map(w => w.length)) * CHAR_WIDTH * size
const VALUE_SIZE = 1.45

function labelled(points: ChartPoint[], values: string[]) {
  const n = points.length
  const need = Math.max(widest(points.flatMap(p => p.label.split(/\s+/)), 1.25), widest(values.flatMap(v => v.split('\u00a0')), VALUE_SIZE))
  const gap = Math.min(3, Math.max(0.5, 36 / n))
  const slot = (PLOT_WIDTH + gap) / n
  const step = Math.max(Math.ceil(n / MOST_LABELS), Math.ceil(need / slot))
  const room = step > 1 ? step * (slot - gap) : slot
  const unitLine = values.some(v => v.includes('\u00a0')) && widest(values, VALUE_SIZE) > room
  if (step <= 1) return { step: 1, unitLine, axis: () => true, value: () => true }
  const peak = points.reduce((best, p, i) => Math.abs(p.value) > Math.abs(points[best]!.value) ? i : best, 0)
  const axis = (i: number) => (n - 1 - i) % step === 0
  const value = (i: number) => i === peak || axis(i) && (axis(peak) || Math.abs(i - peak) >= step)
  return { step, unitLine, axis, value }
}

function ValueText({ text }: { text: string }) {
  const cut = text.indexOf('\u00a0')
  if (cut < 0) return text
  return <>{text.slice(0, cut)} <span className="dk-chart-unit">{text.slice(cut + 1)}</span></>
}

type BarsProps = {
  chart: SlideChart | undefined
  format: (value: number) => string
  onAddData?: (() => void) | undefined
}

export function Bars({ chart, format, onAddData }: BarsProps) {
  const points = chartPoints(chart)
  const top = Math.max(0, ...points.map(p => p.value))
  const floor = Math.min(0, ...points.map(p => p.value))
  const span = top - floor || 1
  if (!points.length) {
    return (
      <figure className="dk-chart dk-chart-empty" aria-label={chart?.label || 'Chart with no data'}>
        <figcaption className="dk-chart-label">{chart?.label}</figcaption>
        <div className="dk-chart-plot">
          {onAddData && <Button kind="secondary" size="sm" icon="plus" className="dk-chart-add" onClick={onAddData}>Add data</Button>}
        </div>
      </figure>
    )
  }
  const values = points.map(p => format(p.value))
  const { step, unitLine, axis, value } = labelled(points, values)
  const chartStyle: ChartStyle = { '--n': points.length, '--step': step }
  const zeroStyle: ZeroStyle = { '--zero': -floor / span }
  return (
    <figure className="dk-chart" aria-label={chart!.label} data-step={step > 1 || undefined} data-single={points.length === 1 || undefined} data-unit-line={unitLine || undefined}
      style={chartStyle}>
      <figcaption className="dk-chart-label">{chart!.label}</figcaption>
      <div className="dk-chart-plot" data-below={floor < 0 || undefined} style={zeroStyle}>
        {points.map((p, i) => (
          <div key={i} className="dk-chart-col">
            <span className={'dk-chart-bar' + (isEstimate(p.label) ? ' estimate' : '') + (p.value < 0 ? ' below' : '')} style={{ height: (Math.abs(p.value) / span) * 100 + '%' }}>
              <span className="dk-chart-value" data-thin={!value(i) || undefined}><ValueText text={values[i]!} /></span>
            </span>
          </div>
        ))}
      </div>
      <div className="dk-chart-axis">
        {points.map((p, i) => <span key={i} title={p.label} data-thin={!axis(i) || undefined} style={step > 1 ? indexStyle(i) : undefined}>{p.label}</span>)}
      </div>
    </figure>
  )
}

function addFirstPoint(slide: Slide, set: SetSlide) {
  set({ chart: { label: '', unit: '', ...slide.chart, series: [{ label: '', value: 0 }] } })
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-chart-data="${slide.id}"] [data-row="0"] [data-field="label"]`)?.focus())
}

function ChartBody({ slide, language, editable, set }: BodyProps) {
  return (
    <>
      <Title slide={slide} editable={editable} set={set} />
      <div className="dk-slide-rule" />
      <div className="dk-slide-chartrow">
        <Bars chart={slide.chart} format={chartValuesShown(slide)} onAddData={editable ? () => addFirstPoint(slide, set) : undefined} />
        <aside className="dk-slide-takeaway">
          <span className="dk-slide-kicker">{TAKEAWAY[language]}</span>
          <Lines text={slide.body} editable={editable} onChange={body => set({ body })} label="Takeaway" placeholder="One-line takeaway"
            className="dk-slide-takeaway-text" />
        </aside>
      </div>
    </>
  )
}

function ColumnsBody({ slide, editable, set }: BodyProps) {
  const skeleton = useContext(Skeleton)
  const columns = slide.columns || []
  const setColumn = (i: number, changes: Partial<SlideColumn>) => set({ columns: withColumn(columns, i, changes) })
  return (
    <>
      <Title slide={slide} editable={editable} set={set} />
      <div className="dk-slide-rule" />
      <div className="dk-slide-columns">
        {columns.map((c, i) => (
          <section key={i} className="dk-slide-column">
            {editable
              ? <Input bare className="dk-slide-colhead" value={c.heading} aria-label={`Column ${i + 1} heading`} placeholder="Heading"
                onChange={e => setColumn(i, { heading: e.target.value })} />
              : c.heading
                ? <h3 className="dk-slide-colhead">{c.heading}</h3>
                : <div className="dk-slide-colhead">{skeleton && <Bar className="dk-skel-short" />}</div>}
            <SlidePoints text={c.text} editable={editable} label={`Column ${i + 1} point`} onChange={text => setColumn(i, { text })} />
          </section>
        ))}
      </div>
    </>
  )
}

const TABLE_FLOOR = 1 / 1.6

function fitHeights(fields: HTMLTextAreaElement[]) {
  for (const field of fields) field.style.height = 'auto'
  const heights = fields.map(field => field.scrollHeight + field.offsetHeight - field.clientHeight)
  fields.forEach((field, i) => { field.style.height = heights[i] + 'px' })
}

function measureTable(table: HTMLTableElement) {
  const page = table.closest<HTMLElement>('.dk-slide-page')!
  const foot = page.querySelector<HTMLElement>('.dk-slide-foot')
  const limit = page.clientHeight - parseFloat(getComputedStyle(page).paddingBottom) - (foot?.offsetHeight || 0)
  const top = table.offsetTop
  const rows = [...table.tBodies[0]!.rows].map(tr => top + tr.offsetTop + tr.offsetHeight)
  return { limit, top, bottom: top + table.offsetHeight, rows }
}

type Fit = { key: string; fonts: number; scale: number; shown: number; over: number; done: boolean }

function useTableFit(table: RefObject<HTMLTableElement | null>, key: string, count: number, editable: boolean) {
  const [fit, setFit] = useState<Fit>({ key, fonts: 0, scale: 1, shown: count, over: 0, done: false })
  const [fonts, setFonts] = useState(0)
  const current: Fit = fit.key === key && fit.fonts === fonts ? fit : { key, fonts, scale: 1, shown: count, over: 0, done: false }
  if (current !== fit) setFit(current)
  useEffect(() => {
    const again = () => setFonts(n => n + 1)
    document.fonts.addEventListener('loadingdone', again)
    return () => document.fonts.removeEventListener('loadingdone', again)
  }, [])
  useLayoutEffect(() => {
    const node = table.current
    if (current !== fit || fit.done || !node) return
    fitHeights([...node.querySelectorAll('textarea')])
    const m = measureTable(node)
    if (m.bottom <= m.limit + .5) return setFit({ ...fit, done: true })
    if (fit.scale > TABLE_FLOOR + .001) return setFit({ ...fit, scale: Math.max(TABLE_FLOOR, fit.scale * Math.min((m.limit - m.top) / (m.bottom - m.top), .97)) })
    const fitting = m.rows.filter(bottom => bottom <= m.limit + .5).length
    const shown = Math.max(0, fitting - 1)
    setFit({ ...fit, shown, over: count - shown, done: true })
  })
  return current
}

function useColumns(table: RefObject<HTMLTableElement | null>, fit: Fit) {
  const [columns, setColumns] = useState<number[] | null>(null)
  useLayoutEffect(() => {
    const node = table.current
    if (!node || !fit.done || !fit.over) return
    const width = node.getBoundingClientRect().width
    const next = [...node.tHead!.rows[0]!.cells].map(th => th.getBoundingClientRect().width / width * 100)
    if (JSON.stringify(next) !== JSON.stringify(columns)) setColumns(next)
  })
  return columns
}

function scroller(node: Element) {
  for (let at = node.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at
  }
  return null
}

function keepInView(e: FocusEvent<HTMLDivElement>) {
  const field = e.target as Element
  requestAnimationFrame(() => {
    const box = scroller(field)
    const row = field.closest('tr')
    const caption = field.closest('table')?.caption
    if (!box || !row || !caption) return
    const view = box.getBoundingClientRect(), at = row.getBoundingClientRect(), label = caption.getBoundingClientRect()
    const top = at.bottom - label.top <= view.height ? label.top : at.top
    if (at.bottom > view.bottom) box.scrollTop += at.bottom - view.bottom
    else if (top < view.top) box.scrollTop -= view.top - top
  })
}

function TableBody({ slide, editable, set, onOverflow, below, chain }: BodyProps) {
  const table = slide.table!
  const { columns, rows } = table
  const numeric = numericColumns(table)
  const act = useTableActions(table, next => set({ table: next }), slide.id, editable)
  const skeleton = useContext(Skeleton)
  const tableRef = useRef<HTMLTableElement>(null)
  const fit = useTableFit(tableRef, fitKey(slide), rows.length, editable)
  const settled = useRef(fit)
  if (fit.done) settled.current = fit
  const last: Pick<Fit, 'shown' | 'over'> & { scale?: number } = settled.current.done ? settled.current : { shown: rows.length, over: 0 }
  useEffect(() => { if (fit.done) onOverflow?.(fit.over) }, [fit.done, fit.over]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (!editable && fit.done) tellFit(slide, fit.scale) }, [editable, fit.done, fit.key, fit.scale]) // eslint-disable-line react-hooks/exhaustive-deps
  const shared = useSyncExternalStore(onFits, () => chain.length > 1 ? chainScale(chain) : 1)
  const scale = fit.done ? Math.min(fit.scale, shared) : fit.scale
  useLayoutEffect(() => { if (editable && fit.done) fitHeights([...tableRef.current!.querySelectorAll('textarea')]) }, [editable, fit.done, fit.key, scale])
  const geo = useColumns(tableRef, fit)
  const shown = fit.done ? rows.slice(0, fit.shown) : rows
  const fitStyle: TableStyle = { '--dk-table-scale': scale }
  const offStyle: TableStyle = { '--dk-table-scale': last.scale }
  const cell = (Tag: 'th' | 'td', row: number, column: number, value: string, onValue: (value: string) => void, name: string, props: { scope?: 'col'; className: string | undefined }) => {
    if (!editable) return <Tag key={column} {...props}>{value || (skeleton && <Bar />)}</Tag>
    return (
      <ContextMenu as={Tag} key={column} {...props} items={() => cellItems(table, act, row, column)}>
        <Textarea bare autoSize rows={1} value={value} aria-label={name} data-cell={cellKey(row, column)} onChange={e => onValue(oneLine(e.target.value))}
          onKeyDown={e => cellKeyDown(e, table, act, row, column)} onPaste={e => cellPaste(e, act, row, column)} />
      </ContextMenu>
    )
  }
  return (
    <>
      <Title slide={slide} editable={editable} set={set} />
      <div className="dk-slide-rule" />
      <table ref={tableRef} className="dk-slide-table" data-table={editable ? slide.id : undefined} style={fitStyle}>
        <thead><tr>{columns.map((h, c) => cell('th', -1, c, h, v => act.edit(withHeading(table, c, v)), `Column ${c + 1} heading`, { scope: 'col', className: numeric[c] ? 'num' : undefined }))}</tr></thead>
        <tbody>
          {shown.map((row, r) => (
            <tr key={r}>{row.map((v, c) => cell('td', r, c, v, value => act.edit(withCell(table, r, c, value)), `Row ${r + 1}, ${columns[c] || 'column ' + (c + 1)}`, { className: numeric[c] ? 'num' : undefined }))}</tr>
          ))}
        </tbody>
        {fit.done && fit.over > 0 && <tfoot><tr className="dk-slide-more"><td colSpan={columns.length}>{rowsMore(fit.over)}</td></tr></tfoot>}
      </table>
      {editable && below && last.over > 0 && geo && createPortal(
        <div className="dk-off" onFocus={keepInView}>
          <table className="dk-slide-table" data-table={slide.id} style={offStyle}>
            <caption>Not on the slide <span className="dk-off-count">{rowsOff(last.over)}</span></caption>
            <colgroup>{geo.map((w, c) => <col key={c} style={{ width: w + '%' }} />)}</colgroup>
            <tbody>
              {rows.slice(last.shown).map((row, i) => {
                const r = last.shown + i
                return <tr key={r}>{row.map((v, c) => cell('td', r, c, v, value => act.edit(withCell(table, r, c, value)), `Row ${r + 1}, ${columns[c] || 'column ' + (c + 1)}`, { className: numeric[c] ? 'num' : undefined }))}</tr>
              })}
            </tbody>
          </table>
        </div>, below)}
    </>
  )
}

const LAYOUTS: Record<SlideLayout, (props: BodyProps) => ReactNode> = { title: TitleBody, section: SectionBody, action: ActionBody, chart: ChartBody, twoColumn: ColumnsBody, table: TableBody }

export const sectionNumber = (slides: readonly object[], index: number) => slides.slice(0, index + 1).filter(s => 'layout' in s && s.layout === 'section').length

export function ChainFits({ chain, shown }: { chain: readonly Slide[]; shown: string | undefined }) {
  const unknown = () => chain.filter(slide => slide.id !== shown && fitOf(slide) === undefined)
  useSyncExternalStore(onFits, () => unknown().length)
  return <div className="dk-slide-measure" aria-hidden="true" inert>{unknown().map(slide => <SlideView key={slide.id} slide={slide} number={1} label="" />)}</div>
}
