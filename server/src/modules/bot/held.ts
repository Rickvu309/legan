import { parseId, type AccountId, type Db, type Queryable, type Tx } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { Entry, EntryFile } from './entries.ts'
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
    const { rows } = await db.query<{ id: string; item_id: string | null; kept: boolean }>(
      `with asked as (
         select distinct f->>'fileId' id, item_id from bot_entries e,
           jsonb_array_elements(case when jsonb_typeof(e.content->'files') = 'array' then e.content->'files' end) f
         where account_id = $1 and e.id = any($2) and f->>'fileId' is not null and ($3::text is null or f->>'fileId' = $3)
       )
       select id, item_id, id in (
         select f->>'fileId' from bot_entries m,
           jsonb_array_elements(case when jsonb_typeof(m.content->'files') = 'array' then m.content->'files' end) f
         where m.account_id = $1 and (m.author = 'person' or m.item_id is null) and m.content ? 'files'
       ) as kept from asked`,
      [account, entries, file ?? null],
    )
    const kept = new Set(rows.filter(row => row.kept).map(row => row.id))
    const left = rows.filter(row => !row.kept)
    const ids = [...new Set(left.flatMap(row => row.item_id ?? []))]
    if (!ids.length) return kept
    const issues = await records.list(account, 'issues', { tx: db, ids, fields: [] })
    const live = new Set(issues.map(issue => issue.id))
    for (const row of left) if (row.item_id && live.has(row.item_id)) kept.add(row.id)
    return kept
  }

  return {
    held,
    allows: async (account: AccountId, entry: string, file: string) => (await held(account, [entry], file)).has(file),
    async visible(account: AccountId, entries: Entry[]) {
      const ids = listing(entries)
      const kept = ids.length ? await held(account, ids) : new Set<string>()
      return showing(entries, (_entry, file) => kept.has(file))
    },
  }
}

type ReaderParts = {
  db: Pick<Db, 'tx'>
  identity: Pick<IdentityHandle, 'membershipIn'>
  records: Pick<WorkspaceHandle, 'list'>
  files: Pick<FilesHandle, 'present'>
  workspaceOf(tx: Tx, entries: readonly string[]): Promise<ReadonlyMap<string, AccountId | null>>
}

type ReaderFiles = {
  allows(reader: Reader, entry: string, file: string): Promise<boolean>
  visible(reader: Reader, entries: Entry[]): Promise<Entry[]>
}

export function readerFiles({ db, identity, records, files: stored, workspaceOf }: ReaderParts): ReaderFiles {
  const opening = (reader: Reader, ids: readonly string[], file?: string) => db.tx<Opens>(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const member = await identity.membershipIn(tx, reader)
    if (!member) return () => false
    const workspaces = await workspaceOf(tx, ids)
    const here = ids.filter(id => {
      const workspace = workspaces.get(id)
      return workspace === null || workspace === reader.workspace
    })
    if (member.sole && member.role === 'Owner' && reader.person === reader.workspace) {
      const kept = await conversationFiles(tx, records).held(reader.person, here, file)
      return (entry, id) => here.includes(entry) && kept.has(id)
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
