import type { FitsWait, OrderFits, OtherFits, WorkAttempt, WorkDelivery, WorkOrder, WorkOrderStage } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Factory } from './context.ts'
import { landedHead } from './follow.ts'

type Stores = Pick<Factory, 'platform' | 'records' | 'store'>

export type OpenResult = { order: string; project: string; key: string; attempt: string; n: number; head: string; machine: string; endedAt: string; moved: boolean; fits: OrderFits | null }

const OPEN: ReadonlySet<WorkOrderStage> = new Set(['review', 'accepted', 'delivering', 'delivery_failed', 'delivered', 'changes_requested'])

type Merged = Pick<WorkDelivery, 'pullRequest'> | null | undefined

const isMerged = (delivery: Merged): boolean => delivery?.pullRequest?.state === 'merged'

function fitsIn(project: string, given: OrderFits, projects: ReadonlyMap<string, string | undefined>): OrderFits {
  const { old, others, ...fits } = given
  const sameProject = (order: string) => !!project && projects.get(order) === project
  const peers = others?.filter(one => sameProject(one.order))
  return { ...fits, ...(old && sameProject(old.merged) && { old }), ...(peers?.length && { others: peers }) }
}

export const visibleFits = (records: WorkspaceHandle): NonNullable<Parameters<WorkspaceHandle['policy']>[1]['whenRead']> => async (tx, reader, rows) => {
  const orders = rows.flatMap(row => row.data ? [{ row, data: row.data as WorkOrder }] : [])
  const refs = [...new Set(orders.flatMap(({ data }) => [...data.fits?.others?.map(one => one.order) ?? [], ...data.fits?.old?.merged ? [data.fits.old.merged] : []]))]
  if (!refs.length) return new Map(orders.map(({ row, data }) => [row, data]))
  const projects = new Map((await records.list(reader.workspace, 'workOrders', { tx, ids: refs, fields: ['project'] })).map(({ id, data }) => [id, data?.project]))
  return new Map(orders.map(({ row, data }) => [row, data.fits ? { ...data, fits: fitsIn(data.project, data.fits, projects) } : data]))
}

export const staysOpen = (stage: WorkOrderStage, delivery: Merged): boolean => {
  if (!OPEN.has(stage) || isMerged(delivery)) return false
  if (stage === 'changes_requested') return delivery?.pullRequest?.state === 'open'
  return true
}

export const startsToWait = (before: WorkOrderStage, after: WorkOrderStage, delivery: Merged): boolean => !OPEN.has(before) && staysOpen(after, delivery)

export async function openResults({ records }: Pick<Stores, 'records'>, tx: Tx, accountId: AccountId, repository: string): Promise<OpenResult[]> {
  const listed = await records.list(accountId, 'workOrders', { tx, fields: ['project', 'key', 'stage', 'archivedAt', 'latestAttempt', 'acceptedAttempt', 'latestDelivery', 'fits'] })
  const orders = listed.flatMap(({ id, data }) => {
    const current = data?.acceptedAttempt ?? data?.latestAttempt
    return data && !data.archivedAt && OPEN.has(data.stage) && current ? [{ ...data, id, current }] : []
  })
  if (!orders.length) return []
  const projects = new Map(listed.map(({ id, data }) => [id, data?.project]))
  const deliveries = new Map((await records.list(accountId, 'workDeliveries', { tx, ids: orders.flatMap(one => one.latestDelivery ?? []), fields: ['attempt', 'head', 'branch', 'pullRequest'] })).map(({ id, data }) => [id, data]))
  const deliveryOf = ({ latestDelivery, current }: (typeof orders)[number]) => {
    const found = latestDelivery ? deliveries.get(latestDelivery) : null
    return found?.attempt === current ? found : null
  }
  const open = orders.filter(one => staysOpen(one.stage, deliveryOf(one)))
  const attempts = new Map((await records.list(accountId, 'workAttempts', { tx, ids: open.map(one => one.current), fields: ['n', 'state', 'repository', 'target', 'evidence', 'endedAt', 'startedAt'] })).map(({ id, data }) => [id, data]))
  return open.flatMap((one): OpenResult[] => {
    const attempt = attempts.get(one.current)
    const head = attempt?.evidence?.head
    if (!attempt || attempt.state !== 'done' || attempt.repository !== repository || !head || head === attempt.evidence?.base) return []
    const delivery = deliveryOf(one)
    const moved = !!delivery?.pullRequest && delivery.branch !== undefined && delivery.pullRequest.head !== landedHead(delivery.pullRequest, delivery)
    return [{ order: one.id, project: one.project, key: one.key, attempt: one.current, n: attempt.n, head, machine: attempt.target.machine, endedAt: attempt.endedAt ?? attempt.startedAt, moved, fits: one.fits ? fitsIn(one.project, one.fits, projects) : null }]
  }).toSorted((a, b) => (a.endedAt === b.endedAt ? 0 : a.endedAt < b.endedAt ? 1 : -1))
}

export async function keepFits({ store }: Pick<Stores, 'store'>, tx: Tx, accountId: AccountId, order: string, fits: OrderFits | null): Promise<void> {
  try {
    await store.patch(tx, accountId, 'workOrders', order, { fits })
  } catch (error) {
    if (!(error instanceof HttpError && error.code === 'too_large')) throw error
  }
}

export const ownFits = ({ attempt, head, fits }: OpenResult): OrderFits => (fits?.attempt === attempt && fits.head === head ? fits : { attempt, head, main: null })

export const pairWith = (one: OpenResult, other: OpenResult): OtherFits | null =>
  one.project === other.project ? ownFits(one).others?.find(({ order, attempt, head }) => order === other.order && attempt === other.attempt && head === other.head) ?? null : null

export const lacksPair = (one: OpenResult, other: OpenResult): boolean =>
  [pairWith(one, other), pairWith(other, one)].some(found => !found || found.answer === 'unknown')

export async function sayWait(stores: Pick<Stores, 'store'>, tx: Tx, accountId: AccountId, results: readonly OpenResult[], why: FitsWait): Promise<void> {
  for (const one of results) {
    const fits = ownFits(one)
    if (fits.wait !== why || (fits.old && fits.old.why !== why)) await keepFits(stores, tx, accountId, one.order, { ...fits, wait: why, ...(fits.old && { old: { ...fits.old, why } }) })
  }
}

export const askForPairs = ({ clock }: Pick<Factory['platform'], 'clock'>, tx: Tx, accountId: AccountId, { repository, target }: Pick<WorkAttempt, 'repository' | 'target'>): Promise<unknown> =>
  tx.query(
    `insert into factory_compares (account_id, repository, machine, due_at) values ($1, $2, $3, $4)
     on conflict (account_id, repository, machine) do update set misses = 0, due_at = excluded.due_at`,
    [accountId, repository, target.machine, clock.now()],
  )

export async function askToCompare(stores: Stores, tx: Tx, accountId: AccountId, before: Merged, { order, repository, pullRequest }: Pick<WorkDelivery, 'order' | 'repository' | 'pullRequest'>): Promise<void> {
  if (isMerged(before) || !isMerged({ pullRequest })) return
  const now = stores.platform.clock.now()
  const project = (await stores.records.get(accountId, 'workOrders', order, { tx }))?.data?.project
  if (!project) return
  const open = (await openResults(stores, tx, accountId, repository)).filter(one => one.order !== order && one.project === project)
  for (const one of open) {
    const { wait: _wait, ...fits } = ownFits(one)
    await keepFits(stores, tx, accountId, one.order, { ...fits, old: { since: now.toISOString(), merged: order } })
  }
  for (const machine of new Set(open.map(one => one.machine))) {
    await tx.query(
      `insert into factory_compares (account_id, repository, machine, due_at, merges) values ($1, $2, $3, $4, 1)
       on conflict (account_id, repository, machine) do update set merges = factory_compares.merges + 1, misses = 0, due_at = excluded.due_at`,
      [accountId, repository, machine, now],
    )
  }
}

export const leavesFits = (order: Pick<WorkOrder, 'fits'>, stage: WorkOrderStage, attempt: string | null, delivery: Merged): boolean =>
  !!order.fits && (!staysOpen(stage, delivery) || order.fits.attempt !== attempt)
