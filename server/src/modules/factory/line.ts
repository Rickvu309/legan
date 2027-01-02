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

export type Unmerged = { id: string; key: string | null; ended: boolean; unseen?: boolean; target?: string }

export async function unmergedOf({ records, store }: Pick<Factory, 'records' | 'store'>, tx: Tx, accountId: AccountId, order: Pick<WorkOrder, 'blockedBy'>): Promise<Unmerged[]> {
  const unmerged: Unmerged[] = []
  for (const id of order.blockedBy ?? []) {
    const blocker = (await store.read(accountId, 'workOrders', id, tx))?.data
    const delivery = blocker?.latestDelivery ? (await records.get(accountId, 'workDeliveries', blocker.latestDelivery, { tx }))?.data : null
    let pull = delivery?.pullRequest ?? null
    if (!pull && blocker) {
      const earlier = (await records.list(accountId, 'workDeliveries', { tx, fields: ['order', 'n', 'pullRequest'] }))
        .flatMap(({ data }) => data?.order === id && data.pullRequest ? [data] : [])
        .toSorted((a, b) => b.n - a.n)[0]
      pull = earlier?.pullRequest ?? null
    }
    if (pull?.state === 'merged' && !pull.otherBranch) continue
    const closed = (pull?.state === 'merged' && pull.otherBranch) || blocker?.stage === 'closed' || (blocker?.stage === 'delivery_failed' && delivery?.reason === 'pull_request_closed')
    const unseen = (blocker?.stage === 'accepted' || blocker?.stage === 'delivery_failed') && !!blocker.repository && !blocker.repository.startsWith('github.com/')
    unmerged.push({ id, ...(unseen && { unseen }), ...(pull?.state === 'merged' && pull.otherBranch && pull.target && { target: pull.target }), key: blocker?.key ?? null, ended: !blocker || !!blocker.canceledAt || !!blocker.archivedAt || closed })
  }
  return unmerged
}

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

export function waitsText(key: string, unmerged: readonly Unmerged[], nameless = 'a deleted work order'): string {
  const named = (list: readonly Unmerged[]): string => listed.format(list.map(one => one.key ?? nameless))
  const ended = unmerged.filter(one => one.ended && !one.target)
  const unseen = unmerged.filter(one => one.unseen && !one.ended)
  const coming = unmerged.filter(one => !one.ended && !one.unseen)
  return [
    ...unmerged.flatMap(one => one.target ? [`${one.key} was merged into ${one.target}. ${key} waits for it on the default branch.`] : []),
    ...(coming.length ? [`${key} waits for ${named(coming)} to be merged.`] : []),
    ...(unseen.length ? [`Legan can’t see whether ${named(unseen)} ${unseen.length === 1 ? 'was' : 'were'} merged.`] : []),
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
  if (ended) return { kind: 'not_merged', order: ended.id, ...(ended.target && { target: ended.target }) }
  if (!unmerged.length) return null
  return { kind: unmerged.every(one => one.unseen) ? 'unseen' : 'merge', orders: unmerged.map(one => one.id) }
}
