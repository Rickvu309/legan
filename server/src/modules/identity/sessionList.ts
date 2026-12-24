import type { AccountId, Queryable } from '../../platform/index.ts'
import { sha256 } from './secrets.ts'
import { endLinkedSessions, lockSessions } from './session.ts'
import { MADE, madeOf, type MadeRow, type SignInMade } from './signInRule.ts'

export type SignInEntry = { id: string; current: boolean; browser: string | null; signedInAt: Date; lastUsedAt: Date }

const entryId = (tokenHash: Buffer): string => `sess_${sha256(`legan session entry:${tokenHash.toString('hex')}`).toString('hex').slice(0, 32)}`

export async function signInEntries(db: Queryable, accountId: AccountId, currentHash: Buffer, now: Date, stands: (made: SignInMade) => boolean): Promise<SignInEntry[]> {
  const rows = await db.query<MadeRow & { token_hash: Buffer; link_id: string | null; extended_at: Date; browser: string | null }>(
    `select s.token_hash, s.link_id, s.extended_at, s.browser, ${MADE} from identity_sessions s where s.account_id = $1 and s.expires_at > $2 order by s.created_at, s.token_hash`,
    [accountId, now],
  )
  const entries = new Map<string, SignInEntry>()
  for (const row of rows.rows) {
    if (!stands(madeOf(row))) continue
    const family = row.link_id ?? row.token_hash.toString('hex')
    const entry = entries.get(family) ?? { id: entryId(row.token_hash), current: false, browser: row.browser, signedInAt: row.signed_in_at, lastUsedAt: row.extended_at }
    entries.set(family, { ...entry, current: entry.current || row.token_hash.equals(currentHash) })
  }
  return [...entries.values()].toSorted((a, b) => Number(b.current) - Number(a.current) || b.lastUsedAt.getTime() - a.lastUsedAt.getTime())
}

export async function endEntry(tx: Queryable, accountId: AccountId, currentHash: Buffer, id: string): Promise<Buffer[] | 'missing' | 'current'> {
  await lockSessions(tx, accountId)
  const rows = (await tx.query<{ token_hash: Buffer; link_id: string | null }>(`select token_hash, link_id from identity_sessions where account_id = $1`, [accountId])).rows
  const named = rows.find(row => entryId(row.token_hash) === id)
  if (!named) return 'missing'
  const current = rows.find(row => row.token_hash.equals(currentHash))
  if (named === current || (named.link_id !== null && named.link_id === current?.link_id)) return 'current'
  return endLinkedSessions(tx, named.token_hash, accountId)
}

export async function endOtherSessions(tx: Queryable, accountId: AccountId, currentHash: Buffer): Promise<Buffer[]> {
  await lockSessions(tx, accountId)
  const ended = await tx.query<{ token_hash: Buffer }>(
    `delete from identity_sessions where account_id = $1 and token_hash <> $2
       and (link_id is null or link_id is distinct from (select link_id from identity_sessions where token_hash = $2)) returning token_hash`,
    [accountId, currentHash],
  )
  return ended.rows.map(row => row.token_hash)
}
