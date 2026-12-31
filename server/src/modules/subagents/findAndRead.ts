import { createHash, randomBytes } from 'node:crypto'
import { answerTools, takesUpTo, type AccountId, type ModuleHandle, type Platform, type Tx } from '../../platform/index.ts'
import { can } from '../../platform/agents/agentList.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { createKeys, type Holding } from './keys.ts'
import { isShut, reachIn } from './rights.ts'
import type { Store } from './store.ts'
import { chatsNamedIn, closed, NAMES_BEGIN, namesIn, TOOL_NAMES, toolsOf, type Allowed } from './tools.ts'

const ROUTE = '/subagents/tools'
const PATH = `/api${ROUTE}`
const MAX_REQUEST_BYTES = 100_000

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

type ToolsRun = Parameters<Parameters<RunsHandle['tools']>[0]>[1]
type Deps = { platform: Platform; records: WorkspaceHandle; work: RunsHandle; store: Pick<Store, 'latest' | 'on'> }

export function findAndRead({ platform, records, work, store }: Deps): Pick<ModuleHandle, 'routes'> {
  const { db } = platform
  const keys = createKeys(platform)
  const isOpen = (workspace: AccountId, person: AccountId): boolean => person === workspace && store.on(workspace)

  async function allowed(tx: Tx, { workspace, person, session }: Holding): Promise<Allowed | null> {
    if (reachIn((await records.get(workspace, 'settings', 'computer', { tx }))?.data) === 'any') return null
    const names = new Set((await work.chats.ownWords(tx, workspace, person, { chat: session, having: NAMES_BEGIN })).flatMap(namesIn))
    const named = [...(await work.search.named(tx, { workspace, person }, [...names])).values()].flatMap(found => (found.length === 1 ? found : []))
    const own = (await store.latest(tx, workspace, session)).map(row => row.session)
    return { names, own: new Set(own), chats: [...new Set([...named, ...own])] }
  }

  async function begin(tx: Tx, run: ToolsRun, hasTools: boolean): Promise<Holding | null> {
    if (!isOpen(run.accountId, run.startedBy) || run.startedFrom !== null) return null
    const holding: Holding = { runId: run.runId, workspace: run.accountId, person: run.startedBy, session: run.sessionId, outside: run.mode === 'outside' }
    const holder = { outside: holding.outside, web: run.web }
    const names = namesIn(run.message).length ? (await work.chats.ownWords(tx, run.accountId, run.startedBy, { run: run.runId })).flatMap(namesIn) : []
    const canRead = hasTools && !isShut(holder) && can(run.agent, 'readsChats')
    if (names.length) run.tell(await chatsNamedIn(tx, work.search, holding, holder, names, canRead))
    return canRead ? holding : null
  }

  work.tools(async (tx, run) => {
    const holding = await begin(tx, run, true)
    if (!holding) return null
    const token = `subs_${randomBytes(32).toString('base64url')}`
    await keys.keep(tx, holding, hashOf(token))
    return { path: PATH, token, allow: TOOL_NAMES }
  }, { path: PATH, tools: toolsOf(work.search, db, allowed, () => { throw closed() }).map(one => one.listed) }, async (tx, run) => void await begin(tx, run, false))

  return {
    routes(app) {
      app.all(ROUTE, takesUpTo(MAX_REQUEST_BYTES), async c => {
        if (c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) throw closed()
        const token = /^Bearer (subs_[\w-]+)$/.exec(c.req.header('authorization') ?? '')?.[1]
        const holding = token ? await keys.holding(hashOf(token)) : null
        if (!holding || !isOpen(holding.workspace, holding.person) || (await work.get(holding.workspace, holding.runId))?.state !== 'running') throw closed()
        if (c.req.method !== 'POST') return c.body(null, 405)
        const reply = await answerTools(await c.req.text(), toolsOf(work.search, db, allowed, () => holding))
        c.header('cache-control', 'no-store')
        return reply ? c.json(reply) : c.body(null, 202)
      })
    },
  }
}
