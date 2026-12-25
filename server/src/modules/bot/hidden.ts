import type { AccountId, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

export async function hiddenAmong(records: Pick<WorkspaceHandle, 'list' | 'leganMayRead'>, accountId: AccountId, ids: readonly string[], tx?: Tx): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set()
  const list = (collection: string, wanted: readonly string[], fields: string[]) => records.list(accountId, collection, { ids: [...new Set(wanted)], fields, ...(tx && { tx }) })
  const documents = (await list('documents', ids, ['issue'])).flatMap(({ id, data }) => (typeof data?.['issue'] === 'string' ? [{ id, issue: data['issue'] }] : []))
  const issues = await list('issues', [...ids, ...documents.map(document => document.issue)], ['importedPrivate', 'project'])
  const shut = new Set(issues.filter(({ data }) => data && !records.leganMayRead(data)).map(({ id }) => id))
  return new Set([...ids.filter(id => shut.has(id)), ...documents.filter(document => shut.has(document.issue)).map(document => document.id)])
}
