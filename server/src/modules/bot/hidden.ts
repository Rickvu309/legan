import type { AccountId, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

export async function hiddenAmong(records: Pick<WorkspaceHandle, 'list' | 'closedIssues'>, accountId: AccountId, ids: readonly string[], tx?: Tx): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set()
  const options = tx ? { tx } : {}
  const documents = (await records.list(accountId, 'documents', { ids: [...new Set(ids)], fields: ['issue'], ...options })).flatMap(({ id, data }) => (typeof data?.['issue'] === 'string' ? [{ id, issue: data['issue'] }] : []))
  const shut = await records.closedIssues(accountId, ids, { ...options, onlyKnown: true })
  const closed = await records.closedIssues(accountId, documents.map(document => document.issue), options)
  return new Set([...shut, ...documents.filter(document => closed.has(document.issue)).map(document => document.id)])
}
