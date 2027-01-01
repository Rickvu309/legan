import type { AccountId, InboundId, Platform, Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Channels } from './channel.ts'
import { goneKey, noticeKey, replyKey, tellKey, waitingKey } from './keys.ts'
import { lockRawFile, lockRawFiles, RAW_FILE_TOPIC, type RawFile } from './store.ts'

type Sent = NonNullable<Parameters<BotHandle['connect']>[0]['sent']>

const CLEARED = "raw_file_key = null, sender = null, fingerprint = null, album = case when account_id is not null then album end, outcome = outcome - 'notes' - 'why', text_deleted_at = $2"

export async function clearInboundBatch(
  tx: Tx,
  outbox: Platform['outbox'],
  rows: readonly { id: InboundId | string; raw_file_key: string | null }[],
  now: Date,
  keep: { mark: boolean } = { mark: false },
): Promise<{ files: string[] }> {
  if (!rows.length) return { files: [] }
  const ids = rows.map(row => row.id)
  const lastRowForKey = new Map<string, InboundId | string>()
  for (const row of rows) if (row.raw_file_key) lastRowForKey.set(row.raw_file_key, row.id)
  const keys = [...lastRowForKey.keys()].toSorted()
  const files: string[] = []
  if (keys.length) {
    await lockRawFiles(tx, keys)
    const { rows: shared } = await tx.query<{ raw_file_key: string }>(
      'select distinct raw_file_key from channels_inbound where raw_file_key = any($1::text[]) and not (id = any($2::text[]))',
      [keys, ids],
    )
    const kept = new Set(shared.map(row => row.raw_file_key))
    const removals = keys.flatMap(key => {
      if (kept.has(key)) return []
      files.push(key)
      const inboundId = lastRowForKey.get(key)!
      return [{ key: inboundId, payload: { order: 'none', key, inboundId } satisfies RawFile & { order: 'none' } }]
    })
    if (removals.length) await outbox.addAll(tx, RAW_FILE_TOPIC, removals)
  }
  await tx.query(
    `update channels_inbound set payload = case when $3 and payload->>'bare' = 'true' then '{"bare": true}'::jsonb else '{}' end, ${CLEARED} where id = any($1::text[])`,
    [ids, now, keep.mark],
  )
  return { files }
}

export async function clearInbound(tx: Tx, outbox: Platform['outbox'], row: { id: InboundId | string; raw_file_key: string | null }, now: Date, keep: { mark: boolean } = { mark: false }): Promise<{ file: string | null }> {
  const { files } = await clearInboundBatch(tx, outbox, [row], now, keep)
  return { file: files[0] ?? null }
}

export async function rememberRawFiles(tx: Tx, outbox: Platform['outbox'], rows: readonly { id: string; key: string | null }[]) {
  const files = new Map<string, string>()
  for (const { id, key } of rows) if (key !== null) files.set(key, id)
  const removals = [...files].map(([key, inboundId]) => ({
    key: inboundId,
    payload: { order: 'none', key, inboundId } satisfies RawFile & { order: 'none' },
  }))
  await outbox.addAll(tx, RAW_FILE_TOPIC, removals)
  return removals.map(({ key, payload }) => ({ topic: RAW_FILE_TOPIC, messageKey: key, key: payload.key }))
}

export const removeRawFile = ({ db, files }: Pick<Platform, 'db' | 'files'>, { key }: Pick<RawFile, 'key'>): Promise<boolean> =>
  db.tx(async tx => {
    await lockRawFile(tx, key)
    if ((await tx.query('select 1 from channels_inbound where raw_file_key = $1 limit 1', [key])).rowCount) return false
    await files.remove(key)
    return true
  })

export async function removeWaitingFiles(platform: Pick<Platform, 'db' | 'files' | 'outbox'>, accountId: AccountId): Promise<void> {
  const waiting = await platform.outbox.waiting<RawFile>([RAW_FILE_TOPIC])
  const { rows } = await platform.db.query<{ id: string }>('select id from channels_inbound where account_id = $1 and id = any($2)', [accountId, waiting.map(file => file.inboundId)])
  const own = new Set(rows.map(row => row.id))
  for (const file of waiting) if (own.has(file.inboundId)) await removeRawFile(platform, file)
}

const TOGETHER = '(id = any($2) or album in (select album from channels_inbound where account_id = $1 and id = any($2) and album is not null))'
const ONE_MESSAGE = "(id = any($2) or album in (select album from channels_inbound where account_id = $1 and id = any($2) and album is not null and kind is distinct from 'step'))"

async function lockInbound(tx: Tx, accountId: AccountId, which: readonly string[] | null): Promise<void> {
  await tx.query(`select 1 from channels_inbound where account_id = $1 and ($2::text[] is null or ${TOGETHER}) order by seq for update`, [accountId, which])
}

type Records = Pick<WorkspaceHandle, 'get' | 'changedByOthers' | 'setActivityWords' | 'addActivity'>
type Waiting = { id: InboundId; head: InboundId; finished: string | null; step: string | null; wordless: boolean; issue: string; gone: boolean; channel: string; payload: unknown; received: Date }

async function splitWaiting(tx: Tx, accountId: AccountId, keys: readonly string[], channels: Channels, records: Records) {
  const { rows } = await tx.query<Waiting>(
    `select m.id, h.id as head, h.outcome->>'workItemId' as finished, h.step, h.wordless, h.waits_for as issue, m.id = any($2) as gone, m.channel, m.payload, m.received_at as received
     from channels_inbound h join channels_inbound m on m.account_id = h.account_id and m.album = h.album and (m.id = h.id or m.joined_to = h.id)
     where h.account_id = $1 and h.kind = 'step' and h.status = 'processed' and h.waits_for is not null and h.run_id is null
       and h.album in (select album from channels_inbound where account_id = $1 and id = any($2) and kind = 'step')
       and m.text_deleted_at is null and m.status = 'processed' and m.run_id is null
     order by h.seq, m.id = h.id desc, m.seq`,
    [accountId, keys],
  )
  const threads = rows.filter(row => row.gone && channels.of(row.channel).adapter.repliesByMessage).map(row => row.issue)
  if (threads.length) await tx.query('select 1 from channels_threads where account_id = $1 and work_item_id = any($2) order by work_item_id for update', [accountId, threads])
  const origin = 'server:channels'
  for (const group of Map.groupBy(rows, row => row.head).values()) {
    const first = group[0]!
    const kept = group.filter(row => !row.gone)
    const gone = group.filter(row => row.gone)
    if (!kept.length || !gone.length || first.id !== first.head) continue
    const remaining = kept[0]!
    const other = first.gone ? kept : gone
    const next = other[0]!
    const { issue, channel } = first
    const read = async (part: Waiting[]) => {
      const { id, received, payload } = part[0]!
      const { message } = await channels.of(channel).adapter.read({ id, accountId, channel, kind: 'step', continuesItemId: issue, mutationId: `channels:${id}`, receivedAt: received, payload, album: part.slice(1).map(row => row.payload), claimToken: '', attempt: 1 })
      return message
    }
    const id = `act-${first.id}`
    const own = await read(first.gone ? gone : kept)
    const m = await read(other)
    for (;;) {
      const before = await records.get<string>(accountId, 'activity', id, { tx })
      if (before?.data?.['issue'] !== issue || before.data['kind'] !== 'comment' || !before.data['unsent'] || before.data['run']) break
      const edited = (await records.changedByOthers(accountId, origin, 'activity', id, ['text'], { tx })).has('text')
      if (!edited) {
        const result = await records.setActivityWords(accountId, origin, { mutationId: `channels:${first.id}:split:${before.rev}`, id, baseRev: before.rev, words: { text: own.text, attach: [], outside: own.origin !== 'own' } }, { tx })
        if (result.status === 'conflict') continue
        if (result.status !== 'applied') throw new Error('The waiting comment could not be updated.')
      }
      if (!edited || first.gone) {
        const added = await records.addActivity(accountId, origin, {
          mutationId: `channels:${next.id}:separate`, id: `act-${next.id}`,
          entry: { issue, kind: 'comment', who: null, text: m.text, at: next.received.toISOString(), replies: [], attach: [], unsent: true, outside: m.origin !== 'own', source: { kind: channel, from: m.from, name: m.name } },
        }, { tx })
        if (added.status !== 'applied') throw new Error('The separate comment could not be saved.')
      }
      await tx.query(
        `update channels_inbound set joined_to = case when id <> $2 and id = any($3) then $2 end,
           outcome = case when id = $2 and $7::text is not null then coalesce(outcome, '{}') || jsonb_build_object('workItemId', $7::text) else outcome end,
           waits_for = case when id = $2 then $4 end, step = case when id = $2 then $6::text end, wordless = case when id = $2 then $5 else wordless end where id = any($1)`,
        [group.map(row => row.id), remaining.id, kept.map(row => row.id), issue, first.wordless, first.step, first.finished],
      )
      const { adapter } = channels.of(channel)
      if (adapter.repliesByMessage) {
        const [removed, target] = first.gone ? [adapter.columns(own.thread), adapter.columns(m.thread)] : [adapter.columns(m.thread), adapter.columns(own.thread)]
        if (target.chatId !== null && target.chatId === removed.chatId && removed.personMessageId !== null && target.personMessageId !== null) {
          await tx.query('update channels_threads set person_message_id = $5 where account_id = $1 and work_item_id = $2 and chat_id = $3 and person_message_id = $4', [accountId, issue, removed.chatId, removed.personMessageId, target.personMessageId])
        }
      }
      break
    }
  }
}

const forgetting = ({ clock, outbox }: Pick<Platform, 'clock' | 'outbox'>, channels: Channels, records?: Records): Sent['forget'] => async (tx, accountId, keys, unsent) => {
  const now = clock.now()
  const which = keys === 'all' ? null : keys
  await lockInbound(tx, accountId, which)
  if (which && records) await splitWaiting(tx, accountId, which, channels, records)
  const { rows } = await tx.query<{ id: InboundId; raw_file_key: string | null }>(
    `with ended as (update channels_inbound set waits_for = null, step = null, claim_token = null,
       status = case when status = 'accepted' then 'processed' else status end, processed_at = case when status = 'accepted' then $3 else processed_at end
     where account_id = $1 and status <> 'held' and (text_deleted_at is null or waits_for is not null)
       and ($2::text[] is null or ${ONE_MESSAGE})
     returning id, raw_file_key, seq)
     select id, raw_file_key from ended order by seq`,
    [accountId, which, now],
  )
  await tx.query(`update channels_inbound set payload = '{}', ${CLEARED} where id = any($1)`, [rows.map(row => row.id), now])
  const files = new Map(rows.flatMap(row => (row.raw_file_key ? [[row.raw_file_key, row.id] as const] : [])))
  await outbox.addAll(tx, RAW_FILE_TOPIC, [...files].map(([key, id]) => ({ key: id, payload: { order: 'none', key, inboundId: id } satisfies RawFile & { order: 'none' } })))
  await tx.query(
    `update channels_sends set payload = '{}', text_deleted_at = $3 where account_id = $1 and text_deleted_at is null and ($2::text[] is null or key = any($2) or said = any($2) or (said is null and (regexp_replace(key, ':[0-9]+$', '') = any($2) or regexp_replace(key, ':[0-9]+:[0-9]+$', '') = any($2))))`,
    [accountId, which, now],
  )
  await tx.query(
    `insert into channels_sends (key, account_id, channel, status, payload, created_at, recorded, said, text_deleted_at)
     select key, $1, channel, 'sending', '{}', $4, true, key, $4 from unnest($2::text[], $3::text[]) as gone(key, channel) on conflict (key) do nothing`,
    [accountId, unsent.map(message => message.key), unsent.map(message => message.channel), now],
  )
}

export const createSent = (platform: Pick<Platform, 'clock' | 'outbox'>, channels: Channels, records?: Records): Sent => ({
  async about(tx, accountId, keys) {
    const { rows } = await tx.query<{ id: string; run_id: string | null }>(`select id, run_id from channels_inbound where account_id = $1 and ${TOGETHER} order by seq for update`, [accountId, keys])
    const runs = [...new Set(rows.flatMap(row => row.run_id ?? []))]
    return [
      ...rows.flatMap(({ id }) => [noticeKey(id), noticeKey(id, 'private'), noticeKey(id, 'late'), noticeKey(id, 'refused'), tellKey(id, 'failed'), tellKey(id, 'limit'), tellKey(id, 'answers_notice')]),
      ...runs.flatMap(run => [waitingKey(run), goneKey(run), replyKey(run), ...channels.all().map(([channel]) => replyKey(run, channel))]),
    ]
  },
  lock: (tx, accountId) => lockInbound(tx, accountId, null),
  forget: forgetting(platform, channels, records),
})
