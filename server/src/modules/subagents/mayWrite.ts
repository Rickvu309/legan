import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { namedOnly } from './namedOnly.ts'
import { settingOf } from './setting.ts'
import { agreedChats } from './wishes.ts'
import { requestOf, type Store } from './store.ts'

type Deps = { records: Pick<WorkspaceHandle, 'get'>; runs: Pick<RunsHandle, 'chats' | 'search'>; store: Pick<Store, 'latest' | 'on'> }
export type WhyNot = 'subagents_off' | 'chat_closed' | 'only_named' | 'not_agreed'

const LONGEST = 50

export async function whyNot(tx: Tx, { records, runs, store }: Deps, { accountId, main, person, to }: { accountId: AccountId; main: string; person: AccountId; to?: { asked: string; kind: 'ask' | 'work'; run: RunId } }): Promise<WhyNot | null> {
  if (!store.on(accountId) || !await settingOf(records, accountId, { tx })) return 'subagents_off'
  if (!(await records.get(accountId, 'agentSessions', main, { tx }))?.data) return 'chat_closed'
  if (!to) return null
  const { asked, kind, run } = to
  const only = await namedOnly(tx, { records, runs, store }, { workspace: accountId, person, session: main })
  if (!only || only.chats.includes(asked)) return null
  if (!only.asks) return 'only_named'
  return (await agreedChats(tx, runs.chats, { accountId, main, run, kind })).has(asked) ? null : 'not_agreed'
}

export async function firstRequest(tx: Tx, chats: Pick<RunsHandle['chats'], 'asker'>, accountId: AccountId, run: RunId): Promise<{ run: RunId; chats: ReadonlySet<string> }> {
  const seen = new Set<string>()
  let request = run
  for (let i = 0; i < LONGEST; i++) {
    const own = await chats.asker(tx, accountId, request)
    if (!own) break
    const before = requestOf({ runId: request, requestId: own.requestId })
    const first = before === request ? own : await chats.asker(tx, accountId, before)
    request = before
    seen.add(own.sessionId)
    if (first?.writtenBy?.by !== 'agent' || !first.writerRun) break
    request = first.writerRun
  }
  return { run: request, chats: seen }
}
