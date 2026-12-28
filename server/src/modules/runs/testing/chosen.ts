import type { Db } from '../../../platform/index.ts'

export async function markRun(db: Db, runId: string, marks: { chosen: readonly string[] | null } | { startedBy: string }): Promise<void> {
  if ('chosen' in marks) await db.query('update runs_runs set chosen = $2 where id = $1', [runId, marks.chosen && JSON.stringify(marks.chosen)])
  else await db.query('update runs_runs set started_by = $2 where id = $1', [runId, marks.startedBy])
}
