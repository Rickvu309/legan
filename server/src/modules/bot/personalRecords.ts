import type { AccountId, Queryable } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

const isWork = (collection: string) => collection === 'issues' || collection === 'documents' || collection === 'projects'

export function personalRecords(records: WorkspaceHandle): WorkspaceHandle {
  const closed = (accountId: AccountId, ids: readonly string[], options?: { tx?: Queryable }) =>
    records.closedSources({ workspace: accountId, person: accountId }, ids, options)

  return {
    ...records,
    async list(reader, collection, options) {
      const rows = await records.list(reader, collection, options)
      if (typeof reader !== 'string' || !isWork(collection)) return rows
      const hidden = await closed(reader, rows.map(row => row.id), options)
      return rows.filter(row => !hidden(row.id, collection))
    },
    async get(reader, collection, id, options) {
      const row = await records.get(reader, collection, id, options)
      if (row && typeof reader === 'string' && isWork(collection) && (await closed(reader, [id], options))(id, collection)) return null
      return row
    },
    async issue(accountId, id, options) {
      const issue = await records.issue(accountId, id, options)
      return issue && (await closed(accountId, [id], options))(id, 'issues') ? null : issue
    },
    async closedIssues(accountId, ids, options) {
      const issues = await records.closedIssues(accountId, ids, options)
      if (options?.onlyKnown) return issues
      const isClosed = await closed(accountId, ids, options)
      return new Set([...issues, ...ids.filter(id => isClosed(id))])
    },
    async closedDocuments(accountId, ids, options) {
      const hidden = new Map(await records.closedDocuments(accountId, ids, options))
      const isClosed = await closed(accountId, ids, options)
      for (const id of ids) if (isClosed(id) && !hidden.has(id)) hidden.set(id, [])
      return hidden
    },
    async closedRefs(accountId, refs, options) {
      const hidden = await closed(accountId, [...new Set(refs.map(ref => ref.id))], options)
      const visible = refs.filter(ref => !hidden(ref.id))
      const result = await records.closedRefs(accountId, visible, options)
      return [...result, ...refs.filter(ref => hidden(ref.id)).map(ref => ({ ...ref, gone: false, again: false }))]
    },
  }
}
