import type { AccountId, Queryable } from '../../platform/index.ts'

export type SourceKind = 'documents' | 'issues' | 'projects'
type Place = { collection: string; id: string }

const PROJECT = 'project\u001e'
const isWork = ({ collection }: Pick<Place, 'collection'>) => collection === 'documents' || collection === 'issues'

export const projectSource = (id: string): string => PROJECT + id

export const sourceId = (source: string): string => (source.startsWith(PROJECT) ? source.slice(PROJECT.length) : source)

export type ById<R> = ReadonlyMap<string, readonly R[]>

export function rowsNamed<R extends Place>(rows: ById<R>, source: string, as: readonly SourceKind[] = []): readonly R[] {
  const id = sourceId(source)
  const kinds: readonly string[] = source === id ? as : ['projects']
  const named = rows.get(id) ?? []
  return kinds.length ? named.filter(row => kinds.includes(row.collection)) : named
}

const workFirst = <R extends Place>(rows: readonly R[]): readonly R[] => {
  const work = rows.filter(isWork)
  return work.length ? work : rows
}

export async function readSourceKinds(q: Queryable, accountId: AccountId, sources: readonly string[]): Promise<Record<string, SourceKind[]>> {
  if (!sources.length) return {}
  const { rows } = await q.query<{ collection: SourceKind; id: string; deleted: boolean }>(
    `select collection, id, deleted from workspace_records where account_id = $1 and collection in ('documents', 'issues', 'projects') and id = any($2::text[])`,
    [accountId, sources.map(sourceId)],
  )
  const byId = Map.groupBy(rows, row => row.id)
  return Object.fromEntries(sources.flatMap(source => {
    const named = rowsNamed(byId, source)
    const live = named.filter(row => !row.deleted)
    const kinds = workFirst(live.length ? live : named).map(row => row.collection)
    return kinds.length ? [[source, kinds]] : []
  }))
}

export async function rowsThen<R extends Place>(q: Queryable, accountId: AccountId, rows: ById<R>, sources: readonly { id: string; at: Date }[]): Promise<(source: { id: string; at: Date }) => readonly R[]> {
  const shared = [...new Set(sources.map(({ id }) => id))].filter(id => (rows.get(id)?.length ?? 0) > 1)
  const made = shared.length ? (await q.query<Place & { at: Date }>(
    `select collection, id, min(created_at) as at from workspace_changes
     where account_id = $1 and collection in ('documents', 'issues', 'projects') and id = any($2::text[]) group by collection, id`,
    [accountId, shared],
  )).rows : []
  return ({ id, at }) => {
    const all = rowsNamed(rows, id)
    const then = all.filter(row => !made.some(one => one.collection === row.collection && one.id === row.id && one.at > at))
    return workFirst(then.length ? then : all)
  }
}
