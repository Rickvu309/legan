import type { Readable } from 'node:stream'
import type { Platform } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Channels, Outgoing, SendKit, SendResult, Thread } from './channel.ts'
import type { Queue } from './queue.ts'

export type Sender = { send(key: string, thread: Thread<unknown>, outgoing: Outgoing, origin: 'legan' | 'outside'): Promise<SendResult> }

const NOT_SENT: Record<Exclude<SendResult, 'sent'>, string> = { skipped: 'not_connected', refused: 'refused', unknown: 'lost_contact' }

async function bytesOf(stream: Readable): Promise<Uint8Array> {
  const parts: Buffer[] = []
  for await (const part of stream) parts.push(part as Buffer)
  return Buffer.concat(parts)
}

const tooLarge = (names: string[]) => (names.length ? `\n\nToo large to attach here: ${names.join(', ')}. Open the work item in Legan to download ${names.length === 1 ? 'it' : 'them'}.` : '')

export function createSendKit(platform: Platform, stored: FilesHandle, queue: Queue): SendKit {
  const { db, clock } = platform
  return {
    async intent<P>(key: string, thread: Thread<unknown>, payload: P) {
      const inserted = await db.query(
        `insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at, recorded) values ($1, $2, $3, $4, 'sending', $5, $6, true) on conflict do nothing`,
        [key, thread.accountId, thread.workItemId, thread.channel, JSON.stringify(payload), clock.now()],
      )
      if (inserted.rowCount) return { status: 'new' as const, payload }
      const { rows } = await db.query<{ status: 'sending' | 'sent'; payload: P }>('select status, payload from channels_sends where key = $1', [key])
      const row = rows[0]
      if (!row) throw new Error('A send intent vanished.')
      return row
    },
    async sent(key) {
      await db.query(`update channels_sends set status = 'sent', sent_at = $2 where key = $1`, [key, clock.now()])
    },
    async fitFiles(accountId, files, budget, single) {
      const fit: Outgoing['files'] = []
      const left: string[] = []
      let used = 0
      for (const file of files) {
        const meta = await stored.meta(accountId, file.fileId)
        if (!meta) continue
        if ((single && meta.size > budget) || (!single && used + meta.size > budget)) left.push(file.name)
        else {
          fit.push(file)
          used += meta.size
        }
      }
      return { fit, left }
    },
    tooLarge,
    bytesOf,
    recordSent: (accountId, sent) => queue.recordSent(accountId, sent),
    replyAddress: async (accountId, workItemId) => (workItemId ? queue.replyAddress(accountId, workItemId) : `task@${platform.config.channels.taskEmailDomain}`),
  }
}

export function createSender({ db, clock }: Platform, conversation: BotHandle, channels: Channels): Sender {
  return {
    async send(key, thread, outgoing, origin) {
      const { adapter } = channels.of(thread.channel)
      const { accountId, workItemId: itemId, channel } = thread
      await conversation.record(db, accountId, { ...adapter.said(thread.address, outgoing), key, channel, itemId, author: 'legan', origin, at: clock.now() })
      const result = await adapter.send(key, thread, outgoing)
      if (result !== 'sent') await conversation.holdBack(db, accountId, key, NOT_SENT[result])
      return result
    },
  }
}
