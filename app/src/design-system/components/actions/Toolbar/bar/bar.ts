import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from 'react'
import type { MenuItem } from '../../../../overlays/Menu/Menu.tsx'
import { planFold, type FoldWidths } from './fold.ts'
import { afterRemeasure } from '../../../../hooks/useBoxWidth.ts'

export const STOP = 'data-toolbar-stop'

export interface ToolbarEntry {
  describe: () => MenuItem
  leave: (next: HTMLElement | null) => void
}

type Latest = RefObject<ToolbarEntry>

export interface ToolbarBar {
  attach: () => () => void
  group: (node: HTMLElement) => () => void
  item: (node: HTMLElement, entry: Latest) => () => void
  update: () => void
  changed: () => void
  settle: (current?: HTMLElement) => void
  stops: () => HTMLElement[]
  folded: () => MenuItem[]
  watch: (listener: (() => void) | null) => void
}

const isFolded = (node: Element) => !!node.closest('[data-folded]')
const total = (node: HTMLElement | null) => node?.getBoundingClientRect().width ?? 0

export function createBar(root: RefObject<HTMLElement | null>, more: RefObject<HTMLElement | null>, end: RefObject<HTMLElement | null>, leaveMore: RefObject<ToolbarEntry['leave']>): ToolbarBar {
  const entries = new Map<HTMLElement, Latest>()
  const groups = new Set<HTMLElement>()
  let contents: ResizeObserver | null = null
  let listener: (() => void) | null = null
  let queued = false
  let frame = 0
  let cameFrom: HTMLElement | null = null
  let sizes: { nodes: HTMLElement[], full: FoldWidths, compact: FoldWidths, rule: number, more: number, inset: number } | null = null

  const ordered = () => [...root.current?.querySelectorAll<HTMLElement>('.toolbar-group') ?? []].filter(node => groups.has(node) && node.childElementCount)
  const stops = () => [...root.current?.querySelectorAll<HTMLElement>(`[${STOP}]`) ?? []].filter(node => !isFolded(node))
  const moreStop = () => more.current?.querySelector<HTMLElement>(`[${STOP}]`) ?? null

  function measure() {
    const bar = root.current!
    const nodes = ordered()
    const read = (state: 'full' | 'compact'): FoldWidths => {
      bar.dataset['measure'] = state
      return { groups: nodes.map(total), end: total(end.current) }
    }
    const full = read('full')
    const compact = read('compact')
    const style = getComputedStyle(bar)
    sizes = {
      nodes, full, compact, more: total(more.current), rule: parseFloat(style.getPropertyValue('--toolbar-rule')) || 0,
      inset: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
    }
    delete bar.dataset['measure']
  }

  function settle(current?: HTMLElement) {
    const all = stops()
    const next = current && all.includes(current) ? current : all.find(node => node.tabIndex === 0) ?? all[0]
    for (const node of root.current?.querySelectorAll<HTMLElement>(`[${STOP}]`) ?? []) {
      const index = node === next ? 0 : -1
      if (node.tabIndex !== index) node.tabIndex = index
    }
  }

  function fold() {
    const bar = root.current
    if (!bar || !bar.clientWidth) return
    if (!sizes) measure()
    const { nodes, full, compact, rule, inset, more: moreWidth } = sizes!
    const plan = planFold({ room: bar.clientWidth - inset, keep: nodes.map(node => 'keep' in node.dataset), full, compact, rule, more: moreWidth })
    const focused = document.activeElement
    const shown: HTMLElement[] = []
    bar.toggleAttribute('data-compact', plan.compact)
    nodes.forEach((node, i) => {
      if ('folded' in node.dataset && !plan.folded[i]) shown.push(node)
      node.toggleAttribute('data-folded', plan.folded[i])
    })
    const hidden = !plan.folded.includes(true)
    const unfolded = hidden && !!more.current && !('folded' in more.current.dataset)
    more.current?.toggleAttribute('data-folded', hidden)
    settle()
    for (const [node, entry] of entries) if (isFolded(node)) entry.current.leave(moreStop())
    const back = () => (cameFrom && !isFolded(cameFrom) ? cameFrom : shown[0]?.querySelector<HTMLElement>(`[${STOP}]`)) ?? stops()[0] ?? null
    if (unfolded) leaveMore.current(back())
    if (focused instanceof HTMLElement && bar.contains(focused)) {
      if (!isFolded(focused)) { if (focused !== moreStop() && !unfolded) cameFrom = null }
      else {
        const target = focused === moreStop() ? back() : moreStop()
        cameFrom = focused === moreStop() ? null : focused
        target?.focus({ preventScroll: true })
      }
    }
    listener?.()
  }

  function update() {
    sizes = null
    if (queued) return
    queued = true
    queueMicrotask(() => { queued = false; if (root.current) fold() })
  }

  return {
    attach() {
      const bar = root.current!
      sizes = null
      fold()
      settle()
      const width = new ResizeObserver(fold)
      width.observe(bar)
      const forget = afterRemeasure(fold)
      contents = new ResizeObserver(() => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => { sizes = null; fold() })
      })
      for (const node of groups) contents.observe(node)
      if (end.current) contents.observe(end.current)
      return () => {
        cancelAnimationFrame(frame)
        width.disconnect()
        forget()
        contents?.disconnect()
        contents = null
      }
    },
    group(node) {
      groups.add(node)
      contents?.observe(node)
      update()
      return () => { groups.delete(node); contents?.unobserve(node); update() }
    },
    item(node, entry) {
      entries.set(node, entry)
      update()
      return () => { entries.delete(node); update() }
    },
    update,
    changed: () => listener?.(),
    settle,
    stops,
    folded() {
      return ordered().filter(isFolded).flatMap((node, i): MenuItem[] => {
        const items = [...entries].filter(([item]) => node.contains(item))
          .sort(([a], [b]) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
          .map(([, entry]) => entry.current.describe())
        const label = node.getAttribute('aria-label')
        return [...(i ? [{ separator: true }] : []), ...(label ? [{ header: label }] : []), ...items]
      })
    },
    watch(next) { listener = next },
  }
}

export const BarContext = createContext<ToolbarBar | null>(null)

export function useToolbarItem(node: RefObject<HTMLElement | null>, entry: ToolbarEntry, size: string, state: string): void {
  const bar = useContext(BarContext)
  if (!bar) throw new Error('A toolbar control needs a Toolbar around it')
  const latest = useRef(entry)
  latest.current = entry
  useLayoutEffect(() => bar.item(node.current!, latest), [bar, node])
  useLayoutEffect(() => { bar.update() }, [bar, size])
  useLayoutEffect(() => { bar.changed() }, [bar, state])
}
