import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { TestContext } from 'node:test'
import { z } from 'zod'
import { ToolRefused, type AccountId, type Module, type Platform, type Tx, type Use } from '../../../platform/index.ts'
import { secondIn, type TestPlatform } from '../../../platform/testing/index.ts'
import { bot } from '../../bot/index.ts'
import { needs } from '../../needs/index.ts'
import { mcp } from '../index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { factory, type FactoryHandle } from '../../factory/index.ts'
import { files } from '../../files/index.ts'
import { grants, type Grant } from '../../grants/index.ts'
import { connections, EVERYWHERE } from '../../grants/testing/connections.ts'
import { identity, type IdentityHandle } from '../../identity/index.ts'
import { machines } from '../../machines/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type Reader, type WorkspaceHandle } from '../../workspace/index.ts'
import { createCalls } from '../call.ts'
import { createActionLog } from '../log.ts'
import { pages } from '../pages.ts'
import { MISSING, type Named } from '../scope.ts'
import type { AgentTool, Outcome, ReadTool, WriteCall, WriteTool } from '../types.ts'

type Data = Record<string, unknown>
type Reach = Partial<Pick<Grant, 'level' | 'projects' | 'repositories'>>

const collection = z.enum(['issues', 'documents', 'projects'])
const nameOf = (data: Data | null) => String(data?.['title'] ?? data?.['name'] ?? '')
const labels = { title: 'Stand-in', words: 'Stands in.' }
const acts = { app: 'office', level: 'act', writes: true, destructive: false, idempotent: true } as const

const wrote = async (ids: readonly string[], call: WriteCall, tx: Tx) => {
  const outcome: Outcome = { records: ids.map(id => ({ kind: 'issue', id, before: null, after: 1 })), facts: {} }
  await call.done(tx, outcome)
  return outcome
}

type More = { platform?: TestPlatform; startMcp?: boolean; tools(platform: Platform, use: Use): readonly AgentTool[] }

export async function bench(t: TestContext, more?: More) {
  let handles: { identity: IdentityHandle; records: WorkspaceHandle; runs: RunsHandle; factory: FactoryHandle } | undefined
  let others: readonly AgentTool[] = []
  const probe: Module = {
    name: 'mcp',
    migrations: new URL('../migrations/', import.meta.url),
    start(platform, use) {
      handles = { identity: use(identity), records: use(workspace), runs: use(runs), factory: use(factory) }
      others = more?.tools(platform, use) ?? []
      if (more?.startMcp) return mcp.start(platform, use)
      const sources = { ...handles, platform, grants: use(grants), documents: use(documents) }
      return { routes: app => pages(app, sources) }
    },
  }
  const c = await connections(t, [files, machines, runs, decks, documents, factory, ...(more?.startMcp ? [needs, bot] : []), probe], more?.platform)
  assert.ok(handles)
  const { records } = handles
  const { db } = c.platform
  const between: { read?: () => Promise<unknown>; write?: () => Promise<unknown> } = {}
  const about: { items: readonly { name: string; named: Named }[] } = { items: [] }

  const openInput = { collection, id: z.string() }
  const open: ReadTool<typeof openInput> = {
    ...labels, name: 'open', app: 'office', level: 'read', writes: false, input: openInput,
    use: (asked, call) => db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      await between.read?.()
      const [row] = await scope.list(asked.collection, { ids: [asked.id] })
      if (!row) throw new ToolRefused(MISSING)
      return { text: nameOf(row.data), data: { id: row.id } }
    }),
  }
  const allInput = { collection, cursor: z.string().optional() }
  const all: ReadTool<typeof allInput> = {
    ...labels, name: 'all', app: 'office', level: 'read', writes: false, input: allInput,
    use: (asked, call) => db.tx(async tx => {
      const rows = await (await call.scopeIn(tx)).list(asked.collection)
      return (await call.page(rows, ({ id }) => [id], ({ id, data }) => ({ text: nameOf(data), data: { id } }))).answer
    }),
  }
  const beside: ReadTool = {
    ...labels, name: 'beside', app: 'office', level: 'read', writes: false, input: {},
    use: (_asked, call) => db.tx(async tx => {
      const kept = await (await call.scopeIn(tx)).keep(about.items, ({ named }) => named)
      return { text: kept.map(({ name }) => name).join(), data: { count: kept.length } }
    }),
  }
  const saveInput = { id: z.string(), project: z.string().nullable() }
  const save: WriteTool<typeof saveInput> = {
    ...labels, ...acts, name: 'save', input: saveInput,
    write: ({ id, project }, call) => db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      await scope.change({ issues: [id], ...(project && { projects: [project] }) }, async () => {
        await between.write?.()
        await records.mutate<string>(scope.grant, 'browser', [{ mutationId: call.key, collection: 'issues', id, op: 'patch', data: { project } }], { tx })
      })
      return wrote([id], call, tx)
    }),
    answer: async () => ({ text: 'Saved', data: {} }),
  }
  const makeInput = { project: z.string().nullable(), isPrivate: z.boolean().optional(), kind: z.enum(['issues', 'documents']).default('issues'), team: z.string().nullable().default(null), below: z.number().default(0) }
  const make: WriteTool<typeof makeInput> = {
    ...labels, ...acts, name: 'make', input: makeInput,
    write: ({ project, isPrivate, kind, team, below }, call) => db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      const ids = await scope.change(project ? { projects: [project] } : {}, async newId => {
        const made: string[] = []
        for (let at = 0; at <= below; at++) made.push(kind === 'issues' ? await newId(kind, { team }) : await newId(kind))
        const data = kind === 'issues' ? { title: 'Made', team, project, ...(isPrivate && { importedPrivate: true }) } : { title: 'Made', owner: scope.grant.person, visibility: 'Workspace', project }
        await records.mutate<string>(scope.grant, 'browser', made.map((id, at) => ({ mutationId: `${call.key}:${at}`, collection: kind, id, op: 'put', data: { ...data, ...(at > 0 && { parent: made[0] }) } })), { tx })
        return made
      })
      return wrote(ids, call, tx)
    }),
    answer: async ({ records: made }) => ({ text: 'Made', data: { id: made[0]?.id, ids: made.map(({ id }) => id) } }),
  }
  const order: ReadTool = { ...labels, name: 'order', app: 'factory', level: 'read', writes: false, input: {}, use: async () => ({ text: 'Order', data: {} }) }
  const tools: AgentTool[] = [open, all, beside, save, make, order, ...others]
  const calls = createCalls({ platform: c.platform, grants: c.grants, ...handles, log: createActionLog(c.platform) }, tools)

  let n = 0
  const put = async (place: AccountId, rows: readonly (readonly [collection: string, id: string, data: Data])[]) => {
    const results = await records.mutate<string>(place, 'browser', rows.map(([kind, id, data]) => ({ mutationId: `put-${++n}`, op: 'put', collection: kind, id, data })))
    assert.deepEqual(results.map(({ status }) => status), rows.map(() => 'applied'))
  }
  const drop = async (place: AccountId, kind: string, id: string) =>
    assert.equal((await records.mutate<string>(place, 'browser', [{ mutationId: `drop-${++n}`, op: 'delete', collection: kind, id }]))[0]?.status, 'applied')
  const connect = async (reader: Reader, reach: Reach = {}) => {
    let choice = { ...EVERYWHERE, level: 'full' as Grant['level'], ...reach }
    const { id, access } = await c.connect(reader, choice)
    const narrow = async (less: Reach) => {
      const next = { ...choice, ...less }
      const places = { projects: next.projects === 'all' ? [] : next.projects.map(project => ({ id: project, name: project })), repositories: next.repositories === 'all' ? [] : next.repositories }
      assert.equal(typeof await c.change(reader, id, choice, next, places), 'object')
      choice = next
    }
    const end = async () => assert.equal(await c.grants.disconnect(reader, id), true)
    let grant = await c.grants.check(access)
    const use = async (name: string, given: Data = {}) => {
      grant = await c.grants.check(access) ?? grant
      assert.ok(grant)
      return calls.use(grant, name, tools.find(tool => tool.name === name)?.writes ? { request_id: `r-${++n}`, ...given } : given, new AbortController().signal)
    }
    const names = async (kind: z.output<typeof collection>) => (await use('all', { collection: kind })).content[0].text.split('\n').filter(Boolean).toSorted()
    const offered = async () => {
      const now = await c.grants.check(access)
      return now ? calls.list(now).map(({ name }) => name) : []
    }
    return { id, use, names, offered, narrow, end }
  }
  const secondOf = async (work: () => Promise<unknown>): Promise<string[]> => {
    const { query, tx } = { query: db.query.bind(db), tx: db.tx.bind(db) }
    const inside = new AsyncLocalStorage<true>()
    const nested: string[] = []
    db.tx = (run, ...rest) => {
      if (inside.getStore()) nested.push('a transaction')
      return tx(one => inside.run(true, () => run(one)), ...rest)
    }
    try {
      return [...(await secondIn(c, work)), ...nested]
    } finally {
      Object.assign(db, { query, tx })
    }
  }
  return { c, ...handles, tools, between, about, put, drop, connect, secondOf }
}
