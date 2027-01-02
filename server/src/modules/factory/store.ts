import type { Context } from 'hono'
import { HttpError, newId, whole, type AccountId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import type { AgentSignature, DataOf } from '../../../../shared/index.ts'
import { earlierScope, notFound, projectsOf, requireFactory, type Scope } from './access.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { MutationResult, Reader, WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { keyOf, type About, type Actor, type Builder, type Touched } from './actor.ts'
import { editedSince } from './agentSteps.ts'
import { recordId } from './content.ts'
import { createSwitch, factoryOff, requireOn } from './switch.ts'

export function issueLink(value: unknown) {
  if (!value || typeof value !== 'object') return value
  const { repository, number, url, readAt } = value as Record<string, unknown>
  return { repository, number, url, readAt }
}

export type DraftKind = 'requirement' | 'blueprint' | 'workOrder' | 'testCase' | 'testRun' | 'feedback' | 'theme'
export type DraftCollection = 'requirements' | 'blueprints' | 'workOrders' | 'testCases' | 'testRuns' | 'feedback' | 'feedbackThemes'

const KINDS = {
  requirement: { name: 'requirement', collection: 'requirements', prefix: 'rqm', key: 'REQ' },
  blueprint: { name: 'blueprint', collection: 'blueprints', prefix: 'bpr', key: 'BP' },
  workOrder: { name: 'work_order', collection: 'workOrders', prefix: 'wor', key: 'WO' },
  testCase: { name: 'test_case', collection: 'testCases', prefix: 'tcs', key: 'TC' },
  testRun: { name: 'test_run', collection: 'testRuns', prefix: 'trn', key: 'TR' },
  feedback: { name: 'feedback', collection: 'feedback', prefix: 'fbk', key: 'FB' },
  theme: { name: 'theme', collection: 'feedbackThemes', prefix: 'thm', key: 'THM' },
} as const

const NAMES: ReadonlyMap<string, string> = new Map(Object.values(KINDS).map(({ collection, name }) => [collection, name]))

const TOLD = { requirements: KINDS.requirement.name, blueprints: KINDS.blueprint.name, workOrders: KINDS.workOrder.name, workAttempts: 'attempt' } as const

type Told = keyof typeof TOLD

export type CollectionOf<K extends DraftKind> = (typeof KINDS)[K]['collection']

type ReadCollection = DraftCollection | 'workAttempts'

export type Draft<C extends ReadCollection> = { id: string; rev: number; data: DataOf<C> }

type OwnFields = 'id' | 'key' | 'createdAt' | 'updatedAt'

export type NewDraft<C extends DraftCollection> = Omit<DataOf<C>, OwnFields>

export type Put = { collection: string; id: string; data: Record<string, unknown> }

type OnceOptions = { whileOff?: boolean }
type ActionScope = Scope & { beforeLock?(tx: Tx): Promise<void>; about?: About | ((tx: Tx) => Promise<About>) }
type Checked = { reader: Actor; scope: ActionScope }

export type FactoryStore = {
  forAction<T>(reader: Reader, scope: Scope, read: (tx: Tx) => Promise<T>): Promise<T>
  letIn(tx: Tx, caller: Reader, settled?: boolean): Promise<void>
  requireOpen(tx: Tx, reader: Reader, scope: Scope): Promise<void>
  onceFor<T>(reader: Actor, scope: ActionScope, key: string, make: (tx: Tx) => Promise<T>, options?: OnceOptions): Promise<T>
  tell(tx: Tx, accountId: AccountId, collection: Told, ids: readonly string[]): Promise<void>
  askFor(tx: Tx, by: Builder | undefined, order: string): Promise<void>
  onceAsked<T>(reader: Actor, scope: ActionScope, key: string, make: (tx: Tx) => Promise<T>, options?: OnceOptions): Promise<{ answer: T; isNew: boolean }>
  lock(tx: Tx, accountId: AccountId): Promise<void>
  once<T>(accountId: AccountId, key: string, make: (tx: Tx) => Promise<T>, options?: OnceOptions): Promise<T>
  hasProject(tx: Tx, accountId: AccountId, project: string): Promise<boolean>
  requireProject(tx: Tx, accountId: AccountId, project: string): Promise<void>
  create<K extends DraftKind>(tx: Tx, accountId: AccountId, kind: K, data: NewDraft<CollectionOf<K>>, reader?: Reader): Promise<Draft<CollectionOf<K>>>
  read<C extends ReadCollection>(accountId: AccountId, collection: C, id: string, tx?: Tx): Promise<Draft<C> | null>
  require<C extends DraftCollection>(accountId: AccountId, collection: C, id: string, tx?: Tx): Promise<Draft<C>>
  patch<C extends DraftCollection>(tx: Tx, accountId: AccountId, collection: C, id: string, data: Partial<DataOf<C>>, also?: readonly Put[]): Promise<Draft<C>>
  edit<C extends DraftCollection>(tx: Tx, person: Reader, collection: C, id: string, data: Partial<DataOf<C>>): Promise<Draft<C>>
  wordsOf<T>(tx: Tx, agent: AgentSignature | undefined, make: () => Promise<T>): Promise<T>
  remove(tx: Tx, accountId: AccountId, collection: DraftCollection, id: string): Promise<void>
  put<C extends string>(tx: Tx, accountId: AccountId, collection: C, id: string, data: DataOf<C>, told?: 'suggestion'): Promise<void>
  tellSuggestion(tx: Tx, accountId: AccountId, id: string): Promise<void>
}

export const ORIGIN = 'server:factory'

export { notFound }

export function idFrom(given: unknown): string {
  const id = recordId.safeParse(given)
  if (!id.success) throw notFound()
  return id.data
}

export const idIn = (c: Context): string => idFrom(c.req.param('id'))

const TEXT = ['title', 'body', 'criteria']
const SIGNED: readonly string[] = ['requirements', 'blueprints']

const withoutEmpty = <T extends object>(data: T): T => Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) as T

const live = <C extends ReadCollection>(record: WorkspaceRecord<C> | null): Draft<C> | null =>
  record?.data && !record.deleted ? { id: record.id, rev: record.rev, data: record.data } : null

const remembered = async <T>(q: Queryable, accountId: AccountId, key: string): Promise<{ response: T; projects: string[] | null; touched: Touched[] | null } | null> =>
  (await q.query<{ response: T; projects: string[] | null; touched: Touched[] | null }>('select response, projects, touched from factory_requests where account_id = $1 and key = $2', [accountId, key])).rows[0] ?? null

type Step = { agent: NonNullable<Actor['agent']>; touched?: Map<string, Touched> | undefined }

const steps = new WeakMap<Tx, Step>()

const agentIn = (tx: Tx) => {
  const agent = steps.get(tx)?.agent
  return agent && { agent }
}

function touch(tx: Tx, { collection, id, rev, deleted }: WorkspaceRecord, kind = NAMES.get(collection)) {
  const touched = steps.get(tx)?.touched
  if (!touched || !kind) return
  const earlier = touched.get(id)
  touched.set(id, { kind, id, before: earlier ? earlier.before : rev - 1 || null, after: deleted ? null : rev })
}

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
  if (result?.status === 'refused' && result.reason === 'switched_off') throw factoryOff()
  throw new Error(`The factory could not write ${collection}: ${result?.status ?? 'no result'}`)
}

export function createStore(platform: Platform, records: WorkspaceHandle, opensOwn: IdentityHandle['opensOwn'] = async () => false): FactoryStore {
  const { db, clock } = platform
  const off = createSwitch(records)

  const write = async <C extends string>(tx: Tx, accountId: AccountId, collection: C, id: string, op: 'put' | 'patch', data: DataOf<C> | Partial<DataOf<C>>, first: readonly Put[] = []) => {
    const changes = [...first.map(put => ({ ...put, op: 'put' as const })), { collection, id, op, data: data as Record<string, unknown> }]
    const results = await records.mutate<string>(accountId, ORIGIN, changes.map(change => ({ mutationId: `factory:${newId('req', clock.now().getTime())}`, ...change })), { tx, ...agentIn(tx) })
    const now = changes.map((change, i) => written(change.collection, results[i]))
    for (const record of now) touch(tx, record)
    return now.at(-1) as WorkspaceRecord<C>
  }

  async function requireAttempt(tx: Tx, reader: Reader, id: string, settled: boolean) {
    const attempt = await records.get(reader.workspace, 'workAttempts', id, { tx })
    if (!attempt?.data || attempt.deleted || !await records.mayUseFactory(tx, reader, [attempt.data.project], { order: attempt.data.order, settled })) throw notFound()
  }

  async function once<T>(accountId: AccountId, name: string, make: (tx: Tx) => Promise<T>, { whileOff = false }: OnceOptions = {}, checked?: Checked): Promise<T> {
    const actor = checked?.reader ?? { workspace: accountId, person: accountId }
    const key = keyOf(actor, name)
    const authorize = async (tx: Tx, first: Awaited<ReturnType<typeof remembered<T>>>) => {
      if (checked?.scope.liveAttempt) await requireAttempt(tx, checked.reader, checked.scope.liveAttempt, true)
      if (!checked || await records.isAlone(tx, checked.reader)) return null
      const scope = checked.scope
      const about = typeof scope.about === 'function' ? await scope.about(tx) : scope.about
      const refs = Object.entries(about ?? {}).flatMap(([kind, ids]) => ['projects', 'chats', 'computers'].includes(kind) ? [] : ids.map(id => [kind, id] as const))
      const projects = await projectsOf(records, tx, accountId, { ...scope, projects: [...(scope.projects ?? []), ...(about?.['projects'] ?? [])], records: [...(scope.records ?? []), ...refs] })
      const prior = first?.projects ?? (first ? await projectsOf(records, tx, accountId, earlierScope(key, first.response)) : [])
      await requireFactory(records, tx, checked.reader, [...projects, ...prior])
      if (first) await checked.scope.replay?.(tx, first.response)
      return projects
    }
    if (!checked) {
      const first = await remembered<T>(db, accountId, key)
      if (first) return first.response
    }
    return db.tx(async tx => {
      const about = checked?.scope.about
      await actor.still?.(tx, typeof about === 'function' ? await about(tx) : about)
      if (checked?.scope.beforeLock) {
        if (actor.agent) await store.letIn(tx, actor)
        await authorize(tx, null)
        await checked.scope.beforeLock(tx)
      }
      await store.lock(tx, accountId)
      if (actor.agent) await store.letIn(tx, actor)
      const first = await remembered<T>(tx, accountId, key)
      if (!first && !whileOff) await requireOn(off, tx, accountId)
      const projects = await authorize(tx, first)
      const finish = async () => {
        if (!actor.agent) return
        await store.letIn(tx, actor, true)
        await authorize(tx, first)
      }
      if (first) {
        await finish()
        await actor.done?.(tx, first.touched, false)
        return first.response
      }
      const seen = actor.agent && new Map<string, Touched>()
      if (seen && actor.agent) steps.set(tx, { agent: actor.agent, touched: seen })
      const response = whole(await make(tx).catch(async (error: unknown) => {
        if (error instanceof HttpError) await finish()
        throw error
      }))
      const touched = seen ? [...seen.values()] : null
      if (actor.agent) await finish()
      else if (checked && projects) await requireFactory(records, tx, checked.reader, projects, { settled: true })
      await tx.query('insert into factory_requests (account_id, key, response, created_at, projects, touched) values ($1, $2, $3, $4, $5, $6)', [accountId, key, JSON.stringify(response, (field, value: unknown) => field === 'githubIssue' ? issueLink(value) : value), clock.now(), projects, touched && JSON.stringify(touched)])
      await actor.done?.(tx, touched, true)
      return response
    })
  }

  const store: FactoryStore = {
    async lock(tx, accountId) {
      await tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [accountId])
    },

    async letIn(tx, caller, settled = false) {
      if (!await opensOwn(tx, caller)) throw notFound()
      await requireFactory(records, tx, caller, [], { settled })
    },

    async requireOpen(tx, reader, scope) {
      if (!await records.isAlone(tx, reader)) await requireFactory(records, tx, reader, await projectsOf(records, tx, reader.workspace, scope))
    },

    forAction(reader, scope, read) {
      return db.tx(async tx => {
        if (scope.liveAttempt) await requireAttempt(tx, reader, scope.liveAttempt, false)
        await store.requireOpen(tx, reader, scope)
        return read(tx)
      })
    },

    onceFor(reader, scope, key, make, options) {
      return once(reader.workspace, key, make, options, { reader, scope })
    },

    async onceAsked(reader, scope, key, make, options) {
      let isNew = false
      const answer = await store.onceFor(reader, scope, key, tx => {
        isNew = true
        return make(tx)
      }, options)
      return { answer, isNew }
    },

    once(accountId, key, make, options) {
      return once(accountId, key, make, options)
    },

    async tell(tx, accountId, collection, ids) {
      const touched = steps.get(tx)?.touched
      if (!touched || !ids.length) return
      for (const { id, rev } of await records.list<string>(accountId, collection, { tx, ids: [...ids], fields: ['key'] })) {
        if (!touched.has(id)) touched.set(id, { kind: TOLD[collection], id, before: rev, after: rev })
      }
    },

    async askFor(tx, by, id) {
      if (!by?.mayBuild) return
      const order = (await store.read(by.workspace, 'workOrders', id, tx))?.data
      if (order?.repository) await by.mayBuild(tx, { order: id, project: order.project, repository: order.repository })
    },

    async hasProject(tx, accountId, project) {
      const record = await records.get(accountId, 'projects', project, { tx })
      return !!record?.data && !record.deleted
    },

    async requireProject(tx, accountId, project) {
      if (!(await store.hasProject(tx, accountId, project))) throw new HttpError(404, 'project_not_found', 'This project was deleted or never existed.')
    },

    async create(tx, accountId, kind, data, reader) {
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
      if (reader && !await records.mayLinkFiles(tx, reader, collection, id, data as Record<string, unknown>)) throw notFound()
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
      return { ...draft, data: withoutEmpty(draft.data) }
    },

    async edit(tx, { workspace, person }, collection, id, data) {
      const [result] = await records.mutate<string>({ workspace, person }, 'browser', [{ mutationId: `factory:${newId('req', clock.now().getTime())}`, collection, id, op: 'patch', data: data as Record<string, unknown> }], { tx, ...agentIn(tx) })
      const record = written(collection, result)
      touch(tx, record)
      const draft = live(record as WorkspaceRecord<typeof collection>)
      if (!draft) throw notFound()
      return draft
    },

    async wordsOf(tx, agent, make) {
      if (!agent) return make()
      const step = steps.get(tx)
      steps.set(tx, { agent, touched: step?.touched })
      try {
        return await make()
      } finally {
        if (step) steps.set(tx, step)
        else steps.delete(tx)
      }
    },

    async remove(tx, accountId, collection, id) {
      const [result] = await records.mutate<string>(accountId, ORIGIN, [{ mutationId: `factory:${newId('req', clock.now().getTime())}`, collection, id, op: 'delete' }], { tx })
      if (result?.status !== 'applied') throw new Error(`The factory could not remove ${collection}: ${result?.status ?? 'no result'}`)
      touch(tx, result.record)
    },

    async put(tx, accountId, collection, id, data, told) {
      const record = await write(tx, accountId, collection, id, 'put', data)
      if (told) touch(tx, record, told)
    },

    async tellSuggestion(tx, accountId, id) {
      const touched = steps.get(tx)?.touched
      if (!touched || touched.has(id)) return
      const found = await records.get(accountId, 'factorySuggestions', id, { tx })
      if (found) touched.set(id, { kind: 'suggestion', id, before: found.rev, after: found.rev })
    },
  }
  return store
}
