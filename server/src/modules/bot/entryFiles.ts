import type { Tx } from '../../platform/index.ts'
import type { Reader } from '../workspace/index.ts'

type Asked = { entries: readonly string[], issues: readonly string[], files: readonly string[] }
type Verified = { reader: Reader, entries: ReadonlySet<string>, issues: ReadonlySet<string>, files: ReadonlySet<string> }
type Resolve = (tx: Tx, reader: Reader, asked: Asked) => Promise<Verified | null>
type Listed = { entry: string, file: string, issue: string | null }

export async function entryFiles(tx: Tx, reader: Reader, entries: readonly string[], resolve: Resolve, file?: string) {
  const allowed = new Map<string, Set<string>>()
  if (!entries.length || (file !== undefined && !file)) return allowed
  const { rows } = await tx.query<Listed>(
    `select distinct e.id as entry, f->>'fileId' as file,
       case when e.author = 'legan' then e.item_id end as issue
     from bot_entries e,
       jsonb_array_elements(case when jsonb_typeof(e.content->'files') = 'array' then e.content->'files' end) f
     where e.account_id = $1 and e.workspace_id is distinct from 'erased' and e.id = any($2) and e.author in ('person', 'legan')
       and jsonb_typeof(f->'fileId') = 'string' and f->>'fileId' <> ''
       and ($3::text is null or f->>'fileId' = $3)`,
    [reader.person, entries, file ?? null],
  )
  if (!rows.length) return allowed
  const checked = await resolve(tx, reader, {
    entries: [...new Set(rows.map(row => row.entry))],
    issues: [...new Set(rows.flatMap(row => row.issue ?? []))],
    files: [...new Set(rows.map(row => row.file))],
  })
  if (!checked || checked.reader.person !== reader.person || checked.reader.workspace !== reader.workspace) return allowed
  for (const row of rows) {
    if (!checked.entries.has(row.entry) || !checked.files.has(row.file)) continue
    if (row.issue !== null && (!row.issue || !checked.issues.has(row.issue))) continue
    const ids = allowed.get(row.entry) ?? new Set<string>()
    ids.add(row.file)
    allowed.set(row.entry, ids)
  }
  return allowed
}
