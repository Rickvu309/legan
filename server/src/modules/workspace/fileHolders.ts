import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceRecord } from './index.ts'
import { PLACE_FIELDS } from './recordAccess.ts'
import { fieldsSql, visibleIn } from './visible.ts'

const FACTORY = { blueprints: 'factory', requirements: 'factory', workOrders: 'factory', feedbackThemes: 'factory', factoryRevisions: 'factory', workAttempts: 'factory', workReviews: 'factory' } as const
const KINDS = { issues: 'issue', projects: 'project', documents: 'document', feedback: 'feedback', testResults: 'testResult', ...FACTORY } as const
export type FileHolder = { kind: typeof KINDS[keyof typeof KINDS]; id: string; isOpen: boolean }
type Row = Omit<WorkspaceRecord, 'rev'> & { rev: string; issue: string | null; files: unknown[] }

const at = (path: string) => `jsonb_path_query_array(data, '${path}')`
const listed = at('$.files[*].fileId')
const loose = at('$.files[*] ? (!exists(@.fileId)).id')
const attached = `${at('$.attach[*].fileId')} || ${at('$.replies[*].attach[*].fileId')}`
const pictures = at('$.body[*] ? (@.type == "picture").file')
const given = at('$.pictures[*].fileId')
const anywhere = `(${listed} || ${loose} || ${attached} || ${pictures} || ${given})`
const drafts = "'documents', 'blueprints', 'requirements', 'workOrders', 'feedbackThemes'"
const collections = Object.keys(KINDS).concat('activity').map(name => `'${name}'`).join(', ')

export const HOLDERS_SQL = `select collection, id, rev, deleted, ${fieldsSql(3)} as data,
    case when collection = 'activity' then data ->> 'issue' end as issue,
    case when collection = 'projects' then ${listed} || ${loose} when collection = 'activity' then ${attached} when collection in (${drafts}) then ${pictures} when collection in ('workAttempts', 'workReviews') then ${given} else ${listed} end as files
  from workspace_records
  where account_id = $1 and not deleted and collection in (${collections}) and ${anywhere} ?| $2::text[]`

const keyOf = ({ collection, id }: Pick<WorkspaceRecord, 'collection' | 'id'>) => JSON.stringify([collection, id])

export async function fileHoldersIn(tx: Tx, reader: Reader, people: Pick<IdentityHandle, 'membershipIn'>, files: readonly string[]): Promise<ReadonlyMap<string, FileHolder[]>> {
  const holders = new Map<string, Map<string, FileHolder>>(files.map(file => [file, new Map()]))
  if (!files.length) return new Map()
  const { rows } = await tx.query<Row>(HOLDERS_SQL, [reader.workspace, files, PLACE_FIELDS])
  const records = new Map(rows.filter(({ collection }) => collection !== 'activity').map(({ issue: _issue, files: _files, ...row }) => [keyOf(row), { ...row, rev: Number(row.rev) }]))
  const commented = [...new Set(rows.flatMap(({ issue }) => (issue && !records.has(keyOf({ collection: 'issues', id: issue })) ? [issue] : [])))]
  if (commented.length) {
    const { rows: issues } = await tx.query<Omit<Row, 'issue' | 'files'>>(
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
    for (const file of row.files) if (typeof file === 'string') holders.get(file)?.set(key, { kind, id: holder.id, isOpen: open.has(key) })
  }
  return new Map([...holders].map(([file, held]) => [file, [...held.values()]]))
}
