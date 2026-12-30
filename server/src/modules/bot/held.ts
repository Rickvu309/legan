import type { AccountId, Queryable } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Entry, EntryFile } from './entries.ts'

const files = (entry: Entry) => {
  const value = entry.content['files']
  return Array.isArray(value) ? value as (string | EntryFile)[] : []
}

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
    allows: async (account: AccountId, entry: string, file: string) => (await held(account, [entry], file)).get(entry)?.has(file) ?? false,
    async visible(account: AccountId, entries: Entry[]) {
      const ids = entries.filter(entry => files(entry).some(f => typeof f !== 'string' && f?.fileId)).map(entry => entry.id)
      const kept = ids.length ? await held(account, ids) : null
      return entries.map(entry => {
        const listed = files(entry)
        if (!('files' in entry.content)) return entry
        const shown = listed.map(f => typeof f !== 'string' && f?.fileId && !kept?.get(entry.id)?.has(f.fileId) ? { name: f.name } : f)
        return { ...entry, content: { ...entry.content, files: shown } }
      })
    },
  }
}
