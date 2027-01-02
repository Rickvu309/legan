import type { RunId, Tx } from '../../platform/index.ts'
import type { Reader } from '../workspace/index.ts'

const FILES = "(jsonb_path_query_array(inputs, '$[*].fileId') || jsonb_path_query_array(result_files, '$[*].fileId'))"

export const RUNS_SQL = `select id, coalesce(started_by, account_id) = $3 as "isOpen", (factory is not null or work is not null) as factory, ${FILES} as files from runs_runs where account_id = $1 and ${FILES} ?| $2::text[]`

const MADE_SQL = `select r.id, (r.factory is not null or r.work is not null) as factory, a.file_id as file,
    coalesce(r.started_by, r.account_id) = $3 as starter,
    case when r.work->>'action' = 'build' and a.file_id in (r.evidence->>'patch', r.evidence#>>'{since,patch}', r.evidence#>>'{resolution,versions}')
      then (r.work->>'order') || ':' || (r.work->>'attempt') end as attempt
  from runs_artifacts a join runs_runs r on r.id = a.run_id
  where r.account_id = $1 and a.file_id = any($2::text[]) and (coalesce(r.started_by, r.account_id) = $3 or r.work->>'action' = 'build')`

type Holder = { kind: 'run'; id: string; isOpen: boolean }

export async function runsHolding(tx: Tx, { workspace, person }: Reader, files: readonly string[], mayReadFactory?: (id: RunId) => Promise<boolean>, mayReview?: (id: RunId, attempt: string) => Promise<boolean>): Promise<ReadonlyMap<string, Holder[]>> {
  const holders = new Map<string, Holder[]>(files.map(file => [file, []]))
  if (!files.length) return holders
  const mayRead = async (id: RunId, factory: boolean): Promise<boolean> => !factory || !mayReadFactory || mayReadFactory(id)
  const { rows } = await tx.query<{ id: RunId; isOpen: boolean; factory: boolean; files: unknown[] }>(RUNS_SQL, [workspace, files, person])
  for (const { id, isOpen, factory, files: held } of rows) {
    const open = isOpen && await mayRead(id, factory)
    for (const file of new Set(held)) if (typeof file === 'string') holders.get(file)?.push({ kind: 'run', id, isOpen: open })
  }
  const { rows: made } = await tx.query<{ id: RunId; factory: boolean; file: string; starter: boolean; attempt: string | null }>(MADE_SQL, [workspace, files, person])
  const byRun = Map.groupBy(made, ({ id }) => id)
  for (const [id, its] of byRun) {
    const { starter, factory } = its[0]!
    const open = starter && await mayRead(id, factory)
    const review = its.find(item => item.attempt)?.attempt
    const visible = !open && review && await mayReview?.(id, review)
    for (const { file, attempt } of its) {
      if (!starter && !attempt) continue
      const held = holders.get(file)
      const existing = held?.find(holder => holder.id === id)
      const isOpen = open || !!(attempt && visible)
      if (existing) existing.isOpen ||= isOpen
      else held?.push({ kind: 'run', id, isOpen })
    }
  }
  return holders
}
