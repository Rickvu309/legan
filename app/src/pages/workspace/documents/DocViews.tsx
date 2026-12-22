import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, Ref, RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { Block, HeadingBlock } from '../../../../../shared/index.ts'
import { Input, Icon, IconButton, Menu, useHotkey, usePopover } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { documentContent, paginate, paper, px, types, typeStyle } from './documentPages.ts'
import type { PageBlock } from './documentPages.ts'
import { toHtml } from './richText.ts'
import { scrollerOf } from './scroller.ts'
import './DocViews.css'

type SavedPosition =
  | { top: true; end?: undefined; id?: undefined; progress?: undefined }
  | { end: true; top?: undefined; id?: undefined; progress?: undefined }
  | { id: string | undefined; progress: number; top?: undefined; end?: undefined }

function fragments(root: HTMLElement, id: string | undefined) {
  return [...root.querySelectorAll<HTMLElement>('[data-block]')].filter(el => el.dataset['block'] === id).map(el => el.getBoundingClientRect())
}
export function rememberPosition(root: HTMLElement): SavedPosition {
  const pane = scrollerOf(root)!
  if (pane.scrollTop < 2) return { top: true }
  const bounds = pane.getBoundingClientRect()
  const title = root.querySelector('[data-block="title"]')
  if (title && title.getBoundingClientRect().top >= bounds.top) return { top: true }
  const line = bounds.top + 84
  const block = [...root.querySelectorAll<HTMLElement>('[data-block]')].find(el => el.getBoundingClientRect().bottom > line)
  if (!block) return { end: true }
  const id = block.dataset['block']
  const rects = fragments(root, id)
  const total = rects.reduce((h, r) => h + r.height, 0)
  const above = rects.reduce((h, r) => h + Math.max(0, Math.min(line - r.top, r.height)), 0)
  return { id, progress: above / total }
}
export function restorePosition(root: HTMLElement, pending: { current: SavedPosition | null }) {
  const saved = pending.current
  if (!saved) return
  pending.current = null
  const pane = scrollerOf(root)!
  if (saved.top || saved.end) { pane.scrollTop = saved.end ? pane.scrollHeight : 0; return }
  const rects = fragments(root, saved.id)
  let offset = saved.progress * rects.reduce((h, r) => h + r.height, 0)
  for (const rect of rects) {
    if (offset < rect.height) {
      pane.scrollTop += rect.top + offset - pane.getBoundingClientRect().top - 84
      return
    }
    offset -= rect.height
  }
}

const shows = (el: HTMLElement) => (el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null || el.getClientRects().length > 0)

type RailOutline = { headings: { id: string; text: string; level: number }[]; jump: (id: string) => void }

type RailProps = {
  blocks: Block[]
  root: RefObject<HTMLElement | null>
  ref?: Ref<{ outline: () => RailOutline | null }>
}

export function DocRail({ blocks, root, ref }: RailProps) {
  const headings = blocks.filter((b): b is HeadingBlock => b.type === 'h' && !!b.text.trim())
  const top = Math.min(...headings.map(b => b.level || 2))
  const depthOf = (b: HeadingBlock): CSSProperties & { '--dr-depth': number } => ({ '--dr-depth': (b.level || 2) - top })
  const [active, setActive] = useState(headings[0]?.id)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const nav = useRef<HTMLElement>(null)
  const anchor = useRef<HTMLDivElement>(null)
  const jumped = useRef<number | null>(null)
  useEffect(() => {
    const pane = scrollerOf(root.current)!
    const nodes = [...root.current!.querySelectorAll<HTMLElement>('.wx-h[data-block]')]
    const sync = () => {
      if (jumped.current === pane.scrollTop) return
      jumped.current = null
      const line = pane.getBoundingClientRect().top + 120
      const atEnd = pane.scrollTop > 0 && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1
      const current = nodes.findLast(node => atEnd || node.getBoundingClientRect().top <= line) || nodes[0]
      setActive(current?.dataset['block'])
    }
    sync()
    pane.addEventListener('scroll', sync)
    return () => pane.removeEventListener('scroll', sync)
  }, [blocks, root])

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!nav.current?.contains(e.target as Node | null)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    nav.current!.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  useHotkey('escape', () => {
    setOpen(false)
    trigger.current!.focus()
  }, { enabled: open, within: nav })
  const jump = (id: string) => {
    const pane = scrollerOf(root.current)!
    const target = [...root.current!.querySelectorAll<HTMLElement>('[data-block]')].find(el => el.dataset['block'] === id)
    if (target) {
      pane.scrollTop = pane.scrollTop + target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 64
      target.focus({ preventScroll: true })
    }
    jumped.current = pane.scrollTop
    setActive(id)
    setOpen(false)
  }
  useImperativeHandle(ref, () => ({
    outline: () => headings.length < 2 || !anchor.current || shows(anchor.current) ? null
      : { headings: headings.map(b => ({ id: b.id, text: b.text, level: b.level || 2 })), jump },
  }))
  if (headings.length < 2) return null
  const ticks = headings.slice(0, 60)
  return (
    <div ref={anchor} className="dr-anchor">
      <nav ref={nav} className={'dr-rail' + (open ? ' open' : '')} aria-label="Document outline" onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => { if (!nav.current!.contains(document.activeElement)) setOpen(false) }}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
        <button ref={trigger} className="dr-trigger" aria-label="Open table of contents" aria-expanded={open}
          onClick={() => setOpen(true)} onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setOpen(true)
              requestAnimationFrame(() => nav.current?.querySelector<HTMLElement>('[aria-current]')?.focus())
            }
          }}>
          {ticks.map(b => <span key={b.id} className={b.id === active ? 'on' : ''} style={depthOf(b)} />)}
        </button>
        {open && <div className="dr-list" onKeyDown={e => {
          if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
          e.preventDefault()
          const target = e.target as HTMLElement
          const next = (e.key === 'ArrowDown' ? target.nextElementSibling : target.previousElementSibling) as HTMLElement | null
          next?.focus()
        }}>
          {headings.map(b => <button key={b.id} className={'text-fade' + ((b.level || 2) > top ? ' is-sub' : '')} style={depthOf(b)} aria-current={active === b.id ? 'location' : undefined} onClick={() => jump(b.id)}>{b.text}</button>)}
        </div>}
      </nav>
    </div>
  )
}

function PrintBlock({ b }: { b: PageBlock }) {
  const style = { marginTop: b.before + 'pt' }
  if (b.type === 'table') return (
    <table className="dl-table" data-block={b.id} style={{ ...style, ...typeStyle(types.cell) }}>
      <tbody>{b.rows.map((row, i) => {
        const Cell = b.hasHeader && !i ? 'th' : 'td'
        return <tr key={i}>{row.map((cell, j) => <Cell key={j}>{cell || ' '}</Cell>)}</tr>
      })}</tbody>
    </table>
  )
  const tags: Record<string, 'h1' | 'h2' | 'h3' | 'blockquote' | 'pre'> = { title: 'h1', h1: 'h2', h: 'h2', h3: 'h3', quote: 'blockquote', code: 'pre' }
  const Tag = tags[b.type] || 'p'
  const format = types[b.type]
  return (
    <Tag data-block={b.id} className={'dl-' + b.type} style={{
      ...style, ...typeStyle(format), paddingLeft: (format.indent || 0) + 'pt', paddingRight: (format.right || 0) + 'pt',
    }}>
      {b.mark && <span className="dl-marker">{b.mark}</span>}
      {b.runs ? <span dangerouslySetInnerHTML={{ __html: toHtml(b.runs) }} /> : b.text || ' '}
    </Tag>
  )
}

const width = px(paper.width), height = px(paper.height)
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
      <button className="dl-percent" ref={pick.ref} aria-expanded={pick.open} aria-label={'Zoom, ' + percent + '%'} onClick={pick.toggle}>
        {percent}% <Icon name="caretDown" />
      </button>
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

type LayoutProps = {
  doc: Parameters<typeof documentContent>[0]
  controls: RefObject<HTMLElement | null>
  root: RefObject<HTMLDivElement | null>
  position: RefObject<SavedPosition | null>
  print: boolean
  onPrinted: () => void
}

export function DocLayout({ doc, controls, root, position, print, onPrinted }: LayoutProps) {
  const workspace = useStore(s => s.workspace)
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const content = useMemo(() => documentContent(doc, { workspace, issues, documents }), [doc, workspace, issues, documents])
  const probe = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<PageBlock[][]>([])
  const [mode, setMode] = useState<ZoomMode | undefined>('auto')
  const [scale, setScale] = useState(1)
  const [number, setNumber] = useState(1)
  const pane = () => scrollerOf(root.current)!
  useLayoutEffect(() => {
    setPages(paginate(content.blocks, probe.current!))
    probe.current!.textContent = ''
  }, [content])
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
    }
    sync()
    el.addEventListener('scroll', sync)
    return () => el.removeEventListener('scroll', sync)
  }, [pages, scale])
  useEffect(() => {
    if (!print || !pages.length) return
    const frame = requestAnimationFrame(() => { window.print(); onPrinted() })
    return () => cancelAnimationFrame(frame)
  }, [print, pages, onPrinted])
  const layoutStyle: CSSProperties & { '--dl-scale': number } = { '--dl-scale': scale }
  return (
    <>
      <div className="dl-probe" ref={probe} aria-hidden="true" />
      <div className="dl" ref={root} role="region" aria-label="Pages" tabIndex={0} style={layoutStyle}>
        {pages.map((page, n) => (
          <div className="dl-sheet" key={n} style={{ width: width * scale, height: height * scale }}>
            <section className="dl-page" aria-label={`Page ${n + 1} of ${pages.length}`} style={{
              width: paper.width + 'pt', height: paper.height + 'pt', padding: paper.margin + 'pt', fontFamily: paper.font,
            }}>
              <div className="dl-header"><strong>{content.workspace}</strong><span>{content.runningTitle}</span></div>
              {page.map((b, i) => <PrintBlock key={i} b={b} />)}
              <div className="dl-footer">{n + 1} / {pages.length}</div>
            </section>
          </div>
        ))}
      </div>
      {!!pages.length && controls.current && createPortal(<PageControls number={number} total={pages.length} scale={scale} mode={mode} zoom={setMode}
        go={n => { pane().scrollTop = (n - 1) * (height * scale + 20) }} />, controls.current)}
    </>
  )
}
