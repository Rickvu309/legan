import { readFile } from 'node:fs/promises'
import type { AccountId, Queryable } from '../../../platform/index.ts'

import { inventory } from '../policy.ts'

export const inventoryKeys: () => readonly string[] = () => Object.keys(inventory)

export const queriesDocumentsAndIssues = (sql: string): boolean => sql.includes('workspace_records') && sql.includes('documents') && sql.includes('issues')

export const queriesMarks = (sql: string): boolean => sql.includes("data ?| array['outside', 'source']")

export async function seedWorkspaceRecord(db: Queryable, workspace: AccountId, collection: string, id: string, data: Record<string, unknown>): Promise<void> {
  await db.query('insert into workspace_records (account_id, collection, id, data, rev) values ($1, $2, $3, $4, 1)', [
    workspace, collection, id, JSON.stringify(data),
  ])
}

export async function applyWorkRecordProjects(db: Queryable): Promise<void> {
  await db.query(await readFile(new URL('../migrations/009_work_record_projects.sql', import.meta.url), 'utf8'))
}
