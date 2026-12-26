import type { AccountId, Queryable } from '../../platform/index.ts'
import type { RunsHandle, RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

const ASKS_LAST = /[?？][\s\p{Z}\p{Pe}\p{Pf}\p{Pi}"'`!！\p{Extended_Pictographic}\p{Emoji_Modifier}\p{RI}\p{Cf}\p{Mn}]*$/u
const STOPPED: ReadonlySet<RunView['state']> = new Set(['failed', 'lost', 'stopped'])
const CLOSED = new Set(['done', 'canceled', 'duplicate'])

export const isQuestion = (typed: string): boolean => ASKS_LAST.test(typed)

type Deps = { db: Queryable; records: Pick<WorkspaceHandle, 'issue' | 'closedIssues' | 'madeAgainAt'>; work: Pick<RunsHandle, 'newestOn'> }

export async function isAboutStopped({ db, records, work }: Deps, accountId: AccountId, refs: readonly string[]): Promise<boolean> {
  const { rows } = await db.query<{ item: string | null; at: Date; may_read: boolean }>(
    `select e.item_id as item, e.at, coalesce(p.may_read, true) as may_read from bot_entries e left join bot_people p on p.account_id = e.account_id
     where e.account_id = $1 and e.refs && $2::text[] order by e.at desc, e.seq desc limit 1`,
    [accountId, refs],
  )
  const [about] = rows
  if (!about?.item || !about.may_read) return false
  const { item, at } = about
  const [issue, closed, madeAgain, run] = await Promise.all([records.issue(accountId, item), records.closedIssues(accountId, [item]), records.madeAgainAt(accountId, [item]), work.newestOn(accountId, item)])
  if (!issue || CLOSED.has(String(issue.status)) || closed.has(item) || (madeAgain.get(item) ?? at) > at) return false
  return run !== null && STOPPED.has(run.state) && new Date(run.createdAt) <= at
}
