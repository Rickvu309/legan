import { useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, Ref, RefObject } from 'react'
import type { Block, HeadingBlock } from '../../../../../shared/index.ts'
import { useHotkey } from '../../../design-system/index.ts'
import { headingsOf, type LiveHeadings } from './liveHeadings.ts'
import { scrollerOf } from './scroller.ts'
import './DocViews.css'

type SavedPosition =
  | { top: true; end?: undefined; id?: undefined; progress?: undefined }
  | { end: true; top?: undefined; id?: undefined; progress?: undefined }
  | { id: string | undefined; progress: number; gap: number; top?: undefined; end?: undefined }

const ROUNDING = 0.01

function fragments(root: HTMLElement, id: string | undefined) {
  return [...root.querySelectorAll<HTMLElement>('[data-block]')].filter(el => el.dataset['block'] === id).map(el => el.getBoundingClientRect())
}
export function rememberPosition(root: HTMLElement, { keepGap = false } = {}): SavedPosition {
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
  return { id, progress: above / total, gap: keepGap ? Math.max(0, block.getBoundingClientRect().top - line) : 0 }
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
    if (offset < rect.height - ROUNDING) {
      pane.scrollTop += rect.top + offset - saved.gap - pane.getBoundingClientRect().top - 84
      return
    }
    offset -= rect.height
  }
}

const shows = (el: HTMLElement) => (el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null || el.getClientRects().length > 0)

type RailOutline = { headings: { id: string; text: string; level: number }[]; jump: (id: string) => void }

type RailProps = {
  live: LiveHeadings
  shown?: Block[] | null | undefined
  root: RefObject<HTMLElement | null>
  ref?: Ref<{ outline: () => RailOutline | null }>
}

export function DocRail({ live, shown, root, ref }: RailProps) {
  const typed = useSyncExternalStore(live.subscribe, live.read)
  const other = useMemo(() => (shown ? headingsOf(shown) : null), [shown])
  const headings = other ?? typed
  const top = Math.min(...headings.map(b => b.level || 2))
  const depthOf = (b: HeadingBlock): CSSProperties & { '--dr-depth': number } => ({ '--dr-depth': (b.level || 2) - top })
  const shape = headings.map(b => b.id).join()
  const [active, setActive] = useState(headings[0]?.id)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const nav = useRef<HTMLElement>(null)
  const anchor = useRef<HTMLDivElement>(null)
  const jumped = useRef<number | null>(null)
  useEffect(() => {
    const pane = scrollerOf(root.current)!
    const sync = () => {
      if (jumped.current === pane.scrollTop) return
      jumped.current = null
      const nodes = [...root.current!.querySelectorAll<HTMLElement>('.wx-h[data-block]')]
      const line = pane.getBoundingClientRect().top + 120
      const atEnd = pane.scrollTop > 0 && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1
      const current = nodes.findLast(node => atEnd || node.getBoundingClientRect().top <= line) || nodes[0]
      setActive(current?.dataset['block'])
    }
    sync()
    pane.addEventListener('scroll', sync)
    return () => pane.removeEventListener('scroll', sync)
  }, [shape, root])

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
