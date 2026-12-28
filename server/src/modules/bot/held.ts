import type { AccountId, Db, Queryable, Tx } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { Entry, EntryFile } from './entries.ts'

const files = (entry: Entry) => {
  const value = entry.content['files']
  return Array.isArray(value) ? value as (string | EntryFile)[] : []
}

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
    allows: async (account: AccountId, entry: string, file: string) => (await held(account, [entry], file)).has(file),
    async visible(account: AccountId, entries: Entry[]) {
      const ids = entries.filter(entry => files(entry).some(f => typeof f !== 'string' && f?.fileId)).map(entry => entry.id)
      const kept = ids.length ? await held(account, ids) : new Set<string>()
      return entries.map(entry => {
        const listed = files(entry)
        if (!('files' in entry.content)) return entry
        const shown = listed.map(f => typeof f !== 'string' && f?.fileId && !kept.has(f.fileId) ? { name: f.name } : f)
        return { ...entry, content: { ...entry.content, files: shown } }
      })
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

export function readerFiles(_parts: ReaderParts): ReaderFiles {
  throw new Error('The files of a conversation have no reader yet.')
}
