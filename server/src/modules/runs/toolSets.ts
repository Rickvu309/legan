import { createHash, timingSafeEqual } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { answerTools, HttpError, parseId, takesUpTo, type AccountId, type Db, type Env, type RunId } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { ToolsProvider } from './store.ts'

export type ToolSet = { path: string; tools: readonly { name: string }[]; instructions?: string; instructionsFor?: string }

type Entry = ToolSet & { provide: ToolsProvider }

type Opened = { entry: Entry; token: string; tools: ToolSet['tools'] }

type Asked = { id: unknown; method: string; name: unknown }

const ROUTE = '/runs/tools'
const PATH = `/api${ROUTE}`
const MAX_REQUEST_BYTES = 8_000_000

const closed = () => new HttpError(401, 'tools_closed', 'These tools are closed, because the run that used them has ended.')

const handOverMark = (leaseHash: string) => createHash('sha256').update(`tools:${leaseHash}`).digest('hex')

const keyShape = z.tuple([z.string(), z.string().regex(/^[0-9a-f]{64}$/), z.array(z.tuple([z.string(), z.string().regex(/^[\w-]+$/)]).rest(z.string())).min(1)])

const sealed = (runId: RunId, mark: string, sets: readonly (readonly [path: string, token: string, ...only: string[]])[]) => `runs_${Buffer.from(JSON.stringify([runId, mark, sets])).toString('base64url')}`

function givenIn({ tools }: ToolSet, allow: readonly string[]): string[] {
  const names = tools.map(({ name }) => name)
  const given = names.filter(name => allow.includes(`mcp__legan__${name}`))
  return given.length < names.length ? given : []
}

type Known = { entry: Pick<ToolSet, 'instructions' | 'instructionsFor'>; tools: ToolSet['tools'] }

const instructionsOf = (sets: readonly Known[]): string =>
  sets.flatMap(({ entry, tools }) => (entry.instructions && (!entry.instructionsFor || tools.some(({ name }) => name === entry.instructionsFor)) ? [entry.instructions] : [])).join('\n\n')

const listOf = (sets: readonly Known[]) => ({ tools: sets.flatMap(({ tools }) => tools) })

async function answersOf(sets: readonly Known[]): Promise<Record<string, unknown>> {
  const greeting = await answerTools(JSON.stringify({ method: 'initialize' }), [], instructionsOf(sets))
  return { ...(greeting && 'result' in greeting && { initialize: greeting.result }), 'tools/list': listOf(sets) }
}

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

function pass(c: Context<Env>, { entry, token }: Opened, body: Uint8Array<ArrayBuffer>): Promise<Response> {
  const headers = new Headers(c.req.raw.headers)
  headers.set('authorization', `Bearer ${token}`)
  return c.get('within')(new Request(new URL(entry.path, c.req.url), { method: 'POST', headers, body, signal: c.req.raw.signal }))
}

export function createToolSets(db: Pick<Db, 'tx'>, accounts: Pick<IdentityHandle, 'membershipIn'>) {
  const entries: Entry[] = []

  const provide: ToolsProvider = async (tx, run) => {
    const answered = []
    for (const entry of entries) {
      const tools = await entry.provide(tx, run)
      if (tools) answered.push({ tools, only: givenIn(entry, tools.allow), known: { entry, tools: entry.tools.filter(({ name }) => tools.allow.includes(`mcp__legan__${name}`)) } })
    }
    if (!answered[0]) return null
    const answers = await answersOf(answered.map(({ known }) => known))
    if (answered.length < 2) return { ...answered[0].tools, answers }
    const { rows } = await tx.query<{ lease_hash: string | null }>('select lease_hash from runs_runs where id = $1', [run.runId])
    if (!rows[0]?.lease_hash) throw new Error('A run gets its tools before it is handed out.')
    return { path: PATH, token: sealed(run.runId, handOverMark(rows[0].lease_hash), answered.map(({ tools: { path, token }, only }) => [path, token, ...only])), allow: answered.flatMap(({ tools }) => tools.allow), answers }
  }

  function opened(c: Context<Env>) {
    if (c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) throw closed()
    const [run, mark, given] = readKey(c.req.header('authorization'))
    const sets = given.map(([path, token, ...only]): Opened => {
      const entry = entries.find(each => each.path === path)
      if (!entry) throw closed()
      return { entry, token, tools: only.length ? entry.tools.filter(({ name }) => only.includes(name)) : entry.tools }
    })
    if (new Set(sets.map(({ entry }) => entry)).size !== sets.length) throw closed()
    return { run, mark, sets }
  }

  async function requireRunning(run: string, mark: string): Promise<void> {
    const isOpen = await db.tx(async tx => {
      const { rows } = await tx.query<{ lease_hash: string; account_id: AccountId; person: AccountId }>("select lease_hash, account_id, coalesce(started_by, account_id) as person from runs_runs where id = $1 and state = 'running' and lease_hash is not null", [parseId('run', run)])
      const [row] = rows
      return !!row && timingSafeEqual(Buffer.from(handOverMark(row.lease_hash)), Buffer.from(mark)) && !!(await accounts.membershipIn(tx, { workspace: row.account_id, person: row.person }))
    })
    if (!isOpen) throw closed()
  }

  async function answer(c: Context<Env>): Promise<Response> {
    const { run, mark, sets } = opened(c)
    await requireRunning(run, mark)
    const body = new Uint8Array(await c.req.arrayBuffer())
    await requireRunning(run, mark)
    if (c.req.method !== 'POST') return c.body(null, 405)
    const text = new TextDecoder().decode(body)
    const asked = askedIn(text)
    const owner = asked?.method === 'tools/call' && sets.find(({ tools }) => tools.some(tool => tool.name === asked.name))
    if (owner) return pass(c, owner, body)
    c.header('cache-control', 'no-store')
    if (asked?.method === 'tools/list') return c.json({ jsonrpc: '2.0', id: asked.id, result: listOf(sets) })
    const reply = await answerTools(text, [], instructionsOf(sets))
    return reply ? c.json(reply) : c.body(null, 202)
  }

  return {
    provide,
    add(provider: ToolsProvider, set: ToolSet): void {
      const { path, tools } = set
      const wrong = tools.find(({ name }) => !/^[a-z_]+$/.test(name))
      if (wrong) throw new Error(`The tool ${wrong.name} at ${path} has a name that computers refuse. Use only the letters a to z and _.`)
      for (const entry of entries) {
        if (entry.path === path) throw new Error(`Two sets of tools are at ${path}. Give each set a path of its own.`)
        const both = tools.find(({ name }) => entry.tools.some(tool => tool.name === name))
        if (both) throw new Error(`The tools at ${entry.path} and at ${path} both have one named ${both.name}. Give one of them another name.`)
      }
      entries.push({ ...set, provide: provider })
    },
    routes(app: Hono<Env>): void {
      app.all(ROUTE, takesUpTo(MAX_REQUEST_BYTES), c => answer(c))
    },
  }
}
