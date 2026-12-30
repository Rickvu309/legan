import type { AccountId, Platform, RunId, Tx } from '../../platform/index.ts'

export type Holding = { runId: RunId; workspace: AccountId; person: AccountId; session: string; outside: boolean }

export type Keys = {
  keep(tx: Tx, holding: Holding, tokenHash: string): Promise<void>
  holding(tokenHash: string): Promise<Holding | null>
}

export const createKeys = ({ db, clock }: Pick<Platform, 'db' | 'clock'>): Keys => ({
  async keep(tx, { runId, workspace, person, session, outside }, tokenHash) {
    await tx.query(
      `insert into subagents_runs (run_id, account_id, person_id, session_id, outside, token_hash, created_at) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (run_id) do update set person_id = excluded.person_id, outside = excluded.outside, token_hash = excluded.token_hash`,
      [runId, workspace, person, session, outside, tokenHash, clock.now()],
    )
  },
  async holding(tokenHash) {
    const { rows: [row] } = await db.query<{ run_id: RunId; account_id: AccountId; person_id: AccountId; session_id: string; outside: boolean }>('select run_id, account_id, person_id, session_id, outside from subagents_runs where token_hash = $1', [tokenHash])
    return row ? { runId: row.run_id, workspace: row.account_id, person: row.person_id, session: row.session_id, outside: row.outside } : null
  },
})
