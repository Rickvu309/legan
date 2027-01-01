import { parseId, type AccountId, type Db, type Queryable, type Tx } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { Entry, EntryFile, EntryWorkspace } from './entries.ts'
import { entryFiles } from './entryFiles.ts'

const files = (entry: Entry) => {
  const value = entry.content['files']
  return Array.isArray(value) ? value as (string | EntryFile)[] : []
}

type Opens = (entry: string, file: string) => boolean

const listing = (entries: Entry[]) => entries.filter(entry => files(entry).some(f => typeof f !== 'string' && f?.fileId)).map(entry => entry.id)

const showing = (entries: Entry[], opens: Opens) => entries.map(entry => {
  if (!('files' in entry.content)) return entry
  const shown = files(entry).map(f => typeof f !== 'string' && f?.fileId && !opens(entry.id, f.fileId) ? { name: f.name } : f)
  return { ...entry, content: { ...entry.content, files: shown } }
})

export function conversationFiles(db: Queryable, records: Pick<WorkspaceHandle, 'list'>) {
  async function held(account: AccountId, entries: string[], file?: string) {
    const { rows } = await db.query<{ entry_id: string; id: string; item_id: string | null; kept: boolean }>(
      `with asked as (
         select distinct e.id entry_id, f->>'fileId' id, item_id,
           bool_or(author = 'person' or item_id is null) over (partition by f->>'fileId') direct
         from bot_entries e,
           jsonb_array_elements(case when jsonb_typeof(e.content->'files') = 'array' then e.content->'files' end) f
         where account_id = $1 and e.workspace_id is distinct from 'erased' and e.id = any($2) and f->>'fileId' is not null and ($3::text is null or f->>'fileId' = $3)
       )
       select entry_id, id, item_id, case when direct then true else id in (
         select f->>'fileId' from bot_entries m,
           jsonb_array_elements(case when jsonb_typeof(m.content->'files') = 'array' then m.content->'files' end) f
         where m.account_id = $1 and m.workspace_id is distinct from 'erased' and (m.author = 'person' or m.item_id is null) and m.content ? 'files'
           and f->>'fileId' in (select id from asked where not direct)
       ) end as kept from asked`,
      [account, entries, file ?? null],
    )
    const ids = [...new Set(rows.flatMap(row => row.kept ? [] : row.item_id ?? []))]
    const issues = ids.length ? await records.list(account, 'issues', { tx: db, ids, fields: [] }) : []
    const live = new Set(issues.map(issue => issue.id))
    const kept = new Map<string, Set<string>>()
    for (const row of rows) {
      if (!row.kept && !(row.item_id && live.has(row.item_id))) continue
      const listed = kept.get(row.entry_id) ?? new Set<string>()
      listed.add(row.id)
      kept.set(row.entry_id, listed)
    }
    return kept
  }

  return {
    held,
    allows: async (account: AccountId, entry: string, file: string) => (await held(account, [entry], file)).get(entry)?.has(file) ?? false,
    async visible(account: AccountId, entries: Entry[]) {
      const ids = listing(entries)
      const kept = ids.length ? await held(account, ids) : null
      return showing(entries, (entry, file) => kept?.get(entry)?.has(file) ?? false)
    },
  }
}

type ReaderParts = {
  db: Pick<Db, 'tx'>
  identity: Pick<IdentityHandle, 'membershipIn'>
  records: Pick<WorkspaceHandle, 'list'>
  files: Pick<FilesHandle, 'present'>
  workspacesOf(tx: Tx, person: AccountId, entries: readonly string[]): Promise<ReadonlyMap<string, EntryWorkspace>>
}

type ReaderFiles = {
  allows(reader: Reader, entry: string, file: string): Promise<boolean>
  visible(reader: Reader, entries: Entry[]): Promise<Entry[]>
}

export function readerFiles({ db, identity, records, files: stored, workspacesOf }: ReaderParts): ReaderFiles {
  const opening = (reader: Reader, ids: readonly string[], file?: string) => db.tx<Opens>(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const member = await identity.membershipIn(tx, reader)
    if (!member) return () => false
    const workspaces = await workspacesOf(tx, reader.person, ids)
    const here = ids.filter(id => {
      const workspace = workspaces.get(id)
      return workspace === null || workspace === reader.workspace
    })
    if (member.sole && member.role === 'Owner' && reader.person === reader.workspace) {
      const kept = await conversationFiles(tx, records).held(reader.person, here, file)
      return (entry, id) => here.includes(entry) && (kept.get(entry)?.has(id) ?? false)
    }
    const allowed = await entryFiles(tx, reader, here, async (_tx, _reader, asked) => {
      const issues = asked.issues.length ? await records.list(reader, 'issues', { tx, ids: asked.issues, fields: [] }) : []
      const present = await stored.present(tx, reader.workspace, asked.files.flatMap(id => parseId('file', id) ?? []))
      return { reader, entries: new Set(here), issues: new Set(issues.map(issue => issue.id)), files: present }
    }, file)
    return (entry, id) => allowed.get(entry)?.has(id) ?? false
  })

  return {
    allows: async (reader, entry, file) => (await opening(reader, [entry], file))(entry, file),
    async visible(reader, entries) {
      const ids = listing(entries)
      return showing(entries, ids.length ? await opening(reader, ids) : () => false)
    },
  }
}
