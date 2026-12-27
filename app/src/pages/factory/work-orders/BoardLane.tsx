import { memo, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { FactoryPhase, Label } from '../../../../../shared/index.ts'
import { BoardColumn, Button, Tag } from '../../../design-system/index.ts'
import { phaseState, spanText } from '../phases/phases.ts'
import type { OrderGroup } from './arrange.ts'
import { BoardBar } from './BoardBar.tsx'
import { BoardGlyph } from './BoardGlyph.tsx'
import { BoardOrderCard } from './BoardOrderCard.tsx'
import type { Held } from './drag.ts'
import { canAddTo } from './dragMoves.ts'
import type { MenuItem } from './menus.tsx'
import type { OrderRow } from './row.ts'

const GAP = 8
const GUESS = 102
const FEW = 24
const OVER = 500
const CHUNK = 2

export const ScrollY = '.board-col-cards'

function useWindow(rows: readonly OrderRow[]) {
  const list = useRef<HTMLDivElement>(null)
  const heights = useRef(new Map<string, number>())
  const measured = useRef(new WeakSet<OrderRow>())
  const [range, setRange] = useState<readonly [number, number]>([0, FEW])
  const drawn = useRef(range)
  const on = rows.length > FEW
  const known = heights.current
  const typical = known.size ? [...known.values()].reduce((sum, one) => sum + one, 0) / known.size : GUESS
  const spaceOf = (from: number, to: number) => rows.slice(from, to).reduce((sum, row) => sum + (known.get(row.id) ?? typical) + GAP, 0)
  const look = useRef(() => {})
  look.current = () => {
    const node = list.current, scroller = node?.closest(ScrollY)
    if (!node || !scroller) return
    const top = scroller.getBoundingClientRect().top - node.getBoundingClientRect().top - OVER
    const bottom = top + scroller.clientHeight + OVER * 2
    let y = 0, start = -1, end = rows.length
    for (let i = 0; i < rows.length; i++) {
      const next = y + (known.get(rows[i]!.id) ?? typical) + GAP
      if (start < 0 && next > top) start = i
      if (y > bottom) { end = i; break }
      y = next
    }
    const from = Math.floor(Math.max(0, start) / CHUNK) * CHUNK, to = Math.min(rows.length, Math.ceil(end / CHUNK) * CHUNK)
    const next = [from, to] as const
    const now = drawn.current
    if (now[0] === from && now[1] === to) return
    drawn.current = next
    if (from >= now[1] || to <= now[0]) flushSync(() => setRange(next))
    else setRange(next)
  }
  useLayoutEffect(() => {
    if (!on) return
    const cards = [...list.current!.querySelectorAll<HTMLElement>('[data-card]')]
    for (const card of cards) {
      const row = rows[Number(card.ariaPosInSet) - 1]
      if (!row || measured.current.has(row)) continue
      measured.current.add(row)
      known.set(row.id, card.offsetHeight)
    }
  })
  useLayoutEffect(() => {
    const scroller = list.current?.closest(ScrollY)
    if (!on || !scroller) return
    const run = () => look.current()
    queueMicrotask(run)
    scroller.addEventListener('scroll', run, { passive: true })
    const size = new ResizeObserver(run)
    size.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', run)
      size.disconnect()
    }
  }, [on, rows])
  const shown = (pinned: readonly (string | null | undefined)[]): number[] => {
    if (!on) return rows.map((_, i) => i)
    const kept = pinned.map(id => id ? rows.findIndex(row => row.id === id) : -1).filter(i => i >= 0)
    const [from, to] = [Math.min(range[0], rows.length), Math.min(range[1], rows.length)]
    return [...new Set([...kept, ...Array.from({ length: to - from }, (_, i) => from + i)])].sort((a, b) => a - b)
  }
  return { list, shown, spaceOf }
}

type LaneProps = {
  group: OrderGroup
  named: boolean
  phases: readonly FactoryPhase[]
  today: string
  labels: ReadonlyMap<string, Label>
  openId: string | null
  active: string | null
  held: Held | null
  menu: (row: OrderRow) => MenuItem[]
  onOpen: (key: string) => void
  onAdd: (group: OrderGroup) => void
}

export const BoardLane = memo(function BoardLane({ group, named, phases, today, labels, openId, active, held, menu, onOpen, onAdd }: LaneProps) {
  const lane = useRef<HTMLDivElement>(null)
  const { id, by, label, phase, rows, done, counted } = group
  const { list, shown, spaceOf } = useWindow(rows)
  const adds = canAddTo(group)
  const share = `${done} of ${counted} delivered`
  let last = 0
  const cards = shown([active, held?.id, openId]).flatMap(i => {
    const row = rows[i]!
    const space = i > last ? spaceOf(last, i) - GAP : 0
    last = i + 1
    const card = <BoardOrderCard key={row.id} row={row} by={by} group={id} labels={labels} open={openId === row.id} held={held?.id === row.id} at={i + 1} of={rows.length} menu={menu} onOpen={onOpen} />
    return space > 0 ? [<div key={`space-${i}`} aria-hidden="true" className="wob-space" style={{ height: space }} />, card] : [card]
  })
  return (
    <div ref={lane} className="wob-lane" data-drop={id} data-verdict={held?.carried ? held.verdicts.get(id)?.kind : undefined}>
      <BoardColumn title={label} count={by === 'stage' || !counted ? rows.length : null} glyph={<BoardGlyph group={group} />} addLabel="Add work order"
        {...(by !== 'stage' && (phase || counted > 0) && { meta: <><span className="wob-lane-dates">{phase ? spanText(phase) || 'No dates' : ''}</span>{counted > 0 && <span>{share}</span>}</> })} {...(phase && phaseState(phase, phases, today) === 'current' && { badge: <Tag>Current</Tag> })} {...(adds && { onAdd: () => onAdd(group) })}>
        {named && <p className="wob-lane-name" aria-hidden="true">{label}</p>}
        <div ref={list} className="wob-lane-cards" role="list" aria-label={`${label} work orders`}>
          {cards}
          {last < rows.length && <div aria-hidden="true" className="wob-space" style={{ height: spaceOf(last, rows.length) - GAP }} />}
        </div>
        {!rows.length && <p className="wob-lane-empty">No work orders</p>}
        {adds && <Button kind="ghost" icon="plus" className="wob-plain wob-lane-add" aria-label={`Add work order at the end of ${label}`} onClick={() => onAdd(group)}>Add work order</Button>}
      </BoardColumn>
      {by !== 'stage' && counted > 0 && (
        <div className="wob-lane-share" aria-hidden="true"><span style={{ transform: `scaleX(${done / counted})` }} /></div>
      )}
      <BoardBar within={lane} scroller={ScrollY} axis="y" />
    </div>
  )
})
