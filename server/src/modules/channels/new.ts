import type { AccountId, Tx } from '../../platform/index.ts'

const WAITS_MS = 30 * 60_000

export const ASKS_FOR_REQUEST = 'Send your request in the next message and Legan starts a new issue.'

export type Asked = 'asks' | 'waits' | 'new' | null

export function newIn(text: string, botName: string | null = null): string | null {
  const found = /^\/new(?:@(\w+))?(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!found) return null
  const [, name, words = ''] = found
  return name && botName && name.toLowerCase() !== botName.toLowerCase() ? null : words.trim()
}

export async function askedFor(tx: Tx, { accountId, channel, now, since = null }: { accountId: AccountId; channel: string; now: Date; since?: Date | null }, isNew: boolean, isEmpty: boolean): Promise<Asked> {
  const { rows } = await tx.query<{ waits: boolean }>(
    `select reason is not distinct from 'armed' and text_deleted_at is null and ($4::timestamptz is null or received_at >= $4) as waits
     from channels_inbound where account_id = $1 and channel = $2 and kind = 'new' and received_at > $3 order by seq desc limit 1`,
    [accountId, channel, new Date(now.getTime() - WAITS_MS), since],
  )
  const waits = rows[0]?.waits ?? false
  if (isNew && isEmpty) return waits ? 'waits' : 'asks'
  return isNew || waits ? 'new' : null
}
