import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { DataTableKey } from '../../DataTable/DataTable.tsx'
import { dropAt, type RecordTableMove, type RowDrop } from './moves.ts'
import { edgePull, startPointerDrag, type Point } from './pointer.ts'
import type { PlacedRow, PlacedRows } from './rows.ts'

export interface RowDragSource<T> {
  placed: PlacedRows<T>
  rowHeight: number
  fill: boolean
  sorted: boolean
  allows: ((move: RecordTableMove) => true | string) | undefined
  drop: (move: RecordTableMove) => void
  refuse: (reason: string) => void
}

export interface RowDrag<T> {
  lifted: PlacedRow<T> | null
  press: (event: PointerEvent<HTMLElement>) => void
  ghost: RefObject<HTMLDivElement | null>
  reason: RefObject<HTMLDivElement | null>
  line: RefObject<HTMLDivElement | null>
}

const CONTROLS = 'a, button, input, textarea, select, [contenteditable=true], [role=button], [role=link], [role=checkbox]'

function pageScroller(from: HTMLElement): Element {
  for (let node = from.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return document.scrollingElement!
}

export function useRowDrag<T>(table: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>, enabled: boolean, source: RefObject<RowDragSource<T>>): RowDrag<T> {
  const [lifted, setLifted] = useState<PlacedRow<T> | null>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const reason = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const active = useRef(false)
  const stop = useRef<(() => void) | null>(null)

  useEffect(() => {
    const node = table.current
    if (!enabled || !node) return
    const hold = (event: Event) => { if (active.current) event.preventDefault() }
    node.addEventListener('touchmove', hold, { passive: false })
    node.addEventListener('contextmenu', hold, true)
    return () => {
      node.removeEventListener('touchmove', hold)
      node.removeEventListener('contextmenu', hold, true)
      stop.current?.()
      stop.current = null
    }
  }, [enabled, table])

  const press = (event: PointerEvent<HTMLElement>) => {
    const target = event.target as Element
    if (!enabled || active.current || event.button !== 0 || event.ctrlKey || !event.isPrimary || !event.currentTarget.contains(target) || target.closest(CONTROLS)) return
    const id = target.closest<HTMLElement>('[data-row]')?.dataset['row']
    const start = id == null ? undefined : source.current.placed.list.find(item => String(item.key) === id)
    const box = scroller.current
    if (!start || !box) return
    const outer = source.current.fill ? box : pageScroller(box)
    let marked: HTMLElement | null = null
    let asked: { placed: PlacedRows<T>, group: string, before: DataTableKey | null, answer: true | string } | null = null
    let drop: RowDrop | null = null
    let refused: string | null = null

    const ask = (move: RecordTableMove) => {
      const { placed, allows } = source.current
      if (asked?.placed !== placed || asked.group !== move.group || asked.before !== move.before) asked = { placed, group: move.group, before: move.before, answer: allows?.(move) ?? true }
      return asked.answer
    }
    const find = (at: Point) => {
      const { placed, rowHeight, sorted, fill } = source.current
      const view = box.getBoundingClientRect()
      drop = null
      refused = null
      if (at.x < view.left || at.x > view.right) return
      const top = view.top + (fill ? placed.headHeight + (placed.headed && box.scrollTop > 0 ? placed.groupHeight : 0) : 0)
      const y = Math.max(top, Math.min(view.bottom - 1, at.y)) - table.current!.getBoundingClientRect().top - placed.headHeight
      const found = dropAt(placed.sections, start.key, y, sorted, rowHeight)
      const answer = found && ask(found.move)
      if (typeof answer === 'string') refused = answer
      else drop = found
    }
    const draw = (at: Point | null) => {
      const into = drop?.into == null ? null : table.current?.querySelector<HTMLElement>(`[data-group="${CSS.escape(drop.into)}"]`) ?? null
      if (marked !== into) {
        marked?.removeAttribute('data-into')
        into?.setAttribute('data-into', '')
        marked = into
      }
      if (line.current) {
        line.current.hidden = drop?.line == null
        if (drop?.line != null) line.current.style.transform = `translateY(${source.current.placed.headHeight + drop.line - 1}px)`
      }
      if (reason.current && reason.current.textContent !== (refused ?? '')) {
        reason.current.textContent = refused ?? ''
        reason.current.hidden = refused == null
      }
      if (ghost.current && at) {
        const x = Math.max(8, Math.min(at.x + 12, innerWidth - ghost.current.offsetWidth - 8))
        const y = Math.max(8, Math.min(at.y + 10, innerHeight - ghost.current.offsetHeight - 8))
        ghost.current.style.transform = `translate(${x}px, ${y}px)`
      }
    }
    stop.current = startPointerDrag(event, {
      holder: box,
      begin: () => { active.current = true; setLifted(start) },
      frame: at => {
        if (!source.current.placed.at.has(start.key)) { stop.current?.(); return }
        const { fill, placed } = source.current
        const view = outer === document.scrollingElement ? { top: 0, bottom: innerHeight } : outer.getBoundingClientRect()
        const pull = edgePull(at.y, view.top + (fill ? placed.headHeight + (placed.headed ? placed.groupHeight : 0) : 0), view.bottom)
        if (pull) outer.scrollTop += pull
        find(at)
        draw(at)
      },
      end: at => {
        if (at && source.current.placed.at.has(start.key)) find(at)
        else { drop = null; refused = null }
        const kept = drop, why = refused
        drop = null
        refused = null
        draw(null)
        active.current = false
        stop.current = null
        setLifted(null)
        if (kept) source.current.drop(kept.move)
        else if (why) source.current.refuse(why)
      },
    })
  }

  return { lifted, press, ghost, reason, line }
}
