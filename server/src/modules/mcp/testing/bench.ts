import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { z } from 'zod'
import { ToolRefused, type AccountId, type Module, type Platform, type Use } from '../../../platform/index.ts'
import { NO_MIGRATIONS } from '../../../platform/testing/index.ts'
import { files } from '../../files/index.ts'
import type { Grant } from '../../grants/index.ts'
import { connections } from '../../grants/testing/connections.ts'
import { machines } from '../../machines/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type Reader, type WorkspaceHandle } from '../../workspace/index.ts'
import { createCalls } from '../call.ts'
import { createActionLog } from '../log.ts'
import { MISSING, type Named } from '../scope.ts'
import type { AgentTool, ReadTool, WriteTool } from '../types.ts'

type Data = Record<string, unknown>
type Reach = Partial<Pick<Grant, 'level' | 'projects'>>

const collection = z.enum(['issues', 'documents', 'projects'])
const nameOf = (data: Data | null) => String(data?.['title'] ?? data?.['name'] ?? '')
const labels = { title: 'Stand-in', words: 'Stands in.' }

type More = { modules: readonly Module[]; tools(platform: Platform, use: Use): readonly AgentTool[] }

export async function bench(t: TestContext, more?: More) {
  let handles: { records: WorkspaceHandle; runs: RunsHandle } | undefined
  let others: readonly AgentTool[] = []
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(platform, use) {
      handles = { records: use(workspace), runs: use(runs) }
      others = more?.tools(platform, use) ?? []
      return {}
    },
  }
  const c = await connections(t, [files, machines, runs, ...(more?.modules ?? []), probe])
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
      return (await call.page(rows, ({ id }) => id, ({ id, data }) => ({ text: nameOf(data), data: { id } }))).answer
    }),
  }
  const beside: ReadTool = {
    ...labels, name: 'beside', app: 'office', level: 'read', writes: false, input: {},
    use: (_asked, call) => db.tx(async tx => {
      const kept = await (await call.scopeIn(tx)).keep(about.items, ({ named }) => named)
      return { text: kept.map(({ name }) => name).join(), data: { count: kept.length } }
    }),
  }
  const saveInput = { id: z.string(), project: z.string().nullable(), isNew: z.boolean().optional(), isPrivate: z.boolean().optional() }
  const save: WriteTool<typeof saveInput> = {
    ...labels, name: 'save', app: 'office', level: 'act', writes: true, destructive: false, idempotent: true, input: saveInput,
    async write({ id, project, isNew, isPrivate }, call) {
      await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        const issues = { issues: [id] }
        await scope.change({ ...(!isNew && issues), ...(project && { projects: [project] }) }, async () => {
          await between.write?.()
          const change = isNew ? { op: 'put' as const, data: { title: 'Made', team: null, project, ...(isPrivate && { importedPrivate: true }) } } : { op: 'patch' as const, data: { project } }
          const [result] = await records.mutate<string>(scope.grant, 'browser', [{ mutationId: call.key, collection: 'issues', id, ...change }], { tx })
          assert.equal(result?.status, 'applied')
        }, () => issues)
      })
      return { records: [{ kind: 'issue', id, before: null, after: 1 }], facts: {} }
    },
    answer: async () => ({ text: 'Saved', data: {} }),
  }
  const order: ReadTool = { ...labels, name: 'order', app: 'factory', level: 'read', writes: false, input: {}, use: async () => ({ text: 'Order', data: {} }) }
  const tools: AgentTool[] = [open, all, beside, save, order, ...others]
  const calls = createCalls({ platform: c.platform, grants: c.grants, ...handles, log: createActionLog(c.platform) }, tools)

  let n = 0
  const put = async (place: AccountId, rows: readonly (readonly [collection: string, id: string, data: Data])[]) => {
    const results = await records.mutate<string>(place, 'browser', rows.map(([kind, id, data]) => ({ mutationId: `put-${++n}`, op: 'put', collection: kind, id, data })))
    assert.deepEqual(results.map(({ status }) => status), rows.map(() => 'applied'))
  }
  const drop = async (place: AccountId, kind: string, id: string) =>
    assert.equal((await records.mutate<string>(place, 'browser', [{ mutationId: `drop-${++n}`, op: 'delete', collection: kind, id }]))[0]?.status, 'applied')
  const connect = async (reader: Reader, reach: Reach = {}) => {
    const { id, access } = await c.connect(reader, { level: 'full', projects: 'all', repositories: 'all', ...reach })
    let grant = await c.grants.check(access)
    const use = async (name: string, given: Data = {}) => {
      grant = await c.grants.check(access) ?? grant
      assert.ok(grant)
      return calls.use(grant, name, name === 'save' ? { request_id: `r-${++n}`, ...given } : given, new AbortController().signal)
    }
    const names = async (kind: z.output<typeof collection>) => (await use('all', { collection: kind })).content[0].text.split('\n').filter(Boolean).toSorted()
    const offered = async () => {
      const now = await c.grants.check(access)
      return now ? calls.list(now).map(({ name }) => name) : []
    }
    return { id, use, names, offered }
  }
  return { c, records, runs: handles.runs, tools, between, about, put, drop, connect }
}
