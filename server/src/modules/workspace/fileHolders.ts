import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceRecord } from './index.ts'
import { PLACE_FIELDS } from './recordAccess.ts'
import { fieldsSql, visibleIn } from './visible.ts'

const KINDS = { issues: 'issue', projects: 'project', documents: 'document', feedback: 'feedback', testResults: 'testResult' } as const
export type FileHolder = { kind: typeof KINDS[keyof typeof KINDS]; id: string; isOpen: boolean }
type Row = Omit<WorkspaceRecord, 'rev'> & { rev: string; issue: string | null; files: unknown[]; shown: unknown[] | null }

const at = (path: string) => `jsonb_path_query_array(data, '${path}')`
const listed = at('$.files[*].fileId')
const loose = at('$.files[*] ? (!exists(@.fileId)).id')
const replied = at('$.replies[*].attach[*].fileId')
const attached = `${at('$.attach[*].fileId')} || ${replied}`
const has = (field: string) => `coalesce(jsonb_typeof(data -> '${field}'), 'null') <> 'null'`
const pictures = at('$.body[*] ? (@.type == "picture").file')
const anywhere = `(${listed} || ${loose} || ${attached} || ${pictures})`

export const HOLDERS_SQL = `select collection, id, rev, deleted, ${fieldsSql(3)} as data,
    case when collection = 'activity' then data ->> 'issue' end as issue,
    case collection when 'projects' then ${listed} || ${loose} when 'activity' then ${attached} when 'documents' then ${pictures} else ${listed} end as files,
    case when collection = 'issues' and ${has('source')} then '[]' when collection = 'activity' and (${has('source')} or ${has('delivery')}) then ${replied} end as shown
  from workspace_records
  where account_id = $1 and not deleted and collection in ('issues', 'projects', 'activity', 'documents', 'feedback', 'testResults') and ${anywhere} ?| $2::text[]`

const keyOf = ({ collection, id }: Pick<WorkspaceRecord, 'collection' | 'id'>) => JSON.stringify([collection, id])

export async function fileHoldersIn(tx: Tx, reader: Reader, people: Pick<IdentityHandle, 'membershipIn'>, files: readonly string[]): Promise<ReadonlyMap<string, FileHolder[]>> {
  const holders = new Map<string, Map<string, FileHolder>>(files.map(file => [file, new Map()]))
  if (!files.length) return new Map()
  const { rows } = await tx.query<Row>(HOLDERS_SQL, [reader.workspace, files, PLACE_FIELDS])
  const records = new Map(rows.filter(({ collection }) => collection !== 'activity').map(({ issue: _issue, files: _files, shown: _shown, ...row }) => [keyOf(row), { ...row, rev: Number(row.rev) }]))
  const commented = [...new Set(rows.flatMap(({ issue }) => (issue && !records.has(keyOf({ collection: 'issues', id: issue })) ? [issue] : [])))]
  if (commented.length) {
    const { rows: issues } = await tx.query<Omit<Row, 'issue' | 'files' | 'shown'>>(
      `select collection, id, rev, deleted, ${fieldsSql(3)} as data from workspace_records where account_id = $1 and collection = 'issues' and id = any($2::text[]) and not deleted`,
      [reader.workspace, commented, PLACE_FIELDS],
    )
    for (const row of issues) records.set(keyOf(row), { ...row, rev: Number(row.rev) })
  }
  const open = new Set((await visibleIn(tx, reader, people.membershipIn, [...records.values()])).map(keyOf))
  for (const row of rows) {
    const holder = row.collection === 'activity' ? { collection: 'issues', id: row.issue ?? '' } : row
    const key = keyOf(holder)
    if (!records.has(key)) continue
    const kind = KINDS[holder.collection as keyof typeof KINDS]
    for (const file of row.files) {
      if (typeof file !== 'string') continue
      const held = holders.get(file)
      const isShown = reader.person === reader.workspace || !row.shown || row.shown.includes(file)
      held?.set(key, { kind, id: holder.id, isOpen: held.get(key)?.isOpen || (isShown && open.has(key)) })
    }
  }
  return new Map([...holders].map(([file, held]) => [file, [...held.values()]]))
}
