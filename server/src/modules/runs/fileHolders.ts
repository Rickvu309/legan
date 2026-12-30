import type { Tx } from '../../platform/index.ts'
import type { Reader } from '../workspace/index.ts'

const FILES = "(jsonb_path_query_array(inputs, '$[*].fileId') || jsonb_path_query_array(result_files, '$[*].fileId'))"

export const RUNS_SQL = `select id, coalesce(started_by, account_id) = $3 as "isOpen", ${FILES} as files from runs_runs where account_id = $1 and ${FILES} ?| $2::text[]`

type Holder = { kind: 'run'; id: string; isOpen: boolean }

export async function runsHolding(tx: Tx, { workspace, person }: Reader, files: readonly string[]): Promise<ReadonlyMap<string, Holder[]>> {
  const holders = new Map<string, Holder[]>(files.map(file => [file, []]))
  if (!files.length) return holders
  const { rows } = await tx.query<{ id: string; isOpen: boolean; files: unknown[] }>(RUNS_SQL, [workspace, files, person])
  for (const { id, isOpen, files: held } of rows) for (const file of new Set(held)) if (typeof file === 'string') holders.get(file)?.push({ kind: 'run', id, isOpen })
  return holders
}
