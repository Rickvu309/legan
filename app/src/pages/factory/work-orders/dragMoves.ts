import { toast } from '../../../design-system/index.ts'
import type { OrderGroup } from './arrange.ts'
import { placeBefore } from './arrange.ts'
import { dropOn, editOrder } from './changes.ts'
import type { OrderRow } from './row.ts'

export type Verdict = { kind: 'home' | 'open'; line: boolean } | { kind: 'refused'; line: false; words: string }

export type Landing = 'now' | 'soon' | 'home'

type Column = Pick<OrderGroup, 'id' | 'by' | 'value' | 'label' | 'rows'>

const ASKS_SERVER: ReadonlySet<OrderGroup['by']> = new Set(['stage', 'blueprint'])

export const canAddTo = ({ by, value }: Pick<OrderGroup, 'by' | 'value'>): boolean => by !== 'stage' || value === 'Draft'

export function verdictOf(row: OrderRow, from: Column, to: Column, manual: boolean): Verdict {
  const drop = dropOn(row, from, to)
  if (!drop) return { kind: 'home', line: manual }
  return 'refused' in drop ? { kind: 'refused', line: false, words: drop.refused } : { kind: 'open', line: manual && !ASKS_SERVER.has(to.by) }
}

export function inPlace(rows: readonly OrderRow[], id: string, before: string | null): boolean {
  const at = rows.findIndex(one => one.id === id)
  return at >= 0 && (before === id || (rows[at + 1]?.id ?? null) === before)
}

export function neighborOf(rows: readonly OrderRow[], id: string, by: 1 | -1): string | null | undefined {
  const at = rows.findIndex(one => one.id === id)
  if (at < 0 || at + by < 0 || at + by >= rows.length) return undefined
  return by < 0 ? rows[at - 1]!.id : rows[at + 2]?.id ?? null
}

function place(rows: readonly OrderRow[], row: OrderRow, before: string | null): void {
  for (const [id, order] of placeBefore(rows.some(one => one.id === row.id) ? rows : [...rows, row], row.id, before)) editOrder(id, { order })
}

export type Mover = {
  manual: boolean
  say: (words: string) => void
  expect: (id: string, group: string) => void
  useManual: () => void
}

export function reorder(row: OrderRow, { rows, label }: Column, before: string | null, { manual, say, useManual }: Mover): Landing {
  if (!manual) {
    toast('Cards move only in manual order', { tone: 'error', replaceKey: 'orders-manual', action: 'Use manual', onAction: useManual })
    return 'home'
  }
  if (inPlace(rows, row.id, before)) return 'home'
  place(rows, row, before)
  const next = rows.find(one => one.id === before)
  say(next ? `${row.key} is now before ${next.key}` : `${row.key} is now last in ${label}`)
  return 'now'
}

export function move(row: OrderRow, from: Column, to: Column, before: string | null | undefined, { say, expect }: Mover): Landing {
  const drop = dropOn(row, from, to)
  if (!drop) return 'home'
  if ('refused' in drop) {
    say(drop.refused)
    return 'home'
  }
  drop.do()
  if (to.by === 'stage' && to.value === 'Canceled') return 'home'
  if (ASKS_SERVER.has(to.by)) {
    say(`Moving ${row.key} to ${to.label}`)
    expect(row.id, to.id)
    return 'soon'
  }
  if (before !== undefined) place(to.rows, row, before)
  say(`${row.key} moved to ${to.label}`)
  return 'now'
}

export function step(row: OrderRow, groups: readonly OrderGroup[], from: OrderGroup, by: 1 | -1, mover: Mover): void {
  const at = groups.findIndex(one => one.id === from.id)
  const ahead = by > 0 ? groups.slice(at + 1) : groups.slice(0, at).toReversed()
  const verdicts = ahead.map(to => verdictOf(row, from, to, mover.manual))
  const found = verdicts.findIndex(one => one.kind === 'open')
  if (found >= 0) return void move(row, from, ahead[found]!, undefined, mover)
  const nearest = verdicts[0]
  if (nearest?.kind === 'refused') toast(nearest.words, { tone: 'error', replaceKey: 'orders-move' })
  else mover.say(`${row.key} is already in the ${by > 0 ? 'last' : 'first'} group`)
}
