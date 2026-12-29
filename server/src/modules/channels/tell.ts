import type { AccountId, InboundId, Platform } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { Channels } from './channel.ts'
import { EMAIL_SETTINGS_PAGE } from './email/stranger.ts'
import { tellKey } from './keys.ts'
import { createSender } from './send.ts'
import { recordOnce } from './store.ts'

export const TELL_TOPIC = 'channels.tell'
export const NOT_TAKEN_TOPIC = 'channels.not_taken'
export const ISSUE_DELETED_TOPIC = 'channels.issue_deleted'

export type Tell = { accountId: AccountId; inboundId: InboundId; what: 'failed' | 'limit' | 'answers_notice' }

export type AboutMessage = { accountId: AccountId; inboundId: InboundId }

export function tellPeople(platform: Platform, channels: Channels, conversation: BotHandle): void {
  const { db, clock, log } = platform
  const { perHour: { work }, taskEmailDomain } = platform.config.channels

  const sender = createSender(platform, conversation, channels)

  platform.outbox.on<AboutMessage>(NOT_TAKEN_TOPIC, async ({ payload: { accountId, inboundId } }) => {
    const { rows } = await db.query<{ from: string | null }>("select payload#>>'{parsed,from,address}' as \"from\" from channels_inbound where id = $1 and account_id = $2 and text_deleted_at is null", [inboundId, accountId])
    const from = rows[0]?.from
    if (!from) return
    const ways = await Promise.all(channels.all().map(async ([channel, { adapter }]) => ({ channel, adapter, address: await adapter.noticeAddress(accountId) })))
    const known = ways.map(way => (way.address === null ? null : way.adapter.columns(way.address).emailTo)).find(Boolean)
    const way = ways.toSorted((a, b) => Number(b.adapter.chats) - Number(a.adapter.chats)).find(one => one.address !== null)
    if (!way) return
    const again = known ? `Send it again from ${known}, or allow the address in Legan under Bot settings, Email.` : 'Allow the address in Legan under Bot settings, Email, then send it again.'
    const text = `A reply from ${from} wasn’t taken, because Legan doesn’t know this address. Nothing has started. ${again}${way.adapter.chats ? '' : `\n\nOpen Email: ${platform.config.taskOrigin}${EMAIL_SETTINGS_PAGE}`}`
    const result = await sender.send(tellKey(inboundId, 'not_taken'), { accountId, workItemId: null, channel: way.channel, address: way.address }, { text, files: [] }, 'outside', inboundId)
    log.info('channels.told', { inboundId, what: 'not_taken', result, accountId })
  })

  async function tell({ accountId, inboundId, what }: AboutMessage & { what: Tell['what'] | 'issue_deleted' }): Promise<void> {
    const { rows } = await db.query<{ channel: string; payload: unknown }>(
      'select channel, payload from channels_inbound where account_id = $2 and (id = $1 or joined_to = $1) and text_deleted_at is null order by (id = $1) desc, seq',
      [inboundId, accountId],
    )
    const [first] = rows
    if (!first) return
    const { adapter } = channels.of(first.channel)
    const about = rows.map(row => adapter.about(row.payload)).find(Boolean)
    const text = {
      failed: `I could not read your message${about ? ` about “${about}”` : ''}. Please send it again.`,
      limit: `That is a lot of requests for one hour. Legan keeps the ones above ${work} and starts them by itself, oldest first. You do not need to send them again.`,
      answers_notice: `This mail only tells you what is waiting, so I started nothing. To start work, send a new mail to task@${taskEmailDomain}, or write to me in Legan.`,
      issue_deleted: 'The issue was deleted. Legan stops any work you started there before your message.',
    }[what]
    const key = tellKey(inboundId, what)
    const recorded = await recordOnce(platform, conversation, accountId, { ...adapter.told(first.payload, text), key, channel: first.channel, author: 'legan', origin: about ? 'outside' : 'legan', ownOnly: !about, at: clock.now() }, inboundId)
    if (!recorded) return
    await adapter.tell({ accountId, payload: first.payload, key }, text)
    log.info('channels.told', { inboundId, what, accountId })
  }

  platform.outbox.on<Tell>(TELL_TOPIC, ({ payload }) => tell(payload))
  platform.outbox.on<AboutMessage>(ISSUE_DELETED_TOPIC, ({ payload }) => tell({ ...payload, what: 'issue_deleted' }))
}
