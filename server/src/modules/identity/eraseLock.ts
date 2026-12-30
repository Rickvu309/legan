import type { AccountId, Tx } from '../../platform/index.ts'

export async function tryEraseLock(tx: Tx, account: AccountId, person?: AccountId) {
  const accounts = person && person !== account ? [account, person] : [account]
  const { rows } = await tx.query<{ free: boolean }>(
    "select bool_and(pg_try_advisory_xact_lock_shared(hashtextextended('identity:erasing:' || id, 0))) as free from unnest($1::text[]) as id",
    [accounts],
  )
  if (!rows[0]?.free) return false
  return !(await tx.query('select 1 from identity_accounts where id = any($1::text[]) and erasing', [accounts])).rowCount
}
