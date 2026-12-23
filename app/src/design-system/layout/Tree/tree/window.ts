import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { scrollerOf } from './drag.ts'
import type { TreeNode } from './model.ts'

export const WINDOW_FROM = 100
const FIRST = 64
const STEP = 8
const PITCH = 29

export type TreePart = { node: TreeNode, rows?: undefined, gap?: undefined } | { node?: undefined, rows: number, gap: number }

export interface TreeWindow {
  from: number
  to: number
  pitch: number
  between: number
  measured: boolean
}

export function partsOf(nodes: readonly TreeNode[], window: Pick<TreeWindow, 'from' | 'to'> | null, pinned: ReadonlySet<string>): TreePart[] {
  if (!window) return nodes.map(node => ({ node }))
  const parts: TreePart[] = []
  let rows = 0
  let gap = 0
  nodes.forEach((node, i) => {
    if (node.item && (i < window.from || i >= window.to) && !pinned.has(node.rowKey)) {
      rows++
      return
    }
    if (rows) parts.push({ rows, gap: gap++ })
    rows = 0
    parts.push({ node })
  })
  if (rows) parts.push({ rows, gap })
  return parts
}

function pitchOf(rows: readonly HTMLElement[], places: ReadonlyMap<string, number>): number | null {
  const at = rows.map(row => places.get(row.dataset['row']!) ?? -1)
  let first = 0
  let run = 0
  for (let i = 1, start = 0; i <= rows.length; i++) {
    if (i < rows.length && at[i] === at[i - 1]! + 1) continue
    if (i - 1 - start > run) [first, run] = [start, i - 1 - start]
    start = i
  }
  return run ? (rows[first + run]!.getBoundingClientRect().top - rows[first]!.getBoundingClientRect().top) / run : null
}

export function useTreeWindow(root: RefObject<HTMLElement | null>, nodes: TreeNode[]): { window: TreeWindow | null, update: () => void } {
  const on = nodes.length > WINDOW_FROM
  const [state, setState] = useState<TreeWindow>({ from: 0, to: FIRST, pitch: PITCH, between: 1, measured: false })
  const known = useRef(nodes)
  known.current = nodes
  const update = useCallback(() => {
    const el = root.current
    const rows = [...el?.querySelectorAll<HTMLElement>('.tree-row:not(.tree-section)') ?? []]
    const [row] = rows
    if (!el || !row?.getClientRects().length || known.current.length <= WINDOW_FROM) return
    const between = parseFloat(getComputedStyle(row).marginBottom) || 0
    const nodes = known.current
    const places = new Map(nodes.map((node, i) => [node.rowKey, i]))
    const pitch = pitchOf(rows, places) ?? row.getBoundingClientRect().height + between
    const scroller = scrollerOf(el)
    const box = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect()
    const starts = [{ at: 0, top: el.querySelector('.tree-rows')!.getBoundingClientRect().top }]
    for (const head of el.querySelectorAll<HTMLElement>('.tree-section')) {
      const at = places.get(head.dataset['row']!)
      if (at !== undefined) starts.push({ at: at + 1, top: head.getBoundingClientRect().bottom })
    }
    const indexAt = (y: number) => {
      const start = starts.findLast(one => one.top <= y) ?? starts[0]!
      return start.at + Math.floor((y - start.top) / pitch)
    }
    const around = box.bottom - box.top
    const from = Math.max(0, Math.floor(indexAt(box.top - around) / STEP) * STEP)
    const to = Math.max(from + FIRST, Math.ceil((indexAt(box.bottom + around) + 1) / STEP) * STEP)
    setState(now => now.measured && now.from === from && now.to === to && Math.abs(now.pitch - pitch) < .001 && now.between === between ? now : { from, to, pitch, between, measured: true })
  }, [root])
  useLayoutEffect(update, [update, nodes])
  useLayoutEffect(() => {
    if (!on) return undefined
    const scrolled = (event: Event) => { if ((event.target as Node).contains(root.current)) update() }
    document.addEventListener('scroll', scrolled, { passive: true, capture: true })
    const resize = new ResizeObserver(update)
    resize.observe(root.current!)
    window.addEventListener('resize', update)
    return () => {
      document.removeEventListener('scroll', scrolled, true)
      resize.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [on, root, update])
  return { window: on ? state : null, update }
}
