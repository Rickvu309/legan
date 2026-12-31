import type { AccountId, Tx } from '../../../platform/index.ts'
import { lockAccount } from '../mutate.ts'
import { AGENT_WORDS } from './signing.ts'

const STAMPS = ['changedAt', AGENT_WORDS]

export type ChangedSince = { rev: number; fields: readonly string[] | null }

export type ComparingWrites = {
  changedSince(tx: Tx, workspace: AccountId, collection: 'issues' | 'projects', id: string, expected: number): Promise<ChangedSince | null>
}

export const comparingWrites = (): ComparingWrites => ({
  async changedSince(tx, workspace, collection, id, expected) {
    await lockAccount(tx, workspace)
    const { rows: [found] } = await tx.query<{ rev: string; fields: string[] | null }>(
      `select r.rev, case when c.seq is not null then array(
         select key from jsonb_each(coalesce(c.data, '{}')) was(key, value) full join jsonb_each(r.data) now(key, value) using (key)
         where nullif(was.value, 'null') is distinct from nullif(now.value, 'null') and key <> all($5::text[]) order by key
       ) end as fields
       from workspace_records r
       left join lateral (
         select seq, data from workspace_changes where account_id = $1 and collection = $2 and id = $3 and rev = $4 order by seq desc limit 1
       ) c on true
       where r.account_id = $1 and r.collection = $2 and r.id = $3 and not r.deleted and r.rev <> $4`,
      [workspace, collection, id, expected, STAMPS],
    )
    return found ? { rev: Number(found.rev), fields: found.fields } : null
  },
})
