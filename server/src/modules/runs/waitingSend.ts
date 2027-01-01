import type { WaitingAnswer } from '../../../../shared/index.ts'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Sent } from './ownLine.ts'

export type Seen = { state: string; reason?: string | undefined; revision?: string | undefined }

export function stillShown(current: WaitingAnswer, seen?: Seen): boolean {
  return !seen || (seen.state === current.state && seen.reason === current.reason && seen.revision === current.revision)
}

const CHANGED = 'greatest(sent_at, let_go_at, paused_at, ended_at, handed_at)'
export const REVISION = `(extract(epoch from ${CHANGED}) * 1000000)::bigint::text as revision`
export const nextChange = (time: string) => `greatest(${time}::timestamptz, ${CHANGED} + interval '1 microsecond')`

export const refusalTime = (time: string) => `ended_at = case when state <> 'unclear' then ${nextChange(time)} end,
  let_go_at = case when state = 'unclear' then ${nextChange(time)} else let_go_at end`

export const TARGET_CLOSED = { code: 'target_closed', message: 'You can no longer open the issue, document or project you chose. Choose another one and send the message again.' }

export function targetClosed(records: Pick<WorkspaceHandle, 'closedRunSources'>) {
  return async (tx: Tx, workspace: AccountId, { person, sent }: { person: AccountId; sent: Sent | null }) => {
    const { issueId, documentId, projectId } = sent ?? {}
    const ids = [issueId, documentId, projectId].filter((id): id is string => !!id)
    if (!ids.length) return false
    const closed = await records.closedRunSources(tx, { workspace, person }, ids)
    return !!((issueId && closed(issueId, 'issues')) || (documentId && closed(documentId, 'documents')) || (projectId && closed(projectId, 'projects')))
  }
}

export async function stoppedSince(tx: Tx, accountId: AccountId, session: string, duringRun?: string): Promise<boolean> {
  if (!duringRun) return false
  const { rows } = await tx.query(
    `select 1 from runs_runs where account_id = $1 and session_id = $2 and turn is null and stop_requested_at is not null
       and reason is distinct from 'source_closed' and coalesce(moving->>'state', 'canceled') = 'canceled'
       and n >= (select n from runs_runs where account_id = $1 and session_id = $2 and id = $3) limit 1`,
    [accountId, session, duringRun])
  return rows.length > 0
}
