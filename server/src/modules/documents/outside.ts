import type { AccountId, Platform, RunId } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { DOCUMENTS_COLLECTION, type WroteOutside } from './store.ts'

export const JUDGE_EVERY_MS = 10_000

export const judgeOf = (runs: Pick<RunsHandle, 'wroteOutside'>): WroteOutside =>
  async (accountId, runId) => runId === null || runs.wroteOutside(accountId, runId as RunId, { afresh: true })

export function createJudging({ db, log, shutdown }: Pick<Platform, 'db' | 'log' | 'shutdown'>, records: Pick<WorkspaceHandle, 'markInPlace'>, wroteOutside: WroteOutside) {
  const keep = (accountId: AccountId, runId: string | null, outside: boolean) => db.tx(async tx => {
    const { rows } = await tx.query<{ document_id: string }>(
      'update documents_versions set outside = $3 where account_id = $1 and outside is null and run_id is not distinct from $2 returning document_id',
      [accountId, runId, outside],
    )
    if (!outside || !rows.length) return
    const { rows: hold } = await tx.query<{ document_id: string }>(
      `select distinct v.document_id from documents_versions v where v.account_id = $1 and v.document_id = any($2) and v.outside
       and (v.reason not in ('conflict', 'agent_not_applied')
         or exists (select 1 from documents_versions r where r.account_id = v.account_id and r.document_id = v.document_id and r.restored_from = v.n))`,
      [accountId, rows.map(row => row.document_id)],
    )
    await records.markInPlace(tx, accountId, DOCUMENTS_COLLECTION, hold.map(row => row.document_id))
  })

  async function judgeAccount(accountId: AccountId): Promise<void> {
    const { rows } = await db.query<{ run_id: string | null }>(
      `select distinct run_id collate "C" as run_id from documents_versions where account_id = $1 and outside is null order by 1 nulls first`,
      [accountId],
    )
    for (const { run_id: runId } of rows) {
      if (shutdown.aborted) return
      await keep(accountId, runId, await wroteOutside(accountId, runId))
    }
    log.info('documents.versions_judged', { accountId, runs: rows.length })
  }

  async function judgeEveryone(): Promise<void> {
    const { rows } = await db.query<{ account_id: AccountId }>('select distinct account_id from documents_versions where outside is null')
    for (const { account_id: accountId } of rows) {
      if (shutdown.aborted) return
      await judgeAccount(accountId).catch((error: unknown) => log.warn('documents.account_not_judged', { accountId, error }))
    }
  }

  let judging: Promise<void> | null = null
  const judgeAll = (): Promise<void> => {
    judging ??= judgeEveryone().finally(() => {
      judging = null
    })
    return judging
  }
  return { judgeAll }
}
