import type { AccountId, Queryable, RunId } from '../../platform/index.ts'
import type { WorkItem } from './work.ts'

export async function waitingForConsent(q: Queryable, accountId: AccountId, items: Map<string, WorkItem>): Promise<void> {
  const runs = [...items.values()].map(item => item.progress.runId)
  if (!runs.length) return
  const { rows } = await q.query<{ run: RunId }>(
    "select main_run as run from subagents_wishes where account_id = $1 and main_run = any($2) and state = 'open'", [accountId, runs])
  const open = new Set(rows.map(row => row.run))
  for (const item of items.values()) if (open.has(item.progress.runId)) item.waitsForConsent = true
}

export async function chatsWaitingOn(q: Queryable, accountId: AccountId, session: string): Promise<string[]> {
  const { rows } = await q.query<{ main: string }>(
    "select distinct main_session as main from subagents_asks where account_id = $1 and asked_session = $2 and kind = 'work' order by main_session", [accountId, session])
  return rows.map(row => row.main)
}
