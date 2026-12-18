import { randomBytes } from 'node:crypto'
import { newId, type AccountId, type InboundId, type Platform } from '../../platform/index.ts'
import type { Claim, OutboundColumns } from './channel.ts'
import { base32Token } from './crypto.ts'
import type { ChannelsHandle } from './index.ts'
import type { Channel } from './registry.ts'

export const CLAIM_LEASE_MS: number = 60_000
export const MAX_CLAIM_ATTEMPTS: number = 5

export type InboundClaim = Claim<unknown>

export type SentMessage = { channel: Channel; workItemId: string } & OutboundColumns

type ClaimRow = {
  id: InboundId
  account_id: AccountId
  channel: string
  kind: InboundClaim['kind']
  continues_item_id: string | null
  received_at: Date
  payload: unknown
  claim_token: string
  attempts: number
}

export type Queue = Pick<ChannelsHandle, 'claimNextInbound' | 'finishInbound' | 'replyAddress'> & { recordSent(accountId: AccountId, sent: { channel: string; workItemId: string } & OutboundColumns): Promise<void> }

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
        payload: row.payload,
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

    async replyAddress(accountId: AccountId, workItemId: string): Promise<string> {
      const { rows } = await db.query<{ token: string }>(
        `insert into channels_reply_tokens (token, account_id, work_item_id, created_at) values ($1, $2, $3, $4)
         on conflict (account_id, work_item_id) do update set account_id = excluded.account_id
         returning token`,
        [base32Token(), accountId, workItemId, clock.now()],
      )
      return `task+w-${rows[0]?.token}@${domain}`
    },

    async recordSent(accountId, sent): Promise<void> {
      await db.query(
        `insert into channels_outbound (id, account_id, work_item_id, channel, bot_id, chat_id, telegram_message_id, email_message_id, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict do nothing`,
        [
          newId('out'),
          accountId,
          sent.workItemId,
          sent.channel,
          sent.botId ?? null,
          sent.chatId ?? null,
          sent.telegramMessageId ?? null,
          sent.emailMessageId ?? null,
          clock.now(),
        ],
      )
    },
  }
}
