import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { namedOnly } from './namedOnly.ts'
import { originOf } from './request.ts'
import { settingOf } from './setting.ts'
import type { Going } from './shownFiles.ts'
import { agreements } from './wishes.ts'
import type { Store } from './store.ts'

type Deps = { records: Pick<WorkspaceHandle, 'get'>; runs: Pick<RunsHandle, 'chats' | 'search'>; store: Pick<Store, 'latest' | 'on'> }
export type WhyNot = 'subagents_off' | 'chat_closed' | 'only_named' | 'not_agreed' | 'said_no' | 'mark_unseen'

const LONGEST = 50

export async function whyNot(tx: Tx, { records, runs, store }: Deps, { accountId, main, person, to }: { accountId: AccountId; main: string; person: AccountId; to?: { asked: string; kind: 'ask' | 'work'; run: RunId; files?: readonly Going[]; sentAt?: Date } }): Promise<WhyNot | null> {
  if (!store.on(accountId) || !await settingOf(records, accountId, { tx })) return 'subagents_off'
  if (!(await records.get(accountId, 'agentSessions', main, { tx }))?.data) return 'chat_closed'
  if (!to) return null
  const { asked, kind, run, files = [], sentAt } = to
  const only = await namedOnly(tx, { records, runs, store }, { workspace: accountId, person, session: main })
  if (!only || only.chats.includes(asked)) return null
  if (!only.asks) return 'only_named'
  const is = (await agreements(tx, runs.chats, { accountId, main, run, kind, files, ...(sentAt && { sentAt }) })).get(asked)
  return is === 'agreed' ? null : is ?? 'not_agreed'
}

export type First = { run: RunId; chats: ReadonlySet<string>; isWhole: boolean }

export async function firstRequest(q: Queryable, chats: Pick<RunsHandle['chats'], 'asker'>, accountId: AccountId, run: RunId): Promise<First> {
  const seen = new Set<string>()
  let request = run
  for (let i = 0; i < LONGEST; i++) {
    const { run: first, last, isWhole } = await originOf(q, chats, accountId, request)
    request = first
    if (!last) break
    seen.add(last.sessionId)
    if (!last.writerRun) return { run: request, chats: seen, isWhole }
    request = last.writerRun
  }
  return { run: request, chats: seen, isWhole: true }
}
