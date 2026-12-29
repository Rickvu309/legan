import type { Tx } from '../../platform/index.ts'
import type { Reader } from './index.ts'
import { isMarked, isOwnKind } from './own.ts'
import { PERSON_KEYS } from './replay.ts'

const NAMED_IN = {
  teams: { fields: ['team', 'shared', 'visibility'], lists: { teams: ['people', 'invites'] }, feed: 'teamActivity' },
  projects: { fields: ['project'], lists: { projects: ['initiatives', 'deletedDocuments'] }, feed: null },
} as const
const MADE_BY_THEIR_OWNER = ['documents', 'savedViews', 'orgViews']

type Hit = { collection: string; id: string; seq: string | null; isOwn: boolean; named: string[] }

const keyOf = ({ collection, id }: Pick<Hit, 'collection' | 'id'>) => `${collection}\0${id}`

const isAsked = (name: string) => `${name} = any($2::text[])`
const inList = (list: string) => `
      union all select one #>> '{}' from jsonb_array_elements(case jsonb_typeof(${list}) when 'array' then ${list} when 'string' then jsonb_build_array(${list}) else '[]' end) as entries(one) where jsonb_typeof(one) = 'string'
      union all select one from jsonb_object_keys(case jsonb_typeof(${list}) when 'object' then ${list} else '{}' end) as keys(one)`

function hitsSql({ fields, lists }: (typeof NAMED_IN)[keyof typeof NAMED_IN], seq: string): string {
  const plain = [...fields, 'feed']
  const listed = Object.entries<readonly string[]>(lists)
  return `select collection, id, seq, "isOwn", named from (
      select collection, id, seq, coalesce(collection = any($5::text[]) and data ->> 'owner' = $3, false) as "isOwn", array(select distinct name from (
        select unnest(array[${plain.join(', ')}]) as name${listed.map(([list]) => inList(list)).join('')}
      ) as names where ${isAsked('name')}) as named
      from (
        select collection, id, data, ${seq} as seq, case when collection = $4 then id end as feed, ${[...fields.map(field => `data ->> '${field}' as ${field}`), ...listed.map(([list, kinds]) => `case when collection in (${kinds.map(kind => `'${kind}'`).join(', ')}) then data -> '${list}' end as ${list}`)].join(', ')} from rows
        offset 0
      ) as opened where ${[...plain.map(isAsked), ...listed.map(([list]) => `${list} is not null`)].join(' or ')}
      offset 0
    ) as hits where named <> '{}'`
}

async function madeBy(tx: Tx, { workspace, person }: Reader, hits: readonly Hit[]) {
  if (!hits.length) return new Map<string, { last: string | null; isMade: boolean }>()
  const { rows } = await tx.query<{ collection: string; id: string; last: string | null; isMade: boolean }>(
    `with ends as (
       select collection, id, min(seq) as first, max(seq) filter (where data is not null) as last from workspace_changes
       where account_id = $1 and (collection, id) in (select * from unnest($2::text[], $3::text[])) group by collection, id
     )
     select ends.collection, ends.id, ends.last, coalesce(starts_with(made.mutation_id, $5) and made.data ->> 'owner' = $4, false) as "isMade"
     from ends join workspace_changes made on made.seq = ends.first`,
    [workspace, hits.map(hit => hit.collection), hits.map(hit => hit.id), person, PERSON_KEYS],
  )
  return new Map(rows.map(row => [keyOf(row), row]))
}

export async function namedElsewhere(tx: Tx, reader: Reader, place: keyof typeof NAMED_IN, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const named = NAMED_IN[place]
  const asked = [reader.workspace, ids, reader.person, named.feed, MADE_BY_THEIR_OWNER]
  const live = await tx.query<Hit>(
    `with rows as not materialized (select collection, id, data || '{}' as data from workspace_records where account_id = $1 and not deleted offset 0)
     ${hitsSql(named, 'null')}`,
    asked,
  )
  const gone = await tx.query<Hit>(
    `with rows as not materialized (
       select c.collection, c.id, c.seq, c.data || '{}' as data from workspace_records r
       join workspace_changes c on c.account_id = r.account_id and c.collection = r.collection and c.id = r.id
       where r.account_id = $1 and r.deleted and c.data is not null offset 0
     )
     ${hitsSql(named, 'seq')}`,
    asked,
  )
  const shared = [...live.rows, ...gone.rows].filter(hit => !isMarked(hit.id) && !isOwnKind(hit))
  const known = await madeBy(tx, reader, shared.filter(hit => hit.isOwn || hit.seq !== null))
  const stands = (hit: Hit) => (hit.seq === null || known.get(keyOf(hit))?.last === hit.seq) && !(hit.isOwn && known.get(keyOf(hit))?.isMade)
  return new Set(shared.filter(stands).flatMap(hit => hit.named))
}
