import { randomBytes } from 'node:crypto'
import { newId, type AccountId, type ChannelsConfig, type InboundId, type Platform, type Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import { isInChat, lookAtQuiet } from './late.ts'
import type { Claim, OutboundColumns } from './channel.ts'
import { base32Token } from './crypto.ts'
import type { ChannelsHandle } from './index.ts'
import { refOf } from './refs.ts'
import type { Channel } from './registry.ts'
import { TELL_TOPIC, type Tell } from './tell.ts'

export const CLAIM_LEASE_MS: number = 60_000
export const MAX_CLAIM_ATTEMPTS: number = 5
export const ALBUM_QUIET_MS: number = 2_000
export const ANSWERED_WITHIN_MS: number = 24 * 60 * 60_000
export const ALBUM_AFTER_RESTART_MS: number = 20_000
const HOUR_MS = 60 * 60_000

type Stuck = { id: InboundId; account_id: AccountId }

type Counted = keyof ChannelsConfig['perHour']

const FULL_ACCOUNTS = 'select account_id from channels_runs where kind = $1 and created_at > $2 group by account_id having count(*) >= $3'

export type InboundClaim = Claim<unknown>

export type SentMessage = { key?: string; channel: Channel; workItemId: string | null } & OutboundColumns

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
  album: string | null
  after: string | null
}

export type Queue = Pick<ChannelsHandle, 'claimNextInbound' | 'finishInbound' | 'replyAddress'> & { tellStuck(): Promise<void>; giveBack(claim: InboundClaim, waitMs: number): Promise<boolean>; recordSent(accountId: AccountId, sent: { key?: string; channel: string; workItemId: string | null } & OutboundColumns): Promise<void> }

async function freeJoined(platform: Pick<Platform, 'clock' | 'outbox'>, conversation: Pick<BotHandle, 'place'>, tx: Tx): Promise<void> {
  const { rows } = await tx.query<{ id: string; accountId: AccountId; item: string | null }>(
    `update channels_inbound i set joined_to = case when work.run_id is not null then i.joined_to end, work_item_id = work.work_item_id,
       status = case when work.run_id is null then i.status else 'processed' end, processed_at = case when work.run_id is not null then $1::timestamptz end,
       continues_item_id = coalesce(i.continues_item_id, made.work_item_id),
       outcome = case when made.work_item_id is null then i.outcome else coalesce(i.outcome, '{}') || jsonb_build_object('after', deleted.id) end
     from channels_inbound deleted left join channels_runs work on work.run_id = deleted.run_id
       left join channels_threads made on work.run_id is null and made.account_id = deleted.account_id and made.work_item_id = deleted.planned_item_id
     where i.status = 'accepted' and i.joined_to = deleted.id and deleted.status = 'processed' and deleted.claimed_until <= $1
     returning i.id, i.account_id as "accountId", i.work_item_id as item`,
    [platform.clock.now()],
  )
  for (const { id, accountId, item } of rows.filter(row => row.item !== null)) {
    await conversation.place(tx, accountId, [id], item)
    await lookAtQuiet(platform, tx, accountId)
  }
}

async function handOver(tx: Tx, deletedId: InboundId, workItemId: string): Promise<boolean> {
  const { rowCount } = await tx.query(
    `update channels_inbound set joined_to = null, continues_item_id = $2, outcome = coalesce(outcome, '{}') || jsonb_build_object('after', $1::text)
     where joined_to = $1 and status = 'accepted' and text_deleted_at is null`,
    [deletedId, workItemId],
  )
  return rowCount > 0
}

async function takeAlbum(tx: Tx, row: ClaimRow): Promise<{ payloads: unknown[]; continuesItemId: string | null }> {
  if (!row.album) return { payloads: [], continuesItemId: null }
  if (row.attempts === 1) {
    await tx.query(
      `update channels_inbound set joined_to = $1
       where account_id = $2 and album = $3 and id <> $1 and joined_to is null and status in ('accepted', 'ignored')`,
      [row.id, row.account_id, row.album],
    )
  }
  const { rows } = await tx.query<{ joined_to: string | null; payload: unknown; item: string | null; isDeleted: boolean }>(
    'select joined_to, payload, text_deleted_at is not null as "isDeleted", coalesce(work_item_id, continues_item_id) as item from channels_inbound where account_id = $1 and album = $2 and id <> $3 order by seq',
    [row.account_id, row.album, row.id],
  )
  return { payloads: rows.filter(r => r.joined_to === row.id && !r.isDeleted).map(r => r.payload), continuesItemId: rows.find(r => r.item)?.item ?? null }
}

async function stillOurs(tx: Tx, claim: InboundClaim, besideItem: string | null = null): Promise<{ is: 'whole' | 'partly deleted' | 'lost'; begun: boolean }> {
  const { rows } = await tx.query<{ id: string; isHeld: boolean; isDeleted: boolean; isJoined: boolean; begun: boolean }>(
    `select id, run_id is not null as begun, (claim_token = $3) is true as "isHeld", text_deleted_at is not null as "isDeleted", (joined_to = $1) is true as "isJoined"
     from channels_inbound where id = $1 or (account_id = $2 and (joined_to = $1 or waits_for = $4)) order by seq for update`,
    [claim.id, claim.accountId, claim.claimToken, besideItem],
  )
  const first = rows.find(row => row.id === claim.id)
  if (!first?.isHeld && !first?.isDeleted) return { is: 'lost', begun: false }
  const { begun, isDeleted } = first
  return { is: !isDeleted && rows.filter(row => row.isJoined && !row.isDeleted).length === claim.album.length ? 'whole' : 'partly deleted', begun }
}

export async function isAllThere({ clock }: Pick<Platform, 'clock'>, tx: Tx, claim: InboundClaim, besideItem: string | null = null): Promise<{ begun: boolean } | null> {
  const { is, begun } = await stillOurs(tx, claim, besideItem)
  if (is === 'lost') throw new Error('The message is gone, or another server reads it now.')
  if (is === 'whole') return { begun }
  await tx.query('update channels_inbound set attempts = greatest(attempts - 1, 1), claim_token = null, claimed_until = $2 where id = $1', [claim.id, clock.now()])
  return null
}

export function createQueue(platform: Platform, conversation: BotHandle): Queue {
  const { db, clock } = platform
  const domain = platform.config.channels.taskEmailDomain
  const startedAt = clock.now()

  const fullFor = (kind: Counted, now: Date) => [kind, new Date(now.getTime() - HOUR_MS), platform.config.channels.perHour[kind]]

  async function tell(tx: Tx, rows: Stuck[], what: Tell['what']): Promise<void> {
    for (const row of rows) await platform.outbox.add(tx, TELL_TOPIC, `${row.id}:${what}`, { accountId: row.account_id, inboundId: row.id, what } satisfies Tell)
  }

  return {
    async claimNextInbound(): Promise<InboundClaim | null> {
      const now = clock.now()
      const token = randomBytes(16).toString('hex')
      return db.tx(async tx => {
        await freeJoined(platform, conversation, tx)
        const { rows } = await tx.query<ClaimRow>(
          `update channels_inbound set claim_token = $4, claimed_until = $5, attempts = attempts + 1
           where id = (
             select i.id from channels_inbound i
             where i.status = 'accepted' and i.joined_to is null and i.attempts < $7 and (i.claimed_until is null or i.claimed_until <= $6)
               and (i.attempts > 0 or i.account_id not in (${FULL_ACCOUNTS}))
               and not (i.kind = 'text' and i.received_at > $8 and exists (
                 select 1 from channels_inbound w
                 where w.account_id = i.account_id and w.channel = i.channel and w.payload->>'chatId' = i.payload->>'chatId' and w.waits_for is not null and w.wordless and w.received_at > $11))
               and (i.album is null or ((i.received_at >= $9 or $6 >= $10) and not exists (
                 select 1 from channels_inbound o
                 where o.account_id = i.account_id and o.album = i.album
                   and (o.received_at > $8 or (o.id <> i.id and o.status = 'accepted' and o.joined_to is null and (o.attempts > 0 or o.seq < i.seq))))))
             order by i.seq limit 1 for update of i skip locked)
           returning id, account_id, channel, kind, continues_item_id, received_at, payload, claim_token, attempts, album, outcome->>'after' as after`,
          [
            ...fullFor('work', now), token, new Date(now.getTime() + CLAIM_LEASE_MS), now, MAX_CLAIM_ATTEMPTS,
            new Date(now.getTime() - ALBUM_QUIET_MS), startedAt, new Date(startedAt.getTime() + ALBUM_AFTER_RESTART_MS),
            new Date(now.getTime() - ANSWERED_WITHIN_MS),
          ],
        )
        const row = rows[0]
        if (!row) return null
        const album = await takeAlbum(tx, row)
        return {
          id: row.id,
          accountId: row.account_id,
          channel: row.channel,
          kind: row.kind,
          continuesItemId: row.continues_item_id ?? album.continuesItemId,
          mutationId: `channels:${row.id}`,
          receivedAt: row.received_at,
          payload: row.payload,
          album: album.payloads,
          claimToken: row.claim_token,
          attempt: row.attempts,
          ...(row.after !== null && { after: row.after }),
        }
      })
    },

    async finishInbound(claim: InboundClaim, workItemId: string | null): Promise<boolean> {
      const finished = await db.tx(async tx => {
        if ((await stillOurs(tx, claim)).is === 'lost') return false
        const { rowCount } = await tx.query(
          `update channels_inbound set status = 'processed', work_item_id = $3, processed_at = $4, claim_token = null, claimed_until = null
           where id = $1 and status = 'accepted' and claim_token = $2`,
          [claim.id, claim.claimToken, workItemId, clock.now()],
        )
        if (!rowCount) {
          const { rows: [deleted] } = await tx.query<{ unbegun: boolean }>("select run_id is null and outcome->>'stopped' is null as unbegun from channels_inbound where id = $1 and text_deleted_at is not null", [claim.id])
          if (!deleted) return false
          if (deleted.unbegun && workItemId && (await handOver(tx, claim.id, workItemId))) return true
        }
        const joined = await tx.query<{ id: string }>(
          `update channels_inbound set status = case when status = 'accepted' then 'processed' else status end, work_item_id = case when status = 'accepted' then $2 else work_item_id end,
             processed_at = case when status = 'accepted' then $3 else processed_at end
           where joined_to = $1 returning id`,
          [claim.id, workItemId, clock.now()],
        )
        if (isInChat(claim.payload)) await lookAtQuiet(platform, tx, claim.accountId)
        if (workItemId) await conversation.place(tx, claim.accountId, [claim.id, ...joined.rows.map(row => row.id)], workItemId)
        return rowCount + joined.rows.length > 0
      })
      if (finished) return true
      const done = await db.query('select 1 from channels_inbound where id = $1 and status = $2 and work_item_id is not distinct from $3', [claim.id, 'processed', workItemId])
      return done.rowCount > 0
    },

    async giveBack(claim: InboundClaim, waitMs: number): Promise<boolean> {
      const now = clock.now()
      const { rowCount } = await db.query(
        `update channels_inbound set attempts = greatest(attempts - 1, 1), claim_token = null, claimed_until = $3
         where id = $1 and status = 'accepted' and claim_token = $2 and received_at > $4`,
        [claim.id, claim.claimToken, new Date(now.getTime() + waitMs), new Date(now.getTime() - HOUR_MS)],
      )
      return rowCount > 0
    },

    async tellStuck(): Promise<void> {
      const now = clock.now()
      await db.tx(async tx => {
        const failed = await tx.query<Stuck & { payload: unknown }>(
          `update channels_inbound set status = 'failed', processed_at = $1, claim_token = null, claimed_until = null
           where status = 'accepted' and joined_to is null and attempts >= $2 and (claimed_until is null or claimed_until <= $1)
           returning id, account_id, payload`,
          [now, MAX_CLAIM_ATTEMPTS],
        )
        if (failed.rowCount) await tx.query("update channels_inbound set status = 'failed', processed_at = $2 where joined_to = any($1) and status = 'accepted'", [failed.rows.map(r => r.id), now])
        await tell(tx, failed.rows, 'failed')
        for (const accountId of new Set(failed.rows.flatMap(row => (isInChat(row.payload) ? [row.account_id] : [])))) await lookAtQuiet(platform, tx, accountId)
        const waiting = await tx.query<Stuck>(
          `update channels_inbound set limit_told_at = $4 where id in (
             select distinct on (i.account_id, i.channel) i.id from channels_inbound i
             where i.status = 'accepted' and i.joined_to is null and i.attempts = 0
               and i.account_id in (${FULL_ACCOUNTS})
               and not exists (select 1 from channels_inbound t where t.account_id = i.account_id and t.channel = i.channel and t.limit_told_at > $2)
             order by i.account_id, i.channel, i.seq)
           returning id, account_id`,
          [...fullFor('work', now), now],
        )
        await tell(tx, waiting.rows, 'limit')
      })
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
      await db.tx(async tx => {
        await tx.query(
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
        if (sent.key) await conversation.sent(tx, accountId, sent.key, refOf(sent))
      })
    },
  }
}
