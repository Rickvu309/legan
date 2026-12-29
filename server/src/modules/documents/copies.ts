import { createHash } from 'node:crypto'
import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'

function keyOf(records: WorkspaceHandle, reader: Reader, sessionId: string, documentId: string): string {
  const digest = createHash('sha256').update(JSON.stringify([sessionId, documentId])).digest('base64url')
  const requestId = records.replayKey(reader, `c${digest}`)
  return `copy:${requestId}`
}

export async function keepCopy(tx: Tx, records: WorkspaceHandle, reader: Reader, sessionId: string, documentId: string, copy: string, at: Date): Promise<void> {
  await tx.query(
    `insert into documents_requests (account_id, key, response, created_at) values ($1, $2, $3, $4)
     on conflict (account_id, key) do update set response = excluded.response, created_at = excluded.created_at`,
    [reader.workspace, keyOf(records, reader, sessionId, documentId), JSON.stringify({ document: copy }), at],
  )
}

export async function copiesIn(q: Queryable, records: WorkspaceHandle, accountId: AccountId, person: AccountId | 'anybody' | null, sessionId: string, ids: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
  if (!person || person === 'anybody') return new Map()
  const found = new Map<string, string>()
  for (let next = [...new Set(ids)]; next.length;) {
    const keys = new Map(next.map(id => [keyOf(records, { workspace: accountId, person }, sessionId, id), id]))
    const { rows } = await q.query<{ key: string; response: { document: string } }>('select key, response from documents_requests where account_id = $1 and key = any($2::text[])', [accountId, [...keys.keys()]])
    for (const { key, response } of rows) found.set(keys.get(key)!, response.document)
    next = [...new Set(rows.map(({ response }) => response.document))].filter(id => !found.has(id))
  }
  return new Map(ids.map(id => {
    const line: string[] = []
    for (let copy = found.get(id); copy !== undefined && !line.includes(copy); copy = found.get(copy)) line.push(copy)
    return [id, line.toReversed()]
  }))
}
