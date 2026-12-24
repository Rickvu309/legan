import type { AccountId, Platform } from '../../../platform/index.ts'
import type { EmailSender } from '../accounts.ts'
import { HELD_DAYS } from '../limits.ts'

export type HeldMail = { id: string; from: { address: string; name: string | null } | null; subject: string | null; at: string; reason: 'unknown_sender' | 'dmarc' | 'too_large' | 'malformed' }

type HeldRow = { id: string; address: string | null; name: string | null; subject: string | null; received_at: Date; reason: HeldMail['reason'] }

const HELD_LIMIT = 50

export type Held = {
  list(accountId: AccountId): Promise<HeldMail[]>
  allow(accountId: AccountId, id: string): Promise<EmailSender | null>
}

export function createHeld(platform: Platform, addSender: (accountId: AccountId, address: string) => Promise<EmailSender>): Held {
  const { db, clock } = platform
  return {
    async list(accountId) {
      const { rows } = await db.query<HeldRow>(
        `select id, payload->'parsed'->'from'->>'address' as address, payload->'parsed'->'from'->>'name' as name, payload->'parsed'->>'subject' as subject, received_at, reason
         from channels_inbound
         where account_id = $1 and channel = 'email' and status = 'held' and received_at > $2
         order by received_at desc limit $3`,
        [accountId, new Date(clock.now().getTime() - HELD_DAYS * 24 * 60 * 60_000), HELD_LIMIT],
      )
      return rows.map(row => ({
        id: row.id,
        from: row.address ? { address: row.address, name: row.name || null } : null,
        subject: row.subject ? row.subject.slice(0, 300) : null,
        at: row.received_at.toISOString(),
        reason: row.reason,
      }))
    },

    async allow(accountId, id) {
      const { rows } = await db.query<{ address: string | null }>(
        `select payload->'parsed'->'from'->>'address' as address from channels_inbound
         where id = $1 and account_id = $2 and channel = 'email' and status = 'held' and reason = 'unknown_sender'`,
        [id, accountId],
      )
      const address = rows[0]?.address
      return address ? addSender(accountId, address) : null
    },
  }
}
