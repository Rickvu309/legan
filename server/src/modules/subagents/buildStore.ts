import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { StoppedBy } from './store.ts'

export type BuildRow = { press: string; order: string; mainRun: RunId; startedBy: AccountId; at: Date; stoppedBy: StoppedBy | null; stoppedAt: Date | null }
export type NewBuild = Omit<BuildRow, 'stoppedBy' | 'stoppedAt'> & { mainSession: string; requestRun: RunId }

export const buildStore = {
  async add(tx: Tx, accountId: AccountId, { press, order, mainSession, mainRun, requestRun, startedBy, at }: NewBuild): Promise<void> {
    await tx.query('insert into subagents_builds (account_id, press, work_order, main_session, main_run, request_run, started_by, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)', [accountId, press, order, mainSession, mainRun, requestRun, startedBy, at])
  },
  async of(q: Queryable, accountId: AccountId, mainSession: string): Promise<BuildRow[]> {
    const { rows } = await q.query<BuildRow>(
      `select press, work_order as "order", main_run as "mainRun", started_by as "startedBy", created_at as at, stopped_by as "stoppedBy", stopped_at as "stoppedAt"
       from subagents_builds where account_id = $1 and main_session = $2 order by n`, [accountId, mainSession])
    return rows
  },
  async at(q: Queryable, accountId: AccountId, press: string): Promise<Pick<NewBuild, 'mainSession' | 'mainRun' | 'requestRun'> | null> {
    const { rows } = await q.query<Pick<NewBuild, 'mainSession' | 'mainRun' | 'requestRun'>>('select main_session as "mainSession", main_run as "mainRun", request_run as "requestRun" from subagents_builds where account_id = $1 and press = $2', [accountId, press])
    return rows[0] ?? null
  },
  async ofRequest(q: Queryable, accountId: AccountId, requestRun: RunId): Promise<number> {
    const { rows } = await q.query<{ n: number }>('select count(*)::int as n from subagents_builds where account_id = $1 and request_run = $2', [accountId, requestRun])
    return rows[0]?.n ?? 0
  },
  async stopped(tx: Tx, accountId: AccountId, presses: readonly string[], by: StoppedBy, at: Date): Promise<void> {
    if (presses.length) await tx.query('update subagents_builds set stopped_by = $3, stopped_at = $4 where account_id = $1 and press = any($2) and stopped_by is null', [accountId, presses, by, at])
  },
  async forget(tx: Tx, accountId: AccountId, mainSession: string): Promise<void> {
    await tx.query('delete from subagents_builds where account_id = $1 and main_session = $2', [accountId, mainSession])
  },
}
