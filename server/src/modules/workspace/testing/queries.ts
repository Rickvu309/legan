import { readFile } from 'node:fs/promises'
import type { AccountId, Platform, Queryable } from '../../../platform/index.ts'

import { inventory } from '../policy.ts'

export const inventoryKeys: () => readonly string[] = () => Object.keys(inventory)

export const queriesDocumentsAndIssues = (sql: string): boolean => sql.includes('workspace_records') && sql.includes('documents') && sql.includes('issues')

export const queriesMarks = (sql: string): boolean => sql.includes("data ?| array['outside', 'source']")

export async function seedWorkspaceRecord(db: Queryable, workspace: AccountId, collection: string, id: string, data: Record<string, unknown>): Promise<void> {
  await db.query('insert into workspace_records (account_id, collection, id, data, rev) values ($1, $2, $3, $4, 1)', [
    workspace, collection, id, JSON.stringify(data),
  ])
}

export async function workspaceRecordPeople(db: Queryable, workspace: AccountId, collection: string, id: string): Promise<(AccountId | null)[]> {
  const { rows } = await db.query<{ person: AccountId | null }>(
    'select person from workspace_records where account_id = $1 and collection = $2 and (id = $3 or starts_with(id, $3 || chr(31)))',
    [workspace, collection, id],
  )
  return rows.map(row => row.person)
}

export async function applyWorkRecordProjects(db: Queryable): Promise<void> {
  await db.query(await readFile(new URL('../migrations/009_work_record_projects.sql', import.meta.url), 'utf8'))
}
export type StoredRow = { data: Record<string, unknown> | null; rev: number; deleted: boolean }
export async function storedRows({ db }: Pick<Platform, 'db'>, accountId: AccountId): Promise<Map<string, StoredRow>> {
  const { rows } = await db.query<{ name: string } & StoredRow>("select collection || '/' || id as name, data, rev::int as rev, deleted from workspace_records where account_id = $1 order by 1", [accountId])
  return new Map(rows.map(({ name, ...row }) => [name, row]))
}
