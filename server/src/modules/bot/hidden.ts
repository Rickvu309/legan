import type { AccountId, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

export async function hiddenAmong(records: Pick<WorkspaceHandle, 'closedIssues' | 'closedDocuments'>, accountId: AccountId, ids: readonly string[], tx?: Tx): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set()
  const options = tx ? { tx } : {}
  return new Set([...(await records.closedIssues(accountId, ids, { ...options, onlyKnown: true })), ...(await records.closedDocuments(accountId, ids, options)).keys()])
}
