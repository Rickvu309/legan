import { isDeepStrictEqual } from 'node:util'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { Rule } from './documentWrites.ts'
import type { MutationResult, Reader } from './index.ts'
import { filesOf, marksHeld, recordFiles } from './recordFiles.ts'

export type FileLinks = Exclude<ReturnType<typeof recordFiles>, false | null>
export type LinkedFiles = {
  mayLink(tx: Tx, reader: Reader, links: FileLinks): Promise<boolean>
  linked(tx: Tx, workspace: AccountId, files: readonly string[]): Promise<void>
}
type Data = Readonly<Record<string, unknown>>

const FIELDS = ['files', 'attach', 'replies', 'body', 'issue']

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

export function fileLinksIn(tx: Tx, reader: Reader, files: readonly LinkedFiles[]): Rule {
  return async (m, { row, last }) => {
    if (!files.length || m.op === 'delete' || !isData(m.data) || (m.baseRev !== undefined && m.baseRev !== (row?.rev ?? 0))) return { m }
    const before = row?.deleted ? await last() : row?.data ?? null
    const after = m.op === 'patch' ? { ...before, ...m.data } : m.data
    if (before && FIELDS.every(field => isDeepStrictEqual(before[field], after[field]))) return { m }
    const links = recordFiles(m.collection, m.id, before, after)
    if (links === null) return { m }
    if (!links) return { refused: 'forbidden' }
    for (const one of files) if (!await one.mayLink(tx, reader, links)) return { refused: 'forbidden' }
    return { m }
  }
}

export async function noteLinked(tx: Tx, workspace: AccountId, files: readonly LinkedFiles[], results: readonly MutationResult[]): Promise<void> {
  const ids = [...new Set(results.flatMap(result => (result.status === 'applied' && marksHeld(result.record.collection) ? filesOf(result.record.collection, result.record.data).ids : [])))]
  if (ids.length) for (const one of files) await one.linked(tx, workspace, ids)
}
