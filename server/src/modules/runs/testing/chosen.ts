import type { Db } from '../../../platform/index.ts'

export async function advanceRunRevision(db: Db, runId: string): Promise<void> {
  await db.query('update runs_runs set rev = rev + 1 where id = $1', [runId])
}

export async function markRun(db: Db, runId: string, marks: { chosen: readonly string[] | null } | { startedBy: string | null }): Promise<void> {
  if ('chosen' in marks) await db.query('update runs_runs set chosen = $2 where id = $1', [runId, marks.chosen && JSON.stringify(marks.chosen)])
  else await db.query('update runs_runs set started_by = $2 where id = $1', [runId, marks.startedBy])
}

export async function runsByStarter(db: Db, starter: string): Promise<Array<{ id: string; session: string }>> {
  const { rows } = await db.query<{ id: string; session: string }>('select id, session_id as session from runs_runs where started_by = $1 order by n', [starter])
  return rows
}
