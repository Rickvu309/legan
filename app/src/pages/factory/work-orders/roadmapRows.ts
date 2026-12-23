import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { RECORD_ROW_HEIGHT } from '../../../design-system/index.ts'
import { arrange, slotsOf, type Arranged, type OrderFacts, type OrderGroup } from './arrange.ts'
import { isDated, type Dated } from './roadmapScale.ts'
import type { OrderRow } from './row.ts'
import { settled } from './rows.ts'

const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

export const ROW = TOUCH ? 44 : RECORD_ROW_HEIGHT
const APART = 8

export type RoadItem =
  | { kind: 'head'; group: OrderGroup; top: number }
  | { kind: 'row'; group: OrderGroup; row: OrderRow; at: number; top: number }
  | { kind: 'add'; group: OrderGroup; top: number }

export type RoadPart = { group: OrderGroup; top: number; height: number }

export type Road = { items: RoadItem[]; parts: RoadPart[]; height: number }

export const phaseOf = (group: OrderGroup): Dated | null => isDated(group.phase) ? group.phase : null

export const isLate = (row: OrderRow, phase: { end: string | null } | null | undefined, today: string): boolean => !!phase?.end && phase.end < today && !settled(row)

export function phaseGroups(rows: readonly OrderRow[], { groups }: Arranged, view: WorkOrdersView, facts: OrderFacts): OrderGroup[] {
  const shown = new Set(groups.flatMap(group => group.rows.map(row => row.id)))
  const own = arrange(rows.filter(row => shown.has(row.id)), { ...view, group: 'phase', filters: [], children: true }, '', facts).groups
  if (own.at(-1)?.value === null) return own
  const none = slotsOf('phase', facts).at(-1)!
  return [...own, { ...none, by: 'phase', rows: [], done: 0, counted: 0 }]
}

export function layRows(groups: readonly OrderGroup[], closed: readonly string[]): Road {
  const items: RoadItem[] = []
  const parts: RoadPart[] = []
  let y = 0
  for (const group of groups) {
    const top = y
    items.push({ kind: 'head', group, top: y })
    y += ROW
    if (!closed.includes(group.id)) {
      group.rows.forEach((row, at) => { items.push({ kind: 'row', group, row, at, top: y }); y += ROW })
      items.push({ kind: 'add', group, top: y })
      y += ROW
    }
    parts.push({ group, top, height: y - top })
    y += APART
  }
  return { items, parts, height: Math.max(0, y - APART) }
}
