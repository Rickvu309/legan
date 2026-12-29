import type { Tx } from '../../platform/index.ts'
import type { Reader } from './index.ts'
import { PERSON_KEYS } from './replay.ts'

const NAMED_IN = {
  teams: { fields: ['team', 'shared', 'visibility'], lists: ['teams'], feed: 'teamActivity' },
  projects: { fields: ['project'], lists: ['projects'], feed: null },
} as const

const MADE_BY_THEIR_OWNER = ['documents', 'savedViews', 'orgViews']

export async function namedElsewhere(tx: Tx, { workspace, person }: Reader, place: keyof typeof NAMED_IN, id: string): Promise<boolean> {
  const { fields, lists, feed } = NAMED_IN[place]
  const names = (data: string) => [...fields.map(field => `${data} ->> '${field}' = $2`), ...lists.map(list => `${data} -> '${list}' ? $2`)].join(' or ')
  const { rows } = await tx.query(
    `select 1 from (
       select r.collection, r.id, r.data from workspace_records r
       where r.account_id = $1 and not r.deleted and (${names('r.data')} or (r.collection = $4 and r.id = $2))
       union all
       select c.collection, c.id, c.data from workspace_records r
       join workspace_changes c on c.account_id = r.account_id and c.collection = r.collection and c.id = r.id
       where r.account_id = $1 and r.deleted and (${names('c.data')} or (r.collection = $4 and r.id = $2 and c.data is not null))
         and not exists (select 1 from workspace_changes later where later.account_id = $1 and later.collection = c.collection and later.id = c.id and later.seq > c.seq and later.data is not null)
     ) as named
     where not (named.collection = any($6::text[]) and coalesce(named.data ->> 'owner' = $3, false) and coalesce((
       select starts_with(made.mutation_id, $5) and made.data ->> 'owner' = $3 from workspace_changes made
       where made.account_id = $1 and made.collection = named.collection and made.id = named.id order by made.seq limit 1
     ), false))
     limit 1`,
    [workspace, id, person, feed, PERSON_KEYS, MADE_BY_THEIR_OWNER],
  )
  return rows.length > 0
}
