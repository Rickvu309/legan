import type { AccountId, InboundId, Platform, Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { Channels } from './channel.ts'
import { keep } from './store.ts'

const BATCH = 100
const LOCK = 'channels.copy'

type OldInbound = { id: InboundId; channel: string; account_id: AccountId | null; status: string; reason: string | null; work_item_id: string | null; album: string | null; payload: unknown; received_at: Date }

type OldSend = { account_id: AccountId; work_item_id: string | null; channel: string; base: string; at: Date; keys: string[]; payloads: unknown[] }

export function createCopy({ db, log }: Platform, conversation: BotHandle, channels: Channels): () => Promise<void> {
  const inTurn = (batch: (tx: Tx) => Promise<number>) => () =>
    db.tx(async tx => {
      await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [LOCK])
      return batch(tx)
    })

  const readOld = <T>(id: string, read: () => T | null): T | null => {
    try {
      return read()
    } catch (error) {
      log.warn('channels.copy_unreadable', { id, error: error instanceof Error ? error.name : typeof error })
      return null
    }
  }

  const inbound = inTurn(async tx => {
    const { rows } = await tx.query<OldInbound>(
      `select id, channel, account_id, status, reason, work_item_id, payload, album, received_at from channels_inbound
       where not recorded order by seq limit ${BATCH} for update`,
    )
    for (const row of rows) {
      const heard = readOld(row.id, () => channels.of(row.channel).adapter.heard(row.payload))
      if (heard) await keep(tx, conversation, { id: row.id, accountId: row.account_id, channel: row.channel, status: row.status, reason: row.reason, album: row.album, itemId: row.work_item_id, at: row.received_at }, { ...heard, origin: 'outside' })
    }
    await tx.query('update channels_inbound set recorded = true where id = any($1)', [rows.map(row => row.id)])
    return rows.length
  })

  const sends = inTurn(async tx => {
    const { rows } = await tx.query<OldSend>(
      `select account_id, work_item_id, channel, base, min(created_at) as at, array_agg(key) as keys, array_agg(payload order by length(key), key) as payloads
       from (select *, regexp_replace(key, ':[0-9]+$', '') as base from channels_sends where not recorded) old
       group by account_id, work_item_id, channel, base order by min(created_at) limit ${BATCH}`,
    )
    for (const row of rows) {
      const said = readOld(row.base, () => channels.of(row.channel).adapter.saidBefore(row.payloads))
      if (said) await conversation.record(tx, row.account_id, { ...said, key: row.base, channel: row.channel, itemId: row.work_item_id, author: 'legan', origin: 'outside', workspace: null, at: row.at })
    }
    await tx.query('update channels_sends set recorded = true where key = any($1)', [rows.flatMap(row => row.keys)])
    return rows.length
  })

  return async () => {
    let copied = 0
    for (const batch of [inbound, sends]) for (let n = await batch(); n; n = await batch()) copied += n
    if (copied) log.info('channels.copied_to_conversation', { rows: copied })
  }
}
