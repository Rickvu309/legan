import { newId, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { LineReason, WorkOrder } from '../../../../shared/index.ts'
import type { Factory } from './context.ts'

export const LOOK_TOPIC = 'factory.line'

export type LookAsked = { accountId: AccountId }

const REVIEW_LIMIT = 3
const MOST_REVIEWS = 20

export const reviewLimitOf = (project: { reviewLimit?: unknown } | null | undefined): number => {
  const limit = project?.reviewLimit
  return typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= MOST_REVIEWS ? limit : REVIEW_LIMIT
}

export const lineOfText = ({ archivedAt, line }: Readonly<Record<string, unknown>>): Partial<WorkOrder> => (archivedAt && line ? { line: null } : {})

export async function askToLook({ outbox, clock }: Pick<Platform, 'outbox' | 'clock'>, tx: Tx, accountId: AccountId): Promise<void> {
  const { rowCount } = await tx.query('select 1 from factory_presses where account_id = $1 and ended_at is null limit 1', [accountId])
  if (rowCount) await outbox.add(tx, LOOK_TOPIC, newId('look', clock.now().getTime()), { accountId } satisfies LookAsked)
}

export type Unmerged = { id: string; key: string | null; ended: boolean }

export async function unmergedOf({ records, store }: Pick<Factory, 'records' | 'store'>, tx: Tx, accountId: AccountId, order: Pick<WorkOrder, 'blockedBy'>): Promise<Unmerged[]> {
  const unmerged: Unmerged[] = []
  for (const id of order.blockedBy ?? []) {
    const blocker = (await store.read(accountId, 'workOrders', id, tx))?.data
    const delivery = blocker?.latestDelivery ? (await records.get(accountId, 'workDeliveries', blocker.latestDelivery, { tx }))?.data : null
    if (delivery?.pullRequest?.state === 'merged') continue
    const closed = blocker?.stage === 'closed' || (blocker?.stage === 'delivery_failed' && delivery?.reason === 'pull_request_closed')
    unmerged.push({ id, key: blocker?.key ?? null, ended: !blocker || !!blocker.canceledAt || !!blocker.archivedAt || closed })
  }
  return unmerged
}

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

export function waitsText(key: string, unmerged: readonly Unmerged[], nameless = 'a deleted work order'): string {
  const named = (list: readonly Unmerged[]): string => listed.format(list.map(one => one.key ?? nameless))
  const ended = unmerged.filter(one => one.ended)
  const coming = unmerged.filter(one => !one.ended)
  return [
    ...(coming.length ? [`${key} waits for ${named(coming)} to be merged.`] : []),
    ...(ended.length ? [`${key} waits for ${named(ended)}, which ended without a merge.`] : []),
  ].join(' ')
}

export const reviewsWait = (count: number): string => `${count === 1 ? '1 result waits' : `${count} results wait`} for your review`

export function lineText(why: LineReason, blocked: string | null): string | null {
  if (why.kind === 'refused') return why.text
  if (why.kind === 'reviews') return why.count ? `${reviewsWait(why.count)}.` : 'Starts when a build of this project is reviewed.'
  return blocked
}

export function waitOf(unmerged: readonly Unmerged[]): LineReason | null {
  const ended = unmerged.find(one => one.ended)
  if (ended) return { kind: 'not_merged', order: ended.id }
  return unmerged.length ? { kind: 'merge', orders: unmerged.map(one => one.id) } : null
}
