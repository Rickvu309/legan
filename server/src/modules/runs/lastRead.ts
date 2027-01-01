import type { AccountId, Queryable } from '../../platform/index.ts'

export async function lastRead(q: Queryable, accountId: AccountId, session: string): Promise<Date | null> {
  const { rows } = await q.query<{ at: Date | null }>(
    `select max(ended_at) as at from runs_waiting where account_id = $1 and session_id = $2 and person_id = $1 and from_session is null and state = 'read'`,
    [accountId, session],
  )
  return rows[0]?.at ?? null
}
