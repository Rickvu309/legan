import type { AccountId, Tx } from '../../platform/index.ts'
import type { SpecPin, SpecRevisionContent, WorkOrder } from '../../../../shared/index.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { attemptId, createStarts, type Starts } from './attempts.ts'
import type { Factory } from './context.ts'
import { askToLook } from './line.ts'
import { revisionId, type Revisions } from './revisions.ts'
import { createStore, ORIGIN } from './store.ts'
import { createOrders } from './workOrders.ts'

const READ_ONCE: ReadonlySet<string> = new Set(['workOrders', 'workAttempts', 'workReviews', 'workDeliveries', 'guidanceNotes', 'projects', 'computers'])

type Found = WorkspaceRecord | null
type Records = Pick<WorkspaceHandle, 'get' | 'list' | 'mutate'>

export function readOnce(records: WorkspaceHandle, tx: Tx, accountId: AccountId) {
  const known = new Map<string, Map<string, Found>>()
  const open = new Map<string, Map<string, Found>>()
  const whole = new Set<string>()
  const of = (where: typeof known, collection: string): Map<string, Found> => {
    const kept = where.get(collection) ?? new Map<string, Found>()
    where.set(collection, kept)
    return kept
  }
  const isMine = (account: Parameters<Records['get']>[0], collection: string, inside: unknown): boolean => account === accountId && inside === tx && READ_ONCE.has(collection)
  const at = (collection: string, id: string): Found => (of(open, collection).has(id) ? of(open, collection) : of(known, collection)).get(id) ?? null

  const load = async (collection: string, ids: readonly string[] | null): Promise<void> => {
    if (whole.has(collection)) return
    const kept = of(known, collection)
    const missing = ids && [...new Set(ids)].filter(id => !kept.has(id))
    if (missing && !missing.length) return
    const found = await records.list(accountId, collection, { tx, ...(missing && { ids: missing }) })
    for (const id of missing ?? []) kept.set(id, null)
    for (const record of found) kept.set(record.id, record)
    if (!ids) whole.add(collection)
  }

  const reads: Records = {
    async get(account, collection, id, options = {}) {
      if (!isMine(account, collection, options.tx)) return records.get(account, collection, id, options)
      await load(collection, [id])
      return at(collection, id) as WorkspaceRecord<typeof collection> | null
    },
    async list(account, collection, options = {}) {
      if (options.fields || !isMine(account, collection, options.tx)) return records.list(account, collection, options)
      await load(collection, options.ids ?? null)
      const ids = new Set(options.ids ?? [...of(known, collection).keys(), ...of(open, collection).keys()])
      return [...ids].flatMap(id => at(collection, id) ?? []) as WorkspaceRecord<typeof collection>[]
    },
    async mutate(account, origin, mutations, options = {}) {
      const results = await records.mutate(account, origin, mutations, options)
      for (const result of results) {
        if (result.status !== 'applied' || !isMine(account, result.record.collection, options.tx)) continue
        const { collection, id, deleted } = result.record
        of(open, collection).set(id, deleted ? null : (JSON.parse(JSON.stringify(result.record)) as WorkspaceRecord))
      }
      return results
    },
  }

  return {
    records: { ...records, ...reads } satisfies WorkspaceHandle,
    load,
    keep() {
      for (const [collection, written] of open) for (const [id, record] of written) of(known, collection).set(id, record)
      open.clear()
    },
    drop: () => open.clear(),
  }
}

export type Together = Pick<Factory, 'records' | 'store' | 'orders'> & { starts: Starts; released(): void; undone(): void; end(): Promise<void> }

export async function startTogether(factory: Factory, tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<Together> {
  await factory.records.mutate(accountId, ORIGIN, [], { tx })
  return readTogether(factory, tx, accountId, ids)
}

export async function readTogether(factory: Factory, tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<Together> {
  const { records, load, keep, drop } = readOnce(factory.records, tx, accountId)
  const ordersAt = async (asked: readonly string[]): Promise<Partial<WorkOrder>[]> => (await records.list(accountId, 'workOrders', { tx, ids: asked })).flatMap(({ id, data }) => (data ? [{ ...data, id }] : []))
  const mine = await ordersAt(ids)
  const all = [...mine, ...await ordersAt(mine.flatMap(order => order.blockedBy ?? []))]
  await load('workDeliveries', all.flatMap(order => order.latestDelivery ?? []))
  const attempts = await records.list(accountId, 'workAttempts', { tx, ids: mine.flatMap(({ id = '', attempts: made = 0 }) => Array.from({ length: made + 1 }, (_, i) => attemptId(id, i + 1))) })
  await load('workReviews', attempts.flatMap(({ data }) => data?.review ?? []))
  const pins = new Map(mine.flatMap(({ pins: chosen }): SpecPin[] => (chosen ? [chosen.blueprint, ...chosen.requirements] : [])).map(pin => [revisionId(pin.id, pin.revision), pin]))
  const texts: ReadonlyMap<string, SpecRevisionContent> = pins.size ? await factory.revisions.several(accountId, [...pins.values()], tx) : new Map()

  const looks = { asked: false, now: false }
  const store = { ...createStore(factory.platform, records), lock: async () => {} }
  const revisions: Pick<Revisions, 'several'> = {
    async several(account, asked, q) {
      if (account !== accountId) return factory.revisions.several(account, asked, q)
      const missing = asked.filter(pin => !texts.has(revisionId(pin.id, pin.revision)))
      return missing.length ? new Map([...texts, ...await factory.revisions.several(account, missing, q)]) : texts
    },
  }
  const orders = createOrders({ platform: factory.platform, records, store, revisions, look: async () => { looks.now = true } })
  return {
    records,
    store,
    orders,
    starts: createStarts({ ...factory, records, store, orders }),
    released() {
      keep()
      looks.asked ||= looks.now
      looks.now = false
    },
    undone() {
      drop()
      looks.now = false
    },
    async end() {
      if (looks.asked) await askToLook(factory.platform, tx, accountId)
    },
  }
}
