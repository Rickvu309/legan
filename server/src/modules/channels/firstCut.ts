import type { AccountId, Queryable } from '../../platform/index.ts'

const HOLDS_IT = "account_id = $1 and key in ($2 || ':0', $2 || ':0:0') and payload ? 'whole'"

export async function firstCut<P>(q: Queryable, accountId: AccountId, key: string): Promise<readonly P[] | null> {
  const { rows } = await q.query<{ whole: P[] }>(`select payload->'whole' as whole from channels_sends where ${HOLDS_IT}`, [accountId, key])
  return rows[0]?.whole ?? null
}

export async function dropRest(q: Queryable, accountId: AccountId, key: string): Promise<void> {
  await q.query(`update channels_sends set payload = payload - 'whole' where ${HOLDS_IT}`, [accountId, key])
}
