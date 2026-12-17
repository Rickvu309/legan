import { randomBytes } from 'node:crypto'
import type { Readable } from 'node:stream'
import { HttpError, newId, type AccountId, type InboundId, type Platform } from '../../platform/index.ts'
import { base32Token } from './crypto.ts'
import type { ChannelsHandle } from './index.ts'
import type { EmailPayload } from './receive-email.ts'
import type { TelegramPayload } from './receive-telegram.ts'

export const CLAIM_LEASE_MS: number = 60_000
export const MAX_CLAIM_ATTEMPTS: number = 5

export type InboundMessage = {
  id: InboundId
  accountId: AccountId
  channel: 'email' | 'telegram'
  kind: 'new' | 'reply' | 'text' | 'document'
  continuesItemId: string | null
  mutationId: string
  receivedAt: Date
  email: EmailPayload | null
  telegram: TelegramPayload | null
}

export type InboundClaim = InboundMessage & { claimToken: string; attempt: number }

export type SentMessage =
  | { channel: 'telegram'; workItemId: string; botId: number; chatId: number; telegramMessageId: number }
  | { channel: 'email'; workItemId: string; emailMessageId: string }

type ClaimRow = {
  id: InboundId
  account_id: AccountId
  channel: 'email' | 'telegram'
  kind: InboundMessage['kind']
  continues_item_id: string | null
  received_at: Date
  payload: unknown
  claim_token: string
  attempts: number
}

export type Queue = Pick<ChannelsHandle, 'claimNextInbound' | 'finishInbound' | 'openRawEmail' | 'replyAddress' | 'recordSent'>

export function createQueue(platform: Platform): Queue {
  const { db, clock } = platform
  const domain = platform.config.channels.taskEmailDomain

  return {
    async claimNextInbound(): Promise<InboundClaim | null> {
      const now = clock.now()
      const token = randomBytes(16).toString('hex')
      const { rows } = await db.query<ClaimRow>(
        `update channels_inbound set claim_token = $1, claimed_until = $2, attempts = attempts + 1
         where id = (
           select id from channels_inbound
           where status = 'accepted' and attempts < $4 and (claimed_until is null or claimed_until <= $3)
           order by seq limit 1 for update skip locked)
         returning id, account_id, channel, kind, continues_item_id, received_at, payload, claim_token, attempts`,
        [token, new Date(now.getTime() + CLAIM_LEASE_MS), now, MAX_CLAIM_ATTEMPTS],
      )
      const row = rows[0]
      if (!row) return null
      return {
        id: row.id,
        accountId: row.account_id,
        channel: row.channel,
        kind: row.kind,
        continuesItemId: row.continues_item_id,
        mutationId: `channels:${row.id}`,
        receivedAt: row.received_at,
        email: row.channel === 'email' ? (row.payload as EmailPayload) : null,
        telegram: row.channel === 'telegram' ? (row.payload as TelegramPayload) : null,
        claimToken: row.claim_token,
        attempt: row.attempts,
      }
    },

    async finishInbound(claim: InboundClaim, workItemId: string): Promise<boolean> {
      const { rowCount } = await db.query(
        `update channels_inbound set status = 'processed', work_item_id = $3, processed_at = $4, claim_token = null, claimed_until = null
         where id = $1 and status = 'accepted' and claim_token = $2`,
        [claim.id, claim.claimToken, workItemId, clock.now()],
      )
      if (rowCount) return true
      const done = await db.query('select 1 from channels_inbound where id = $1 and status = $2 and work_item_id = $3', [claim.id, 'processed', workItemId])
      return done.rowCount > 0
    },

    async openRawEmail(accountId: AccountId, inboundId: InboundId): Promise<Readable> {
      const { rows } = await db.query<{ raw_file_key: string }>(
        "select raw_file_key from channels_inbound where id = $1 and account_id = $2 and channel = 'email' and raw_file_key is not null",
        [inboundId, accountId],
      )
      const key = rows[0]?.raw_file_key
      if (!key) throw new HttpError(404, 'not_found', 'Nothing is here.')
      return platform.files.open(key)
    },

    async replyAddress(accountId: AccountId, workItemId: string): Promise<string> {
      const { rows } = await db.query<{ token: string }>(
        `insert into channels_reply_tokens (token, account_id, work_item_id, created_at) values ($1, $2, $3, $4)
         on conflict (account_id, work_item_id) do update set account_id = excluded.account_id
         returning token`,
        [base32Token(), accountId, workItemId, clock.now()],
      )
      return `task+w-${rows[0]?.token}@${domain}`
    },

    async recordSent(accountId: AccountId, sent: SentMessage): Promise<void> {
      await db.query(
        `insert into channels_outbound (id, account_id, work_item_id, channel, bot_id, chat_id, telegram_message_id, email_message_id, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict do nothing`,
        [
          newId('out'),
          accountId,
          sent.workItemId,
          sent.channel,
          sent.channel === 'telegram' ? sent.botId : null,
          sent.channel === 'telegram' ? sent.chatId : null,
          sent.channel === 'telegram' ? sent.telegramMessageId : null,
          sent.channel === 'email' ? sent.emailMessageId : null,
          clock.now(),
        ],
      )
    },
  }
}
