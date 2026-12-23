import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'
import { useHotkey } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import type { OrderGroup } from './arrange.ts'
import { cardMenu } from './BoardMenu.ts'
import { useDrag, type DragSource } from './drag.ts'
import { move, neighborOf, reorder, step, verdictOf, type Mover } from './dragMoves.ts'
import type { MenuItem } from './menus.tsx'
import type { OrderRow } from './row.ts'
import type { OrdersViewProps } from './viewProps.ts'

const OPENERS = ':is(.board-card-open, .wob-road-open)'

type Options = Pick<OrdersViewProps, 'project' | 'facts' | 'view' | 'set' | 'openId' | 'onOpen'> & {
  root: RefObject<HTMLElement | null>
  groups: readonly OrderGroup[]
  walk: 'columns' | 'rows'
  scroll: { x: string; y: string }
  zoneAt?: DragSource['zoneAt']
  closed?: readonly string[]
}

export function useCards({ root, groups, walk, scroll, zoneAt, closed, project, facts, view, set, openId, onOpen }: Options) {
  const me = useStore(s => s.session.me)
  const [said, setSaid] = useState('')
  const [active, setActive] = useState<string | null>(null)
  const wanted = useRef(false)
  const had = useRef<string | null>(null)
  const coming = useRef<{ id: string; group: string } | null>(null)
  const homes = useMemo(() => new Map(groups.flatMap(group => group.rows.map(row => [row.id, { row, group }] as const))), [groups])
  const manual = view.sort === 'manual'
  const mover: Mover = {
    manual,
    say: words => setSaid(now => now === words ? `${words}\u00a0` : words),
    expect: (id, group) => { coming.current = { id, group } },
    useManual: () => set({ sort: 'manual', direction: 'asc' }),
  }

  const source = useRef<DragSource>(null!)
  source.current = {
    ...(zoneAt && { zoneAt }),
    groupOf: id => homes.get(id)?.group.id ?? null,
    verdicts: id => {
      const at = homes.get(id)
      return at ? new Map(groups.map(group => [group.id, verdictOf(at.row, at.group, group, manual)])) : null
    },
    drop: (id, zone, before) => {
      const at = homes.get(id), to = groups.find(one => one.id === zone)
      if (!at || !to) return 'home'
      if (to !== at.group) return move(at.row, at.group, to, before, mover)
      return manual && before === undefined ? 'home' : reorder(at.row, to, before ?? null, mover)
    },
  }
  const { held, press } = useDrag(root, source, scroll)

  const latest = useRef<(row: OrderRow) => MenuItem[]>(() => [])
  latest.current = row => {
    const at = homes.get(row.id)
    return at ? cardMenu({ row: at.row, from: at.group, groups, facts, project, me, mover, onOpen }) : []
  }
  const menu = useCallback((row: OrderRow) => latest.current(row), [])

  const goTo = (id: string | null | undefined) => {
    if (!id) return
    wanted.current = true
    setActive(id)
    focusOn(id)
  }
  const focusOn = (id: string) => {
    const opener = root.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"] ${OPENERS}`)
    if (!opener) return
    wanted.current = false
    opener.focus({ preventScroll: true })
    opener.closest('[data-card]')!.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  useLayoutEffect(() => {
    if (!active) return
    if (wanted.current || (had.current === active && document.activeElement === document.body)) focusOn(active)
  })

  useEffect(() => {
    const at = coming.current && homes.get(coming.current.id)
    if (!at || at.group.id !== coming.current!.group) return
    coming.current = null
    setSaid(`${at.row.key} is now in ${at.group.label}`)
  }, [homes])

  const lists = groups.map(group => closed?.includes(group.id) ? [] : group.rows)
  const beside = (id: string, by: 1 | -1): string | undefined => {
    const all = walk === 'rows' ? lists.flat() : homes.get(id)?.group.rows ?? []
    return all[all.findIndex(one => one.id === id) + by]?.id
  }
  const across = (id: string, by: 1 | -1): string | undefined => {
    const at = homes.get(id)
    if (!at || walk === 'rows') return
    const index = at.group.rows.indexOf(at.row)
    const from = groups.indexOf(at.group)
    const next = (by > 0 ? lists.slice(from + 1) : lists.slice(0, from).toReversed()).find(rows => rows.length)
    return next?.[Math.min(index, next.length - 1)]?.id
  }
  const first = lists.find(rows => rows.length)?.[0]?.id
  const roam = (by: 1 | -1) => {
    const focused = root.current?.contains(document.activeElement) ? active : null
    goTo(focused && homes.has(focused) ? beside(focused, by) : active && homes.has(active) ? active : first)
  }
  useHotkey('j', () => roam(1), { enabled: !openId })
  useHotkey('k', () => roam(-1), { enabled: !openId })

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    const id = target.closest<HTMLElement>('[data-card]')?.dataset['card']
    const at = id && homes.get(id)
    if (event.defaultPrevented || !at || event.metaKey || event.ctrlKey || target.closest('.popover')) return
    const { key, altKey } = event
    const act = (run: () => void) => { event.preventDefault(); run() }
    const by = key === 'ArrowUp' || key === 'ArrowLeft' || key === '[' ? -1 : 1
    if (altKey && (key === 'ArrowUp' || key === 'ArrowDown')) return act(() => {
      const before = neighborOf(at.group.rows, at.row.id, by)
      if (before !== undefined || !manual) reorder(at.row, at.group, before ?? null, mover)
      wanted.current = true
    })
    if (altKey) return
    if (key === 'ArrowUp' || key === 'ArrowDown') act(() => goTo(beside(at.row.id, by)))
    else if (walk === 'columns' && (key === 'ArrowLeft' || key === 'ArrowRight')) act(() => goTo(across(at.row.id, by)))
    else if (key === '[' || key === ']') act(() => {
      had.current = at.row.id
      setActive(at.row.id)
      step(at.row, groups, at.group, by, mover)
      wanted.current = true
    })
  }
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const id = (event.target as HTMLElement).closest<HTMLElement>('[data-card]')?.dataset['card'] ?? null
    had.current = id
    if (id) setActive(id)
  }
  const onPointerDown = (event: Parameters<typeof press>[0]) => {
    if (!(event.target as Element).closest('[data-card]')) had.current = null
    press(event)
  }

  return { held, menu, said, active, goTo, onKeyDown, onFocus, onPointerDown }
}

export type Cards = ReturnType<typeof useCards>
