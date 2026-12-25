import type { AccountId, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'

export async function hiddenAmong(records: Pick<WorkspaceHandle, 'closedIssues' | 'closedDocuments'>, accountId: AccountId, ids: readonly string[], tx?: Tx): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set()
  const options = tx ? { tx } : {}
  return new Set([...(await records.closedIssues(accountId, ids, { ...options, onlyKnown: true })), ...(await records.closedDocuments(accountId, ids, options)).keys()])
}

export const MOST_BEHIND = 500

export type Written = { at: Date; ids: readonly string[] }

export async function closedParts<W extends Written>(records: Pick<WorkspaceHandle, 'closedRefs'>, accountId: AccountId, written: readonly W[], tx?: Tx): Promise<(one: W, id: string) => boolean> {
  const refs = written.flatMap(one => [...new Set(one.ids)].map(id => ({ one, id, at: one.at })))
  const closed = Map.groupBy(await records.closedRefs(accountId, refs, tx ? { tx } : {}), ({ one }) => one)
  const ids = new Map([...closed].map(([one, parts]) => [one, new Set(parts.map(({ id }) => id))]))
  return (one, id) => ids.get(one)?.has(id) ?? false
}

export async function isClosedNow(records: Pick<WorkspaceHandle, 'closedRefs'>, accountId: AccountId, written: readonly { at: Date; ids: readonly string[] | null }[], tx?: Tx): Promise<boolean> {
  if (written.some(({ ids }) => ids === null)) return true
  return (await records.closedRefs(accountId, written.flatMap(({ at, ids }) => (ids ?? []).map(id => ({ id, at }))), tx ? { tx } : {})).length > 0
}
