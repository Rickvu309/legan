import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { requestAt } from './request.ts'
import { reachIn } from './rights.ts'
import { SESSION, type Store } from './store.ts'
import { agreedChats } from './wishes.ts'
import { NAMES_BEGIN, namesIn, type Allowed } from './tools.ts'

type Deps = { records: Pick<WorkspaceHandle, 'get'>; runs: Pick<RunsHandle, 'chats' | 'search'>; store: Pick<Store, 'latest'> }

async function wordsOfMain(tx: Tx, chats: Deps['runs']['chats'], workspace: AccountId, person: AccountId, runId: RunId): Promise<string[]> {
  const main = (await chats.asker(tx, workspace, runId))?.writerRun
  return main ? chats.ownWords(tx, workspace, person, { run: await requestAt(tx, chats, workspace, main) }) : []
}

export async function namedOnly(tx: Tx, { records, runs, store }: Deps, { workspace, person, session, runId }: { workspace: AccountId; person: AccountId; session: string; runId?: RunId }): Promise<Allowed | null> {
  const reach = reachIn((await records.get(workspace, 'settings', 'computer', { tx }))?.data)
  if (reach === 'any') return null
  const asks = reach === 'ask'
  const own = await runs.chats.ownWords(tx, workspace, person, { chat: session, having: NAMES_BEGIN })
  const ofMain = runId && session.startsWith(SESSION) ? await wordsOfMain(tx, runs.chats, workspace, person, runId) : []
  const names = new Set([...own, ...ofMain].flatMap(namesIn))
  const named = [...(await runs.search.named(tx, { workspace, person }, [...names])).values()].flatMap(found => (found.length === 1 ? found : []))
  const subagents = (await store.latest(tx, workspace, session)).map(row => row.session)
  return { names, own: new Set(subagents), chats: [...new Set([...named, ...subagents])], asks, agreed: asks && runId ? await agreedChats(tx, runs.chats, { accountId: workspace, main: session, run: runId, kind: 'read' }) : new Set() }
}
