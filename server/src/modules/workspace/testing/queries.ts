import type { AccountId, Platform } from '../../../platform/index.ts'

export type StoredRow = { data: Record<string, unknown> | null; rev: number; deleted: boolean }

export const queriesDocumentsAndIssues = (sql: string): boolean => sql.includes('workspace_records') && sql.includes('documents') && sql.includes('issues')

export async function storedRows({ db }: Pick<Platform, 'db'>, accountId: AccountId): Promise<Map<string, StoredRow>> {
  const { rows } = await db.query<{ name: string } & StoredRow>("select collection || '/' || id as name, data, rev::int as rev, deleted from workspace_records where account_id = $1 order by 1", [accountId])
  return new Map(rows.map(({ name, ...row }) => [name, row]))
}
