import type { AccountId, InboundId, Platform, Tx } from '../../platform/index.ts'
import { lockRawFile } from './store.ts'

export async function clearInbound(tx: Tx, files: Platform['files'], row: { id: InboundId | string; raw_file_key: string | null }, now: Date): Promise<{ file: boolean }> {
  let file = false
  if (row.raw_file_key) {
    await lockRawFile(tx, row.raw_file_key)
    const shared = await tx.query('select 1 from channels_inbound where raw_file_key = $1 and id <> $2 limit 1', [row.raw_file_key, row.id])
    if (!shared.rowCount) {
      await files.remove(row.raw_file_key)
      file = true
    }
  }
  await tx.query(
    `update channels_inbound set payload = '{}', raw_file_key = null, sender = null, fingerprint = null, outcome = outcome - 'notes', text_deleted_at = $2 where id = $1`,
    [row.id, now],
  )
  return { file }
}

export const createForget = ({ clock, files }: Pick<Platform, 'clock' | 'files'>) => async (tx: Tx, accountId: AccountId, keys: readonly string[] | 'all'): Promise<void> => {
  const now = clock.now()
  const which = keys === 'all' ? null : keys
  const { rows } = await tx.query<{ id: InboundId; raw_file_key: string | null }>(
    `update channels_inbound set waits_for = null, step = null, claim_token = null, claimed_until = null,
       status = case when status = 'accepted' then 'processed' else status end, processed_at = case when status = 'accepted' then $3 else processed_at end
     where account_id = $1 and status <> 'held' and text_deleted_at is null
       and ($2::text[] is null or id = any($2) or album in (select album from channels_inbound where account_id = $1 and id = any($2) and album is not null))
     returning id, raw_file_key`,
    [accountId, which, now],
  )
  for (const row of rows) await clearInbound(tx, files, row, now)
  await tx.query(
    `update channels_sends set payload = '{}', text_deleted_at = $3 where account_id = $1 and text_deleted_at is null and ($2::text[] is null or key = any($2) or regexp_replace(key, '(:[0-9]+)+$', '') = any($2))`,
    [accountId, which, now],
  )
}
