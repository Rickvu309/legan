import type { LineReason, WorkOrder } from '../../../../../shared/index.ts'
import { knownStage, stageIs, unknownStage } from '../kit/stages.ts'
import { missingOf } from '../work-orders/missing.ts'
import type { OrderRow } from '../work-orders/row.ts'

export const MOST_ORDERS = 50
const MOST_KEYS = 4

const together = new Intl.ListFormat('en-GB', { type: 'conjunction' })

export function listed(names: readonly string[], most = MOST_KEYS, noun = ''): string {
  const more = names.length - most
  return together.format(more > 0 ? [...names.slice(0, most), `${more} more${noun && ` ${noun}${more === 1 ? '' : 's'}`}`] : names)
}

type Known = ReadonlyMap<string, Pick<WorkOrder, 'key' | 'archivedAt' | 'canceledAt'>>

function endedWords(order: ReturnType<Known['get']>): string {
  if (!order) return 'A work order it waits for was deleted'
  if (order.canceledAt) return `${order.key} was canceled without a merge`
  return order.archivedAt ? `${order.key} was archived without a merge` : `The pull request of ${order.key} was closed without a merge`
}

const LEFT = 'Not started, because the person who put it in line left the workspace.'

export function lineWords(why: LineReason, orders: Known): string {
  const keys = (ids: readonly string[]) => listed(ids.map(id => orders.get(id)?.key ?? 'a deleted work order'))
  switch (why.kind) {
    case 'merge': return `Waiting for ${keys(why.orders)} to be merged`
    case 'unseen': return `Legan can’t see whether ${keys(why.orders)} ${why.orders.length === 1 ? 'was' : 'were'} merged. If so, build anyway.`
    case 'not_merged': return why.target ? `${orders.get(why.order)?.key ?? 'The work'} was merged into ${why.target}. Check the default branch before you build anyway.` : endedWords(orders.get(why.order))
    case 'reviews': return why.count ? `${why.count === 1 ? '1 result waits' : `${why.count} results wait`} for your review` : 'Starts when a build of this project is reviewed'
    case 'refused': return why.reason === 'starter_left' ? LEFT : why.text
  }
}

export function startWords(start: number, waits: readonly LineReason[]): string {
  const one = waits.length === 1
  const now = start ? `${start} ${start === 1 ? 'starts' : 'start'} now. ` : ''
  const later = waits.some(why => why.kind === 'not_merged' || why.kind === 'unseen') ? '' : ` and ${one ? 'starts' : 'start'} without another press`
  return `${now}${waits.length} ${one ? 'waits' : 'wait'} in line${later}.`
}

export const sentence = (words: string): string => /[.!?…]$/.test(words) ? words : `${words}.`

type Say = (keys: string, one: boolean) => string

const STAGES: Partial<Record<WorkOrder['stage'], Say>> = {
  draft: (keys, one) => `${keys} ${one ? 'isn’t' : 'aren’t'} marked ready.`,
  review: (keys, one) => `${keys} ${one ? 'waits' : 'wait'} for your review.`,
  accepted: (keys, one) => `${keys} ${one ? 'is' : 'are'} already accepted.`,
  delivering: (keys, one) => `${keys} ${one ? 'is' : 'are'} being delivered.`,
  delivered: (keys, one) => `${keys} ${one ? 'is' : 'are'} already delivered.`,
  canceled: (keys, one) => `${keys} ${one ? 'was' : 'were'} canceled.`,
}

const building: Say = (keys, one) => `${keys} ${one ? 'is' : 'are'} already being built.`

function refusal({ stage, order }: OrderRow, lacks: (repository: string) => string | null): [id: string, say: Say] | null {
  if (!knownStage(stage)) return ['unknown', unknownStage]
  if (stageIs(stage, 'beingBuilt')) return ['beingBuilt', building]
  if (!stageIs(stage, 'starts')) return [stage, STAGES[stage] ?? unknownStage]
  const missing = order.title.trim() ? missingOf(order) : 'Give it a title first.'
  const problem = missing ?? (order.repository && lacks(order.repository))
  return problem ? [problem, keys => `${keys}: ${sentence(problem)}`] : null
}

export function whoCanStart(rows: readonly OrderRow[], lacks: (repository: string) => string | null = () => null): { can: OrderRow[]; why: string[] } {
  const can: OrderRow[] = []
  const groups = new Map<string, { say: Say; keys: string[] }>()
  const leave = (row: OrderRow, id: string, say: Say) => {
    const group = groups.get(id) ?? { say, keys: [] }
    groups.set(id, group)
    group.keys.push(row.key)
  }
  for (const row of rows) {
    const no = refusal(row, lacks)
    if (no) leave(row, ...no)
    else if (can.length === MOST_ORDERS) leave(row, 'most', (keys, one) => `${keys} ${one ? 'doesn’t' : 'don’t'} fit. One press builds ${MOST_ORDERS} at most.`)
    else can.push(row)
  }
  return { can, why: [...groups.values()].map(({ say, keys }) => say(listed(keys), keys.length === 1)) }
}

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`

export function pressedWords(started: number, waiting: number): string | null {
  if (started && waiting) return `${started} started, ${waiting} in line`
  if (started) return `${count(started, 'build')} started`
  return waiting ? `${waiting} in line` : null
}

const KEPT = 'Results that are finished stay.'

export function stopWords(builds: number, waiting: number): { title: string; body: string } {
  if (!builds) return { title: `Take ${count(waiting, 'work order')} out of the line?`, body: `${waiting === 1 ? 'It doesn’t' : 'They don’t'} start by ${waiting === 1 ? 'itself' : 'themselves'} any more. ${KEPT}` }
  return { title: `Stop ${count(builds, 'build')}?`, body: `${waiting ? `${count(waiting, 'more work order')} ${waiting === 1 ? 'leaves' : 'leave'} the line. ` : ''}Work that isn’t finished can’t be reviewed. ${KEPT}` }
}

export function stoppedWords({ stopped, removed }: { stopped: readonly string[]; removed: readonly string[] }): string {
  if (stopped.length && removed.length) return `${stopped.length} stopped, ${removed.length} out of the line`
  if (stopped.length) return `${count(stopped.length, 'build')} stopped`
  return removed.length ? `${removed.length} out of the line` : 'Nothing was running'
}
