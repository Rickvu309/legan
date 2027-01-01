import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Button, Input, Icon, IconButton, Menu, usePopover } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { rememberPosition, restorePosition } from './DocViews.tsx'
import { GRID_INSET } from './letterhead.ts'
import { filePages, fontStack, linkedIn, namesFor, paginate, typeStyle } from './documentPages.ts'
import type { Names, PageBlock } from './documentPages.ts'
import { px } from './pageLook.ts'
import { srcOf } from './PictureBlock.tsx'
import type { PageLook, PageSetup } from './pageLook.ts'
import { templateOf } from './documentWork.ts'
import { toHtml } from './richText.ts'
import { scrollerOf } from './scroller.ts'
import './pageFont.css'

const BOXED: ReadonlySet<string> = new Set(['callout', 'code'])

type PageVars = CSSProperties & Record<`--dl-${string}`, string | number>

const pageColors = ({ colors: c }: PageLook): PageVars => ({
  '--dl-ink': '#' + c.body, '--dl-title': '#' + c.title, '--dl-caption': '#' + c.caption, '--dl-rule': '#' + c.rule, '--dl-hair': '#' + c.hair,
  '--dl-head': c.tableHead.fill ? '#' + c.tableHead.fill : 'transparent', '--dl-head-ink': '#' + c.tableHead.text, '--dl-link': '#' + c.link, '--dl-accent': '#' + c.accent, '--dl-panel': '#' + c.panel,
})

const spaced = ({ before, after }: { before: number; after: number }): CSSProperties => ({ paddingTop: before + 'pt', paddingBottom: after + 'pt' })

function PrintPicture({ file, size }: { file: string; size: { width: number; height: number } }) {
  const [lost, setLost] = useState(false)
  const src = srcOf(file)
  const box = { width: size.width + 'pt', height: size.height + 'pt' }
  if (!src || lost) return <div className="dl-lost" style={box}>Picture can’t be shown. Its file can’t be opened.</div>
  return <img src={src} alt="" style={box} onError={() => setLost(true)} />
}

function PrintBlock({ b, setup: { types, paper, look } }: { b: PageBlock; setup: PageSetup }) {
  const style = { marginTop: b.before + 'pt' }
  if (b.type === 'grid') return (
    <div className="dl-grid" data-block={b.id} style={{ ...style, gridTemplateColumns: b.widths.map(w => w + 'pt').join(' ') }}>
      {b.cells.map((lines, i) => <div key={i} style={{ paddingInline: b.widths.length > 1 ? GRID_INSET + 'pt' : 0 }}>{lines.map((line, j) => (
        <p key={j} style={{ ...typeStyle(line.style, paper.font), ...spaced(line.style) }}>
          {line.rule ? <span className="dl-line" style={{ width: line.rule * 100 + '%' }}>&nbsp;</span> : line.text || ' '}
        </p>
      ))}</div>)}
    </div>
  )
  if (b.type === 'table') return (
    <table className="dl-table" data-block={b.id} style={{ ...style, ...typeStyle(types.cell, paper.font), width: b.widths.reduce((sum, w) => sum + w, 0) + 'pt' }}>
      <colgroup>{b.widths.map((w, i) => <col key={i} style={{ width: w + 'pt' }} />)}</colgroup>
      <tbody>{b.rows.map((row, i) => {
        const Cell = b.hasHeader && !i ? 'th' : 'td'
        return <tr key={i} data-total={b.total && i === b.rows.length - 1 ? '' : undefined}>{row.map((cell, j) => <Cell key={j} data-number={b.right[j] ? '' : undefined}>{b.cells[i]![j]!.length ? <span dangerouslySetInnerHTML={{ __html: toHtml(b.cells[i]![j]!) }} /> : cell || ' '}</Cell>)}</tr>
      })}</tbody>
    </table>
  )
  if (b.type === 'picture') {
    const alt = b.alt.trim()
    return (
      <figure className="dl-picture" data-block={b.id} style={{ ...style, ...typeStyle(types.p, paper.font) }}>
        <PrintPicture key={b.file} file={b.file} size={b.size} />
        {alt && <figcaption>{alt}</figcaption>}
      </figure>
    )
  }
  const tags: Record<string, 'h1' | 'h2' | 'h3' | 'blockquote' | 'pre'> = { title: 'h1', h1: 'h2', h: 'h2', h3: 'h3', quote: 'blockquote', code: 'pre' }
  const Tag = tags[b.type] || 'p'
  const format = b.rest && b.type === 'p' ? { ...types.p, first: 0 } : types[b.type]
  return (
    <Tag data-block={b.id} className={'dl-' + b.type} data-rule={b.rule ? '' : undefined} style={{
      ...style, ...typeStyle(format, paper.font), ...(BOXED.has(b.type) ? {} : { paddingLeft: (format.indent || 0) + 'pt', paddingRight: (format.right || 0) + 'pt' }), color: format.color,
    }}>
      {b.mark && <span className="dl-marker">{b.mark}</span>}
      {b.runs ? <span dangerouslySetInnerHTML={{ __html: toHtml(b.runs) }} /> : b.text || ' '}
    </Tag>
  )
}

const steps = [25, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200]
type ZoomMode = 'auto' | 'page' | 'width' | number

type PageControlsProps = { number: number; total: number; go: (n: number) => void; mode: ZoomMode | undefined; scale: number; zoom: (mode: ZoomMode | undefined) => void }

function PageControls({ number, total, go, mode, scale, zoom }: PageControlsProps) {
  const pick = usePopover<HTMLButtonElement>()
  const [pageInput, setPageInput] = useState<string | null>(null)
  function submitPage(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pageInput) go(Math.max(1, Math.min(total, Number(pageInput))))
    e.currentTarget.querySelector('input')!.blur()
  }
  const percent = Math.round(scale * 100)
  const smaller = steps.findLast(v => v < percent), bigger = steps.find(v => v > percent)
  const zooms: ZoomMode[] = ['page', 'width', 75, 100, 125, 150, 200]
  return (
    <div className="dl-controls" role="group" aria-label="Page controls">
      {total > 1 && <IconButton icon="arrowLeft" label="Previous page" disabled={number === 1} onClick={() => go(number - 1)} />}
      <form className="dl-count" onSubmit={submitPage}>
        {total === 1 ? 1 : <Input bare aria-label="Page number" inputMode="numeric" value={pageInput ?? number}
          style={{ width: Math.max(2, String(total).length) + 'ch' }}
          onFocus={e => e.target.select()} onBlur={() => setPageInput(null)}
          onChange={e => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
          onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur() }} />}
        <span>/</span> {total}
      </form>
      {total > 1 && <IconButton icon="arrowRight" label="Next page" disabled={number === total} onClick={() => go(number + 1)} />}
      <i />
      <IconButton icon="wsMinus" label="Zoom out" disabled={!smaller} onClick={() => zoom(smaller)} />
      <Button kind="ghost" className="dl-percent" ref={pick.ref} aria-expanded={pick.open} aria-label={'Zoom, ' + percent + '%'} onClick={pick.toggle}>
        {percent}% <Icon name="caretDown" />
      </Button>
      {pick.open && <Menu anchor={pick.anchor} align="end" width={158} onClose={pick.close} items={
        zooms.map(id => ({
          id: String(id), label: id === 'page' ? 'Fit page' : id === 'width' ? 'Fit width' : id + '%',
          checked: mode === id || (mode === 'auto' && id === (scale < 1 ? 'width' : 100)), onSelect: () => zoom(id),
        }))
      } />}
      <IconButton icon="plusSmall" label="Zoom in" disabled={!bigger} onClick={() => zoom(bigger)} />
    </div>
  )
}

const FONT_WAIT = 4000
const frame = () => new Promise(done => requestAnimationFrame(done))

async function fontsSettled() {
  await frame()
  await frame()
  await Promise.race([document.fonts.ready, new Promise(done => setTimeout(done, FONT_WAIT))])
}

const PICTURE_WAIT = 10_000
const picturesSettled = (root: HTMLElement | null) => Promise.race([
  Promise.all([...root?.querySelectorAll('img') ?? []].map(image => image.decode().catch(() => undefined))),
  new Promise(done => setTimeout(done, PICTURE_WAIT)),
])

type LayoutProps = {
  doc: Parameters<typeof filePages>[0] & Parameters<typeof templateOf>[0]
  controls: RefObject<HTMLElement | null>
  root: RefObject<HTMLDivElement | null>
  position: RefObject<ReturnType<typeof rememberPosition> | null>
  print: boolean
  onPrinted: () => void
}

export function DocLayout({ doc, controls, root, position, print, onPrinted }: LayoutProps) {
  const { title, body, fields, guidelines, project } = doc
  const template = useStore(s => templateOf(doc, s))
  const linked = useMemo(() => linkedIn(body), [body])
  const names = useStore(s => namesFor(linked, project, s))
  const { setup, blocks } = useMemo(() => filePages({ title, body, fields, guidelines, project }, JSON.parse(names) as Names, template), [title, body, fields, guidelines, project, names, template])
  const [fontsIn, setFontsIn] = useState(0)
  useEffect(() => {
    const arrived = () => setFontsIn(n => n + 1)
    document.fonts.addEventListener('loadingdone', arrived)
    return () => document.fonts.removeEventListener('loadingdone', arrived)
  }, [])
  const width = px(setup.paper.width), height = px(setup.paper.height)
  const probe = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<PageBlock[][]>([])
  const [mode, setMode] = useState<ZoomMode | undefined>('auto')
  const [scale, setScale] = useState(1)
  const [number, setNumber] = useState(1)
  const pane = () => scrollerOf(root.current)!
  const seen = useRef<{ at: number; place: ReturnType<typeof rememberPosition> } | null>(null)
  useLayoutEffect(() => {
    if (root.current!.childElementCount && !position.current) {
      const read = seen.current?.at === scrollerOf(root.current)!.scrollTop ? seen.current.place : rememberPosition(root.current!, { keepGap: true })
      if (!read.top && !read.end) position.current = read
    }
    setPages(paginate(blocks, probe.current!, setup))
    probe.current!.textContent = ''
  }, [blocks, setup, fontsIn, root, position])
  useLayoutEffect(() => {
    const el = pane()
    const resize = () => {
      const fit = (el.clientWidth - 40) / width
      const next = typeof mode === 'number' ? mode / 100 : mode === 'page' ? Math.min(fit, (el.clientHeight - 40) / height) : mode === 'width' ? fit : Math.min(1, fit)
      const value = Math.max(0.1, next)
      if (value !== scale && pages.length && !position.current) position.current = rememberPosition(root.current!)
      setScale(value)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [mode, scale, pages])
  useLayoutEffect(() => {
    if (!pages.length) return
    const el = pane()
    restorePosition(root.current!, position)
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
    const sync = () => {
      const pitch = height * scale + 20
      const page = Math.floor((el.scrollTop + Math.min(pitch, el.clientHeight) / 2) / pitch) + 1
      const bottom = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1
      setNumber(bottom ? pages.length : Math.min(page, pages.length))
      seen.current = { at: el.scrollTop, place: rememberPosition(root.current!, { keepGap: true }) }
    }
    sync()
    el.addEventListener('scroll', sync)
    return () => el.removeEventListener('scroll', sync)
  }, [pages, scale])
  const [settled, setSettled] = useState(false)
  const drawn = pages.length > 0
  useEffect(() => {
    if (!print || !drawn) return
    let live = true
    void fontsSettled().then(() => picturesSettled(root.current)).then(() => {
      if (!live) return
      setFontsIn(n => n + 1)
      setSettled(true)
    })
    return () => { live = false; setSettled(false) }
  }, [print, drawn, root])
  useEffect(() => {
    if (!print || !settled) return
    const frame = requestAnimationFrame(() => { window.print(); onPrinted() })
    return () => cancelAnimationFrame(frame)
  }, [print, settled, pages, onPrinted])
  const layoutStyle: CSSProperties & { '--dl-scale': number } = { '--dl-scale': scale }
  return (
    <>
      <div className="dl-probe" ref={probe} aria-hidden="true" />
      <div className="dl" data-printing={print ? '' : undefined} ref={root} role="region" aria-label="Pages" tabIndex={0} style={layoutStyle}>
        {pages.map((page, n) => (
          <div className="dl-sheet" key={n} style={{ width: width * scale, height: height * scale }}>
            <section className="dl-page" aria-label={`Page ${n + 1} of ${pages.length}`} style={{
              ...pageColors(setup.look), width: setup.paper.width + 'pt', height: setup.paper.height + 'pt', fontFamily: fontStack(setup.paper.font),
              padding: `${setup.paper.margins.top}pt ${setup.paper.margins.right}pt ${setup.paper.margins.bottom}pt ${setup.paper.margins.left}pt`,
            }}>
              {setup.look.running && doc.title && n > 0 && <div className="dl-running" style={{ top: setup.look.number.edge + 'mm', left: setup.paper.margins.left + 'pt', right: setup.paper.margins.right + 'pt' }}>{doc.title}</div>}
              {page.map((b, i) => <PrintBlock key={i} b={b} setup={setup} />)}
              {(n > 0 || setup.look.number.first) && <div className="dl-number" aria-label={`Page number ${n + 1}`} style={{
                [setup.look.number.at === 'header' ? 'top' : 'bottom']: setup.look.number.edge + 'mm', left: setup.paper.margins.left + 'pt', right: setup.paper.margins.right + 'pt',
                textAlign: setup.look.number.align, fontSize: setup.look.number.size + 'pt', color: '#' + setup.look.number.color,
              }}>{n + 1}</div>}
            </section>
          </div>
        ))}
      </div>
      {!!pages.length && controls.current && createPortal(<PageControls number={number} total={pages.length} scale={scale} mode={mode} zoom={setMode}
        go={n => { pane().scrollTop = (n - 1) * (height * scale + 20) }} />, controls.current)}
    </>
  )
}
