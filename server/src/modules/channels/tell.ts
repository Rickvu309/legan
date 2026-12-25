import type { AccountId, InboundId, Platform } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { Channels } from './channel.ts'
import { tellKey } from './keys.ts'
import { stillThere } from './store.ts'

export const TELL_TOPIC = 'channels.tell'

export type Tell = { accountId: AccountId; inboundId: InboundId; what: 'failed' | 'limit' | 'answers_notice' }

export function tellPeople(platform: Platform, channels: Channels, conversation: BotHandle): void {
  const { db, clock, log } = platform
  const { perHour: { work }, taskEmailDomain } = platform.config.channels

  platform.outbox.on<Tell>(TELL_TOPIC, async message => {
    const { accountId, inboundId, what } = message.payload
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
    }[what]
    const key = tellKey(inboundId, what)
    const recorded = await db.tx(async tx => {
      if (!(await stillThere(tx, inboundId))) return false
      const told = adapter.told(first.payload, text)
      const said = !about && told.kind === 'message' ? { ...told, content: { ...told.content, behind: [] } } : told
      await conversation.record(tx, accountId, { ...said, key, channel: first.channel, author: 'legan', origin: about ? 'outside' : 'legan', ownOnly: !about, at: clock.now() })
      return true
    })
    if (!recorded) return
    const ref = await adapter.tell({ accountId, payload: first.payload, key }, text)
    if (ref) await conversation.sent(db, accountId, key, ref)
    log.info('channels.told', { inboundId, what, accountId })
  })
}
