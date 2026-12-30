import type { Readable } from 'node:stream'
import { whole, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Channels, Outgoing, SendKit, SendResult, Thread } from './channel.ts'
import type { Queue } from './queue.ts'
import { howItWent, partOf, recordOnce, wasClosed } from './store.ts'
import { namesOf } from './text.ts'

export type Sender = {
  send(key: string, thread: Thread<unknown>, outgoing: Outgoing, origin: 'legan' | 'outside', about?: string): Promise<SendResult>
  sendRecorded(key: string, thread: Thread<unknown>, outgoing: Outgoing): Promise<SendResult>
}

const NOT_SENT: Record<Exclude<SendResult, 'sent' | 'deleted' | 'cut'>, string> = { skipped: 'not_connected', refused: 'refused', unknown: 'lost_contact' }

async function bytesOf(stream: Readable): Promise<Uint8Array> {
  const parts: Buffer[] = []
  for await (const part of stream) parts.push(part as Buffer)
  return Buffer.concat(parts)
}

const tooLarge = (names: string[]) => (names.length ? `\n\nToo large to attach here: ${namesOf(names)}. Open the issue in Legan to download ${names.length === 1 ? 'it' : 'them'}.` : '')

const textWith = ({ text, onlyWith }: Outgoing, fit: Outgoing['files']) => (onlyWith && !fit.some(file => file.fileId === onlyWith.fileId) ? text.replace(onlyWith.text, () => '') : text)

type Kept<P> = P & { refused?: true; unsure?: true }

type Saved<P> = { status: 'sending' | 'sent' | 'deleted'; payload: P; createdAt: Date }

async function sendOf<P>(tx: Tx, key: string): Promise<Saved<P>> {
  const { rows } = await tx.query<Saved<P>>(`select case when status = 'sending' and text_deleted_at is not null then 'deleted' else status end as status, payload, created_at as "createdAt" from channels_sends where key = $1 for update`, [key])
  if (!rows[0]) throw new Error('A send intent vanished.')
  return rows[0]
}

export function createSendKit(platform: Platform, stored: FilesHandle, queue: Queue, conversation: BotHandle): SendKit {
  const { db, clock } = platform
  return {
    async intent<P>(said: string, part: string, thread: Thread<unknown>, payload: P) {
      return db.tx(async tx => {
        if (!(await conversation.hold(tx, thread.accountId, said))) return { status: 'deleted' as const, payload }
        const inserted = await tx.query(
          `insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at, recorded, said) values ($1, $2, $3, $4, 'sending', $5, $6, true, $7) on conflict do nothing`,
          [part, thread.accountId, thread.workItemId, thread.channel, JSON.stringify(payload), clock.now(), said],
        )
        if (inserted.rowCount) return { status: 'new' as const, payload }
        return sendOf<P>(tx, part)
      })
    },
    async again<P extends { closed?: true }>(accountId: AccountId, key: string, now: P, revise?: (before: P, createdAt: Date, refused: boolean) => P | null) {
      return db.tx(async tx => {
        if (!(await conversation.hold(tx, accountId, key))) return { status: 'deleted' as const, payload: now }
        const { status, payload, createdAt } = await sendOf<Kept<P>>(tx, key)
        if (status !== 'sending') return { status, payload }
        const { refused, ...before } = payload
        const follows = !now.closed || !!before.closed
        if (!follows && !refused) return { status: 'unknown' as const, payload: now }
        if (!follows) await conversation.withoutFiles(tx, accountId, key)
        const previous = before as Kept<P>
        const next = !follows ? now : revise && !previous.closed ? revise(previous, createdAt, !!refused) : previous
        if (!next) return { status: 'unknown' as const, payload: now }
        await tx.query('update channels_sends set payload = $2 where key = $1', [key, JSON.stringify(refused ? next : { ...next, unsure: true })])
        return { status, payload: next }
      })
    },
    async refused(key) {
      const { rowCount } = await db.query(`update channels_sends set payload = payload || '{"refused": true}' where key = $1 and status = 'sending' and text_deleted_at is null and not payload ? 'unsure'`, [key])
      return rowCount > 0
    },
    wasClosed: key => wasClosed(db, key),
    async onlyArrived(accountId, key) {
      const { rows } = await db.query<{ id: string }>(`select payload->>'fileId' as id from channels_sends where account_id = $1 and ${partOf('$2')} and payload ? 'fileId'`, [accountId, key])
      await conversation.withoutFiles(db, accountId, key, rows.map(row => row.id))
    },
    async sent(key, mail) {
      if (mail) {
        await db.query(
          `update channels_sends set status = 'sent', sent_at = $2,
             payload = case when text_deleted_at is null then payload || jsonb_build_object('text', $3::text, 'subject', $4::text) else payload end
           where key = $1`,
          [key, clock.now(), mail.text, mail.subject],
        )
      } else await db.query(`update channels_sends set status = 'sent', sent_at = $2 where key = $1`, [key, clock.now()])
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
    textWith,
    tooLarge,
    bytesOf,
    recordSent: (accountId, sent) => queue.recordSent(accountId, sent),
    replyAddress: async (accountId, workItemId) => (workItemId ? queue.replyAddress(accountId, workItemId) : `task@${platform.config.channels.taskEmailDomain}`),
  }
}

export function createSender({ db, clock }: Platform, conversation: BotHandle, channels: Channels): Sender {
  async function sendRecorded(key: string, thread: Thread<unknown>, outgoing: Outgoing): Promise<SendResult> {
    const result = await channels.of(thread.channel).adapter.send(key, thread, whole(outgoing))
    const { accountId } = thread
    if (result !== 'sent' && result !== 'deleted' && result !== 'cut') await conversation.holdBack(db, accountId, key, NOT_SENT[result])
    if (result === 'sent' || result === 'unknown') {
      const { how, isUnsure } = await howItWent(db, accountId, key)
      if (!isUnsure && (result === 'sent' || how === 'whole')) await conversation.arrived(db, accountId, key)
    }
    return result
  }

  return {
    sendRecorded,
    async send(key, thread, outgoing, origin, about) {
      const { adapter } = channels.of(thread.channel)
      const { accountId, workItemId: itemId, channel, workspace } = thread
      const recorded = await recordOnce({ db }, conversation, accountId, { ...adapter.said(thread.address, whole(outgoing)), key, channel, itemId, author: 'legan', origin, ...(workspace !== undefined && { workspace }), at: clock.now(), apart: !!outgoing.closed }, about)
      if (!recorded) return 'deleted'
      return sendRecorded(key, thread, { ...outgoing, ...(await conversation.shown(accountId, outgoing.text)) })
    },
  }
}
