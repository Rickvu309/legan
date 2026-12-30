import { createHash, timingSafeEqual } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { answerTools, HttpError, parseId, takesUpTo, type Db, type Env, type RunId } from '../../platform/index.ts'
import type { ToolsProvider } from './store.ts'

type ToolSet = { path: string; names: readonly string[] }

type Entry = ToolSet & { provide: ToolsProvider }

type Opened = { entry: Entry; token: string }

type Asked = { id: unknown; method: string; name: unknown }

const ROUTE = '/runs/tools'
const PATH = `/api${ROUTE}`
const MAX_REQUEST_BYTES = 8_000_000
const PREFIX = 'mcp__legan__'

const closed = () => new HttpError(401, 'tools_closed', 'These tools are closed, because the run that used them has ended.')

const handOverMark = (leaseHash: string) => createHash('sha256').update(`tools:${leaseHash}`).digest('hex')

const keyShape = z.tuple([z.string(), z.string().regex(/^[0-9a-f]{64}$/), z.array(z.tuple([z.string(), z.string().regex(/^[\w-]+$/)])).min(1)])

const sealed = (runId: RunId, mark: string, sets: readonly (readonly [path: string, token: string])[]) => `runs_${Buffer.from(JSON.stringify([runId, mark, sets])).toString('base64url')}`

function readKey(authorization: string | undefined) {
  const text = /^Bearer runs_([\w-]+)$/.exec(authorization ?? '')?.[1]
  if (!text) throw closed()
  try {
    return keyShape.parse(JSON.parse(Buffer.from(text, 'base64url').toString()))
  } catch {
    throw closed()
  }
}

function askedIn(body: string): Asked | null {
  try {
    const { id, method, params } = JSON.parse(body) as { id?: unknown; method?: unknown; params?: { name?: unknown } }
    return typeof method === 'string' ? { id: id ?? null, method, name: params?.name } : null
  } catch {
    return null
  }
}

type Reply = { result?: { tools?: { name: string }[]; instructions?: string } }

async function replyIn(response: Response): Promise<Reply> {
  const text = await response.text()
  return JSON.parse(text.startsWith('{') ? text : (/^data: (.*)$/m.exec(text)?.[1] ?? '{}')) as Reply
}

function pass(c: Context<Env>, { entry, token }: Opened, body: Uint8Array<ArrayBuffer>): Promise<Response> {
  const headers = new Headers(c.req.raw.headers)
  for (const name of ['accept-encoding', 'transfer-encoding']) headers.delete(name)
  headers.set('authorization', `Bearer ${token}`)
  headers.set('content-length', String(body.byteLength))
  return c.get('within')(new Request(new URL(entry.path, c.req.url), { method: 'POST', headers, body, signal: c.req.raw.signal }))
}

async function together(c: Context<Env>, opened: readonly Opened[], body: Uint8Array<ArrayBuffer>) {
  const responses = await Promise.all(opened.map(async one => ({ entry: one.entry, response: await pass(c, one, body) })))
  const good = responses.filter(({ response }) => response.ok)
  for (const { entry, response } of responses) if (!response.ok) c.get('log').warn('runs.tools_left_out', { path: entry.path, status: response.status })
  if (!good.length) return { failed: responses[0]?.response, replies: [] }
  return { failed: null, replies: await Promise.all(good.map(async ({ entry, response }) => ({ entry, result: (await replyIn(response)).result }))) }
}

export function createToolSets(db: Pick<Db, 'query'>) {
  const entries: Entry[] = []

  const provide: ToolsProvider = async (tx, run) => {
    const answered = []
    for (const entry of entries) {
      const tools = await entry.provide(tx, run)
      if (tools) answered.push(tools)
    }
    if (answered.length < 2) return answered[0] ?? null
    const { rows } = await tx.query<{ lease_hash: string | null }>('select lease_hash from runs_runs where id = $1', [run.runId])
    if (!rows[0]?.lease_hash) throw new Error('A run gets its tools before it is handed out.')
    return { path: PATH, token: sealed(run.runId, handOverMark(rows[0].lease_hash), answered.map(({ path, token }) => [path, token])), allow: answered.flatMap(({ allow }) => allow) }
  }

  async function open(c: Context<Env>): Promise<Opened[]> {
    if (c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) throw closed()
    const [run, mark, sets] = readKey(c.req.header('authorization'))
    const opened = sets.flatMap(([path, token]) => entries.filter(entry => entry.path === path).map(entry => ({ entry, token })))
    if (opened.length !== sets.length || new Set(opened.map(({ entry }) => entry)).size !== sets.length) throw closed()
    const { rows } = await db.query<{ lease_hash: string }>("select lease_hash from runs_runs where id = $1 and state = 'running' and lease_hash is not null", [parseId('run', run)])
    if (!rows[0] || !timingSafeEqual(Buffer.from(handOverMark(rows[0].lease_hash)), Buffer.from(mark))) throw closed()
    return opened
  }

  async function answer(c: Context<Env>): Promise<Response> {
    const opened = await open(c)
    if (c.req.method !== 'POST') return c.body(null, 405)
    const body = new Uint8Array(await c.req.arrayBuffer())
    const text = new TextDecoder().decode(body)
    const asked = askedIn(text)
    c.header('cache-control', 'no-store')
    if (asked?.method === 'tools/call') {
      const owner = opened.find(({ entry }) => entry.names.includes(`${PREFIX}${String(asked.name)}`))
      if (owner) return pass(c, owner, body)
    }
    if (asked?.method === 'tools/list') {
      const { failed, replies } = await together(c, opened, body)
      if (failed) return failed
      const tools = replies.flatMap(({ entry, result }) => (result?.tools ?? []).filter(tool => entry.names.includes(`${PREFIX}${tool.name}`)))
      return c.json({ jsonrpc: '2.0', id: asked.id, result: { tools } })
    }
    const reply = await answerTools(text, [])
    if (asked?.method === 'initialize' && reply && 'result' in reply) {
      const { failed, replies } = await together(c, opened, body)
      if (failed) return failed
      const instructions = replies.flatMap(({ result }) => result?.instructions ?? []).join('\n\n')
      return c.json({ ...reply, result: { ...(reply.result as object), ...(instructions && { instructions }) } })
    }
    return reply ? c.json(reply) : c.body(null, 202)
  }

  return {
    provide,
    add(provider: ToolsProvider, { path, names }: ToolSet): void {
      for (const entry of entries) {
        if (entry.path === path) throw new Error(`Two sets of tools are at ${path}. Give each set a path of its own.`)
        const both = names.find(name => entry.names.includes(name))
        if (both) throw new Error(`The tools at ${entry.path} and at ${path} both have one named ${both.replace(PREFIX, '')}. Give one of them another name.`)
      }
      entries.push({ path, names, provide: provider })
    },
    routes(app: Hono<Env>): void {
      app.all(ROUTE, takesUpTo(MAX_REQUEST_BYTES), c => answer(c))
    },
  }
}
