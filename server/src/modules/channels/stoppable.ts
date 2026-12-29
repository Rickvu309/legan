import type { AccountId, Platform, RunId } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'

export function createStoppable({ db, clock }: Pick<Platform, 'db' | 'clock'>, work: Pick<RunsHandle, 'going'>, chats: readonly string[]) {
  return async (accountId: AccountId): Promise<boolean> => {
    const { rowCount } = await db.query(
      `select 1 from channels_inbound where account_id = $1 and channel = any($2) and run_id is null
         and (status = 'accepted' or (status = 'processed' and claimed_until > $3) or (waits_for is not null and not wordless)) limit 1`,
      [accountId, chats, clock.now()],
    )
    if (rowCount) return true
    const { rows } = await db.query<{ run_id: RunId }>(
      `select r.run_id from channels_runs r where r.account_id = $1 and r.work_item_id is not null
         and exists (select 1 from channels_inbound i where i.run_id = r.run_id and i.channel = any($2))`,
      [accountId, chats],
    )
    return rows.length > 0 && (await work.going(accountId, rows.map(row => row.run_id))).length > 0
  }
}
