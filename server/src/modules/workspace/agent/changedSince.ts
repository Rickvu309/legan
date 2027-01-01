import type { AccountId, Tx } from '../../../platform/index.ts'
import { lockAccount } from '../mutate.ts'
import { AGENT_WORDS } from './signing.ts'

const STAMPS = ['changedAt', AGENT_WORDS]

export type ChangedSince = { rev: number; fields: readonly string[] | null }

type Values = Record<string, unknown>
type Past = { id: string; rev: string; earlier: Values; written: Values; current: Values; later: string[] }

export type ComparingWrites = {
  hasWork(tx: Tx, workspace: AccountId, collection: string, id: string): Promise<boolean>
  compareAt(tx: Tx, workspace: AccountId, collection: string, changes: readonly { id: string; before: number | null; after: number | null }[], fields: readonly string[]): Promise<Past[]>
  changedSince(tx: Tx, workspace: AccountId, collection: 'issues' | 'projects', id: string, expected: number): Promise<ChangedSince | null>
}

const selected = (source: string) => `(select coalesce(jsonb_object_agg(field, ${source}.data -> field), '{}') from unnest($6::text[]) field where ${source}.data ? field)`

export const changedAfter = (fields: string) => `array(
  select distinct field from workspace_changes d cross join lateral ${fields} field
  where d.account_id = r.account_id and d.collection = r.collection and d.id = r.id and d.rev > a.rev
    and d.data -> field is distinct from a.data -> field
)`

export const comparingWrites = (): ComparingWrites => ({
  async hasWork(tx, workspace, collection, id) {
    const { rowCount } = await tx.query(
      `select 1 from workspace_records where account_id = $1 and not deleted and (
         data ->> $2::text = $3 and collection not in ('activity', 'documentVersions')
         or collection = 'activity' and (id = $3 or $2 = 'document' and data ->> 'document' = $3)
         or collection = $2 || 's' and data ->> 'parent' = $3
         or collection in ('runs', 'agentSessions') and (data -> 'sources' ? $3 or data @> jsonb_build_object('messages', jsonb_build_array(jsonb_build_object('cites', jsonb_build_array(jsonb_build_object('kind', $4::text, 'id', $3::text))))))
         or collection in ('updates', 'drafts') and data -> 'links' @> jsonb_build_array(jsonb_build_object('type', $4, 'id', $3))
         or collection in ('projects', 'documents') and coalesce(data -> 'descriptionBody', data -> 'body') @> jsonb_build_array(jsonb_build_object('type', $4, 'ref', $3))
         or ($2 = 'issue' and (
           collection = 'documents' and data -> 'copiedFor' ? $3
           or collection = 'storeValues' and split_part(id, chr(31), 1) = 'favorites' and data -> 'value' @> jsonb_build_array(jsonb_build_object('kind', 'issue', 'id', $3))
         ))
         or ($2 = 'document' and (
           collection = 'projects' and data -> 'resources' ? $3
           or collection = 'issues' and data -> 'links' ? $3
           or collection = 'library' and data ->> 'doc' = $3
           or collection = 'agentSessions' and data -> 'documents' ? $3
           or collection = 'storeValues' and id = 'pins' and data -> 'value' ? $3
         ))
         or ($2 = 'project' and (
           collection = 'initiatives' and data -> 'projects' ? $3
           or collection = 'updates' and data ->> 'target' = $3
           or collection = 'drafts' and split_part(id, chr(31), 1) = $3
         ))
       ) limit 1`,
      [workspace, collection.slice(0, -1), id, collection === 'documents' ? 'doc' : collection.slice(0, -1)],
    )
    return rowCount > 0
  },
  async compareAt(tx, workspace, collection, changes, fields) {
    await lockAccount(tx, workspace)
    const { rows } = await tx.query<Past>(
      `select r.id, r.rev, ${selected('b')} earlier, ${selected('a')} written, (${selected('r')} || jsonb_build_object('team', r.data -> 'team')) current, ${changedAfter('unnest($6::text[])')} later
       from unnest($3::text[], $4::bigint[], $5::bigint[]) wanted(id, first_rev, last_rev)
       join workspace_records r on r.account_id = $1 and r.collection = $2 and r.id = wanted.id and not r.deleted
       join workspace_changes b on b.account_id = $1 and b.collection = $2 and b.id = r.id and b.rev = wanted.first_rev and b.data is not null
       join workspace_changes a on a.account_id = $1 and a.collection = $2 and a.id = r.id and a.rev = wanted.last_rev and a.data is not null
       where not exists (select 1 from workspace_changes d where d.account_id = $1 and d.collection = $2 and d.id = r.id and d.rev > a.rev and d.op = 'delete')`,
      [workspace, collection, changes.map(one => one.id), changes.map(one => one.before), changes.map(one => one.after), fields],
    )
    return rows
  },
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
