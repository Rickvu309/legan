import type { AccountId, InboundId, Platform } from '../../platform/index.ts'
import type { Channels } from './channel.ts'

export const TELL_TOPIC = 'channels.tell'

export type Tell = { inboundId: InboundId; what: 'failed' | 'limit' }

export function tellPeople(platform: Platform, channels: Channels): void {
  const { db, log } = platform
  const { work } = platform.config.channels.perHour

  platform.outbox.on<Tell>(TELL_TOPIC, async message => {
    const { inboundId, what } = message.payload
    const { rows } = await db.query<{ account_id: AccountId; channel: string; payload: unknown }>(
      'select account_id, channel, payload from channels_inbound where id = $1 or joined_to = $1 order by (id = $1) desc, seq',
      [inboundId],
    )
    const [first] = rows
    if (!first) return
    const { adapter } = channels.of(first.channel)
    const about = rows.map(row => adapter.about(row.payload)).find(Boolean)
    const text = what === 'failed'
      ? `I could not read your message${about ? ` about “${about}”` : ''}. Please send it again.`
      : `That is a lot of requests for one hour. Legan keeps the ones above ${work} and starts them by itself, oldest first. You do not need to send them again.`
    await adapter.tell({ accountId: first.account_id, payload: first.payload, key: `channels:tell:${inboundId}:${what}` }, text)
    log.info('channels.told', { inboundId, what, accountId: first.account_id })
  })
}
