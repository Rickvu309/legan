import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Input, Icon, IconButton, Menu, usePopover } from '../../../design-system'
import { useStore } from '../../../lib/store.js'
import { documentContent, paginate, paper, px, types, typeStyle } from './documentPages.js'
import { toHtml } from './richText.js'
import './DocViews.css'

// A single paragraph can occupy several sheets. Map its position by the proportion
// of rendered text above the reading line, excluding the space between sheets.
function fragments(root, id) {
  return [...root.querySelectorAll('[data-block]')].filter(el => el.dataset.block === id).map(el => el.getBoundingClientRect())
}
export function rememberPosition(root) {
  const pane = root.closest('.panel-body')
  if (pane.scrollTop < 2) return { top: true }
  const bounds = pane.getBoundingClientRect()
  const title = root.querySelector('[data-block="title"]')
  if (title && title.getBoundingClientRect().top >= bounds.top) return { top: true }
  const line = bounds.top + 84
  const block = [...root.querySelectorAll('[data-block]')].find(el => el.getBoundingClientRect().bottom > line)
  if (!block) return { end: true }
  const id = block.dataset.block
  const rects = fragments(root, id)
  const total = rects.reduce((h, r) => h + r.height, 0)
  const above = rects.reduce((h, r) => h + Math.max(0, Math.min(line - r.top, r.height)), 0)
  return { id, progress: above / total }
}
export function restorePosition(root, pending) {
  const saved = pending.current
  if (!saved) return
  pending.current = null
  const pane = root.closest('.panel-body')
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

export function DocRail({ blocks, root, title }) {
  const [active, setActive] = useState('title')
  const [open, setOpen] = useState(false)
  const trigger = useRef(null)
  const nav = useRef(null)
  const jumped = useRef(null)
  const headings = blocks.filter(b => b.type === 'h' && b.text.trim())
  const entries = [{ id: 'title', text: title }, ...headings]
  useEffect(() => {
    const pane = root.current.closest('.panel-body')
    const nodes = [...root.current.querySelectorAll('.wx-h[data-block]')]
    const sync = () => {
      if (jumped.current === pane.scrollTop) return
      jumped.current = null
      const line = pane.getBoundingClientRect().top + 120
      const atEnd = pane.scrollTop > 0 && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1
      const current = nodes.findLast(node => atEnd || node.getBoundingClientRect().top <= line)
      setActive(current?.dataset.block || 'title')
    }
    sync()
    pane.addEventListener('scroll', sync)
    return () => pane.removeEventListener('scroll', sync)
  }, [blocks, root])

  useEffect(() => {
    if (!open) return
    const close = e => { if (!nav.current?.contains(e.target)) setOpen(false) }
    const escape = e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); trigger.current.focus() } }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape, true)
    nav.current.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])
  if (!headings.length) return null
  const jump = id => {
    const pane = root.current.closest('.panel-body')
    const target = [...root.current.querySelectorAll('[data-block]')].find(el => el.dataset.block === id)
    if (target) {
      pane.scrollTop = id === 'title' ? 0 : pane.scrollTop + target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 64
      target.focus({ preventScroll: true })
    }
    jumped.current = pane.scrollTop
    setActive(id)
    setOpen(false)
  }
  const marks = [{ id: 'title', type: 'title' }, ...blocks]
  const count = Math.min(60, marks.length)
  const current = Math.max(0, marks.findIndex(b => b.id === active))
  return (
    <div className="dr-anchor">
      <nav ref={nav} className="dr-rail" aria-label="Document outline" onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => { if (!nav.current.contains(document.activeElement)) setOpen(false) }}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
        <button ref={trigger} className="dr-trigger" aria-label="Table of contents" aria-expanded={open}
          onClick={() => setOpen(true)} onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setOpen(true)
              requestAnimationFrame(() => nav.current?.querySelector('[aria-current]')?.focus())
            }
          }}>
          {Array.from({ length: count }, (_, i) => {
            const start = Math.floor(i * marks.length / count), end = Math.floor((i + 1) * marks.length / count)
            const major = marks.slice(start, end).some(b => b.type === 'h')
            return <span key={i} className={current >= start && current < end ? 'on' : major ? 'major' : ''} />
          })}
        </button>
        {open && <div className="dr-list" onKeyDown={e => {
          if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
          e.preventDefault()
          const next = e.key === 'ArrowDown' ? e.target.nextElementSibling : e.target.previousElementSibling
          next?.focus()
        }}>
          {entries.map(b => <button key={b.id} aria-current={active === b.id ? 'location' : undefined} onClick={() => jump(b.id)}>{b.text}</button>)}
        </div>}
      </nav>
    </div>
  )
}

function PrintBlock({ b }) {
  const style = { marginTop: b.before + 'pt' }
  if (b.type === 'table') return (
    <table className="dl-table" data-block={b.id} style={{ ...style, ...typeStyle(types.cell) }}>
      <tbody>{b.rows.map((row, i) => {
        const Cell = b.hasHeader && !i ? 'th' : 'td'
        return <tr key={i}>{row.map((cell, j) => <Cell key={j}>{cell || ' '}</Cell>)}</tr>
      })}</tbody>
    </table>
  )
  const Tag = { title: 'h1', h1: 'h2', h: 'h2', h3: 'h3', quote: 'blockquote', code: 'pre' }[b.type] || 'p'
  const format = types[b.type]
  return (
    <Tag data-block={b.id} className={'dl-' + b.type} style={{
      ...style, ...typeStyle(format), paddingLeft: (format.indent || 0) + 'pt', paddingRight: (format.right || 0) + 'pt',
    }}>
      {b.mark && <span className="dl-marker">{b.mark}</span>}
      {/* toHtml escapes the words and writes only <b>, <i>, <u>, <s>, <code> and safe links. */}
      {b.runs ? <span dangerouslySetInnerHTML={{ __html: toHtml(b.runs) }} /> : b.text || ' '}
    </Tag>
  )
}

const width = px(paper.width), height = px(paper.height)
const steps = [25, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200]
function PageControls({ number, total, go, mode, scale, zoom }) {
  const pick = usePopover()
  const [pageInput, setPageInput] = useState(null)
  function submitPage(e) {
    e.preventDefault()
    if (pageInput) go(Math.max(1, Math.min(total, Number(pageInput))))
    e.currentTarget.querySelector('input').blur()
  }
  const percent = Math.round(scale * 100)
  const smaller = steps.findLast(v => v < percent), bigger = steps.find(v => v > percent)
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
        ['page', 'width', 75, 100, 125, 150, 200].map(id => ({
          id, label: id === 'page' ? 'Fit page' : id === 'width' ? 'Fit width' : id + '%',
          checked: mode === id || (mode === 'auto' && id === (scale < 1 ? 'width' : 100)), onSelect: () => zoom(id),
        }))
      } />}
      <IconButton icon="plusSmall" label="Zoom in" disabled={!bigger} onClick={() => zoom(bigger)} />
    </div>
  )
}

export function DocLayout({ doc, controls, root, position, print, onPrinted }) {
  const workspace = useStore(s => s.workspace)
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const content = useMemo(() => documentContent(doc, { workspace, issues, documents }), [doc, workspace, issues, documents])
  const probe = useRef(null)
  const [pages, setPages] = useState([])
  const [mode, setMode] = useState('auto')
  const [scale, setScale] = useState(1)
  const [number, setNumber] = useState(1)
  const pane = () => root.current.closest('.panel-body')
  useLayoutEffect(() => {
    setPages(paginate(content.blocks, probe.current))
    probe.current.textContent = ''
  }, [content])
  useLayoutEffect(() => {
    const el = pane()
    const resize = () => {
      const fit = (el.clientWidth - 40) / width
      const next = typeof mode === 'number' ? mode / 100 : mode === 'page' ? Math.min(fit, (el.clientHeight - 40) / height) : mode === 'width' ? fit : Math.min(1, fit)
      const value = Math.max(0.1, next)
      if (value !== scale && pages.length && !position.current) position.current = rememberPosition(root.current)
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
    restorePosition(root.current, position)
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
  return (
    <>
      <div className="dl-probe" ref={probe} aria-hidden="true" />
      <div className="dl" ref={root} style={{ '--dl-scale': scale }}>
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
