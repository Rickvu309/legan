import { useLayoutEffect, useRef } from 'react'
import { Input, Textarea } from '../../design-system'
import './SlideView.css'

// The slide renderer. Everything that draws a slide lives here so the existing PPTX engine can replace it later:
// it takes one slide and returns a 16:9 page. Sizes use container units, so a thumbnail, the canvas and
// present mode are the same drawing at different widths. With `onChange` the text is edited in place.
// An empty `label` hides a decorative copy, such as a thumbnail, from assistive technology.
export function SlideView({ slide, number, section, onChange, label, className = '' }) {
  const editable = !!onChange
  const set = changes => onChange?.(changes)
  const Body = LAYOUTS[slide.layout] || ActionBody
  return (
    <div className={'bd-slide ' + className} data-layout={slide.layout} role={editable ? 'group' : label === '' ? undefined : 'img'}
      aria-hidden={label === '' || undefined} aria-label={label === '' ? undefined : label || `Slide ${number}: ${slide.title || 'Untitled'}`}>
      <div className="bd-slide-page">
        {slide.layout !== 'title' && slide.layout !== 'section' && <span className="bd-slide-tracker" aria-hidden="true" />}
        <Body slide={slide} editable={editable} set={set} section={section} />
        {slide.layout !== 'title' && (
          <footer className="bd-slide-foot">
            {editable
              ? <Input bare className="bd-slide-source" value={slide.source} placeholder="Add a source footnote" aria-label="Source"
                onChange={e => set({ source: e.target.value })} />
              : <span className="bd-slide-source">{slide.source}</span>}
            <span className="bd-slide-num">{number}</span>
          </footer>
        )}
      </div>
    </div>
  )
}

function Title({ slide, editable, set, className = 'bd-slide-title' }) {
  if (!editable) return <h2 className={className}>{slide.title || <span className="bd-slide-empty">Untitled</span>}</h2>
  return (
    <Textarea bare autoSize rows={1} className={className} value={slide.title} placeholder="Write the message of this slide"
      aria-label="Slide title" onChange={e => set({ title: e.target.value.replace(/\n/g, ' ') })}
      onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
  )
}

function Lines({ text, editable, onChange, label, className, placeholder }) {
  if (!editable) {
    return <div className={className}>{text.split('\n').filter(Boolean).map((line, i) => <p key={i}>{line}</p>)}</div>
  }
  return <Textarea bare autoSize rows={1} className={className} value={text} placeholder={placeholder} aria-label={label}
    onChange={e => onChange(e.target.value)} />
}

// One field per bullet: Enter starts the next bullet, Backspace on an empty bullet removes it.
function Bullets({ text, editable, onChange, label = 'Point', className = 'bd-slide-bullets' }) {
  const list = useRef(null)
  const next = useRef(null)
  const lines = text ? text.split('\n') : ['']
  // Move the caret once the new bullets have rendered, before the next key arrives.
  useLayoutEffect(() => {
    if (!next.current) return
    const field = list.current?.querySelectorAll('textarea')[next.current.index]
    field?.focus()
    field?.setSelectionRange(next.current.caret, next.current.caret)
    next.current = null
  })
  if (!editable) {
    return <ul className={className}>{lines.filter(Boolean).map((line, i) => <li key={i}>{line}</li>)}</ul>
  }
  const focus = (index, caret = 0) => { next.current = { index, caret } }
  const write = next => onChange(next.join('\n'))
  return (
    <ul className={className} ref={list}>
      {lines.map((line, i) => (
        <li key={i}>
          <Textarea bare autoSize rows={1} value={line} placeholder={i === 0 ? 'Add a point' : ''} aria-label={`${label} ${i + 1}`}
            onChange={e => write(lines.map((l, j) => j === i ? e.target.value.replace(/\n/g, ' ') : l))}
            onKeyDown={e => {
              const field = e.currentTarget
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                const at = field.selectionStart
                write([...lines.slice(0, i), line.slice(0, at), line.slice(at), ...lines.slice(i + 1)])
                focus(i + 1)
              } else if (e.key === 'Backspace' && field.selectionStart === 0 && field.selectionEnd === 0 && i > 0) {
                e.preventDefault()
                write([...lines.slice(0, i - 1), lines[i - 1] + line, ...lines.slice(i + 1)])
                focus(i - 1, lines[i - 1].length)
              }
            }} />
        </li>
      ))}
    </ul>
  )
}

function TitleBody({ slide, editable, set }) {
  return (
    <div className="bd-slide-cover">
      <span className="bd-slide-band" aria-hidden="true" />
      <Title slide={slide} editable={editable} set={set} className="bd-slide-title bd-slide-cover-title" />
      <Lines text={slide.body} editable={editable} onChange={body => set({ body })} label="Subtitle" placeholder="Client, purpose and date"
        className="bd-slide-subtitle" />
    </div>
  )
}

function SectionBody({ slide, editable, set, section }) {
  return (
    <div className="bd-slide-section">
      <span className="bd-slide-section-no">{String(section || 1).padStart(2, '0')}</span>
      <Title slide={slide} editable={editable} set={set} className="bd-slide-title bd-slide-section-title" />
      <Lines text={slide.body} editable={editable} onChange={body => set({ body })} label="Section summary" placeholder="What this section proves"
        className="bd-slide-subtitle" />
    </div>
  )
}

function ActionBody({ slide, editable, set }) {
  return (
    <>
      <Title slide={slide} editable={editable} set={set} />
      <div className="bd-slide-rule" />
      <Bullets text={slide.body} editable={editable} onChange={body => set({ body })} />
    </>
  )
}

export function Bars({ chart }) {
  const max = Math.max(...chart.series.map(p => p.value), 1)
  return (
    <figure className="bd-chart" aria-label={chart.label}>
      <figcaption className="bd-chart-label">{chart.label}</figcaption>
      <div className="bd-chart-plot">
        {chart.series.map((p, i) => (
          <div key={i} className="bd-chart-col">
            <span className={'bd-chart-bar' + (/E$/.test(p.label) ? ' estimate' : '')} style={{ height: (p.value / max) * 100 + '%' }}>
              <span className="bd-chart-value">{p.value.toLocaleString('vi-VN')}{chart.unit}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="bd-chart-axis">
        {chart.series.map((p, i) => <span key={i}>{p.label}</span>)}
      </div>
    </figure>
  )
}

function ChartBody({ slide, editable, set }) {
  return (
    <>
      <Title slide={slide} editable={editable} set={set} />
      <div className="bd-slide-rule" />
      <div className="bd-slide-chartrow">
        <Bars chart={slide.chart} />
        <aside className="bd-slide-takeaway">
          <span className="bd-slide-kicker">Key takeaway</span>
          <Lines text={slide.body} editable={editable} onChange={body => set({ body })} label="Takeaway" placeholder="One-line takeaway"
            className="bd-slide-takeaway-text" />
        </aside>
      </div>
    </>
  )
}

function ColumnsBody({ slide, editable, set }) {
  const columns = slide.columns || []
  const setColumn = (i, changes) => set({ columns: columns.map((c, j) => j === i ? { ...c, ...changes } : c) })
  return (
    <>
      <Title slide={slide} editable={editable} set={set} />
      <div className="bd-slide-rule" />
      <div className="bd-slide-columns">
        {columns.map((c, i) => (
          <section key={i} className="bd-slide-column">
            {editable
              ? <Input bare className="bd-slide-colhead" value={c.heading} aria-label={`Column ${i + 1} heading`} placeholder="Heading"
                onChange={e => setColumn(i, { heading: e.target.value })} />
              : <h3 className="bd-slide-colhead">{c.heading}</h3>}
            <Bullets text={c.text} editable={editable} label={`Column ${i + 1} point`} onChange={text => setColumn(i, { text })} />
          </section>
        ))}
      </div>
    </>
  )
}

function TableBody({ slide, editable, set }) {
  const { columns, rows } = slide.table
  const setCell = (r, c, value) => set({ table: { columns, rows: rows.map((row, i) => i === r ? row.map((v, j) => j === c ? value : v) : row) } })
  const setHead = (c, value) => set({ table: { columns: columns.map((v, j) => j === c ? value : v), rows } })
  const numeric = columns.map((_, c) => rows.some(r => r[c]) && rows.every(r => !r[c] || /^[\d.,%\s-]+$/.test(r[c])))
  const cell = (value, onValue, name) => editable
    ? <Input bare value={value} aria-label={name} onChange={e => onValue(e.target.value)} />
    : value
  return (
    <>
      <Title slide={slide} editable={editable} set={set} />
      <div className="bd-slide-rule" />
      <table className="bd-slide-table">
        <thead><tr>{columns.map((h, c) => <th key={c} scope="col" className={numeric[c] ? 'num' : undefined}>{cell(h, v => setHead(c, v), `Column ${c + 1} heading`)}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>{row.map((v, c) => <td key={c} className={numeric[c] ? 'num' : undefined}>{cell(v, value => setCell(r, c, value), `Row ${r + 1}, ${columns[c] || 'column ' + (c + 1)}`)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

const LAYOUTS = { title: TitleBody, section: SectionBody, action: ActionBody, chart: ChartBody, twoColumn: ColumnsBody, table: TableBody }

// Section slides count up through the deck: 01, 02 …
export const sectionNumber = (slides, index) => slides.slice(0, index + 1).filter(s => s.layout === 'section').length
