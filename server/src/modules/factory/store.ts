import type { Context } from 'hono'
import { HttpError, newId, whole, type AccountId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import type { DataOf } from '../../../../shared/index.ts'
import type { MutationResult, WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { keyOf, type Actor } from './actor.ts'
import { editedSince } from './agentSteps.ts'
import { recordId } from './content.ts'
import { createSwitch, requireOn } from './switch.ts'

export type DraftKind = 'requirement' | 'blueprint' | 'workOrder' | 'testCase' | 'testRun' | 'feedback' | 'theme'
export type DraftCollection = 'requirements' | 'blueprints' | 'workOrders' | 'testCases' | 'testRuns' | 'feedback' | 'feedbackThemes'

const KINDS = {
  requirement: { collection: 'requirements', prefix: 'rqm', key: 'REQ' },
  blueprint: { collection: 'blueprints', prefix: 'bpr', key: 'BP' },
  workOrder: { collection: 'workOrders', prefix: 'wor', key: 'WO' },
  testCase: { collection: 'testCases', prefix: 'tcs', key: 'TC' },
  testRun: { collection: 'testRuns', prefix: 'trn', key: 'TR' },
  feedback: { collection: 'feedback', prefix: 'fbk', key: 'FB' },
  theme: { collection: 'feedbackThemes', prefix: 'thm', key: 'THM' },
} as const

export type CollectionOf<K extends DraftKind> = (typeof KINDS)[K]['collection']

type ReadCollection = DraftCollection | 'workAttempts'

export type Draft<C extends ReadCollection> = { id: string; rev: number; data: DataOf<C> }

type OwnFields = 'id' | 'key' | 'createdAt' | 'updatedAt'

export type NewDraft<C extends DraftCollection> = Omit<DataOf<C>, OwnFields>

export type Put = { collection: string; id: string; data: Record<string, unknown> }

export type FactoryStore = {
  lock(tx: Tx, accountId: AccountId): Promise<void>
  once<T>(who: AccountId | Actor, key: string, make: (tx: Tx) => Promise<T>, options?: { whileOff?: boolean }): Promise<T>
  hasProject(tx: Tx, accountId: AccountId, project: string): Promise<boolean>
  requireProject(tx: Tx, accountId: AccountId, project: string): Promise<void>
  create<K extends DraftKind>(tx: Tx, accountId: AccountId, kind: K, data: NewDraft<CollectionOf<K>>): Promise<Draft<CollectionOf<K>>>
  read<C extends ReadCollection>(accountId: AccountId, collection: C, id: string, tx?: Tx): Promise<Draft<C> | null>
  require<C extends DraftCollection>(accountId: AccountId, collection: C, id: string, tx?: Tx): Promise<Draft<C>>
  patch<C extends DraftCollection>(tx: Tx, accountId: AccountId, collection: C, id: string, data: Partial<DataOf<C>>, also?: readonly Put[]): Promise<Draft<C>>
  remove(tx: Tx, accountId: AccountId, collection: DraftCollection, id: string): Promise<void>
  put<C extends string>(tx: Tx, accountId: AccountId, collection: C, id: string, data: DataOf<C>): Promise<void>
}

export const ORIGIN = 'server:factory'

export const notFound = (): HttpError => new HttpError(404, 'not_found', 'Nothing is here.')

export function idIn(c: Context): string {
  const id = recordId.safeParse(c.req.param('id'))
  if (!id.success) throw notFound()
  return id.data
}

const TEXT = ['title', 'body', 'criteria']
const SIGNED: readonly string[] = ['requirements', 'blueprints']

const live = <C extends ReadCollection>(record: WorkspaceRecord<C> | null): Draft<C> | null =>
  record?.data && !record.deleted ? { id: record.id, rev: record.rev, data: record.data } : null

const remembered = async <T>(q: Queryable, accountId: AccountId, key: string): Promise<{ response: T } | null> =>
  (await q.query<{ response: T }>('select response from factory_requests where account_id = $1 and key = $2', [accountId, key])).rows[0] ?? null

export const within = (store: Pick<FactoryStore, 'read'>) => async <C extends DraftCollection>(tx: Tx, accountId: AccountId, collection: C, project: string, ids: readonly (string | null | undefined)[], what: string): Promise<Draft<C>[]> => {
  const found: Draft<C>[] = []
  for (const id of ids) {
    if (!id) continue
    const record = await store.read(accountId, collection, id, tx)
    if (!record || record.data.project !== project) throw new HttpError(422, 'link_not_found', `${what} is not in this project. Choose another one.`)
    found.push(record)
  }
  return found
}

const written = (collection: string, result: MutationResult | undefined): WorkspaceRecord => {
  if (result?.status === 'applied') return result.record
  if (result?.status === 'refused' && result.reason === 'too_large') throw new HttpError(413, 'too_large', 'This is too large to save. Split it in two.')
  if (result?.status === 'refused' && (result.reason === 'not_found' || result.reason === 'deleted')) throw notFound()
  throw new Error(`The factory could not write ${collection}: ${result?.status ?? 'no result'}`)
}

export function createStore(platform: Platform, records: WorkspaceHandle): FactoryStore {
  const { db, clock } = platform
  const off = createSwitch(records)

  const write = async <C extends string>(tx: Tx, accountId: AccountId, collection: C, id: string, op: 'put' | 'patch', data: DataOf<C> | Partial<DataOf<C>>, first: readonly Put[] = []) => {
    const changes = [...first.map(put => ({ ...put, op: 'put' as const })), { collection, id, op, data: data as Record<string, unknown> }]
    const results = await records.mutate<string>(accountId, ORIGIN, changes.map(change => ({ mutationId: `factory:${newId('req', clock.now().getTime())}`, ...change })), { tx })
    return changes.map((change, i) => written(change.collection, results[i])).at(-1) as WorkspaceRecord<C>
  }

  const store: FactoryStore = {
    async lock(tx, accountId) {
      await tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [accountId])
    },

    async once(who, name, make, { whileOff = false } = {}) {
      const actor: Actor = typeof who === 'string' ? { workspace: who, person: who } : who
      const { workspace: accountId, still } = actor
      const key = keyOf(actor, name)
      const first = still ? null : await remembered<Awaited<ReturnType<typeof make>>>(db, accountId, key)
      if (first) return first.response
      return db.tx(async tx => {
        await still?.(tx)
        await store.lock(tx, accountId)
        const again = await remembered<Awaited<ReturnType<typeof make>>>(tx, accountId, key)
        if (again) return again.response
        if (!whileOff) await requireOn(off, tx, accountId)
        const response = whole(await make(tx))
        await tx.query('insert into factory_requests (account_id, key, response, created_at) values ($1, $2, $3, $4)', [accountId, key, JSON.stringify(response), clock.now()])
        return response
      })
    },

    async hasProject(tx, accountId, project) {
      const record = await records.get(accountId, 'projects', project, { tx })
      return !!record?.data && !record.deleted
    },

    async requireProject(tx, accountId, project) {
      if (!(await store.hasProject(tx, accountId, project))) throw new HttpError(404, 'project_not_found', 'This project was deleted or never existed.')
    },

    async create(tx, accountId, kind, data) {
      const { collection, prefix, key } = KINDS[kind]
      await store.requireProject(tx, accountId, data.project)
      const { rows } = await tx.query<{ n: number }>(
        `insert into factory_counters (account_id, kind, n) values ($1, $2, 1)
         on conflict (account_id, kind) do update set n = factory_counters.n + 1 returning n`,
        [accountId, kind],
      )
      const now = clock.now()
      const id = newId(prefix, now.getTime())
      const at = now.toISOString()
      const record = await write(tx, accountId, collection, id, 'put', { ...data, id, key: `${key}-${rows[0]?.n ?? 1}`, createdAt: at, updatedAt: at } as unknown as DataOf<CollectionOf<typeof kind>>)
      return { id, rev: record.rev, data: record.data } as unknown as Draft<CollectionOf<typeof kind>>
    },

    async read(accountId, collection, id, tx) {
      return live(await records.get(accountId, collection, id, tx ? { tx } : {}))
    },

    async require(accountId, collection, id, tx) {
      const draft = await store.read(accountId, collection, id, tx)
      if (!draft) throw notFound()
      return draft
    },

    async patch(tx, accountId, collection, id, data, also) {
      const isUnsigned = SIGNED.includes(collection) && !('textBy' in data) && TEXT.some(field => field in data)
      const before = isUnsigned ? (await store.read(accountId, collection, id, tx))?.data : null
      const record = await write(tx, accountId, collection, id, 'patch', before ? { ...data, ...editedSince(before, { ...before, ...data }) } : data, also)
      const draft = live(record)
      if (!draft) throw notFound()
      return draft
    },

    async remove(tx, accountId, collection, id) {
      const [result] = await records.mutate<string>(accountId, ORIGIN, [{ mutationId: `factory:${newId('req', clock.now().getTime())}`, collection, id, op: 'delete' }], { tx })
      if (result?.status !== 'applied') throw new Error(`The factory could not remove ${collection}: ${result?.status ?? 'no result'}`)
    },

    async put(tx, accountId, collection, id, data) {
      await write(tx, accountId, collection, id, 'put', data)
    },
  }
  return store
}
