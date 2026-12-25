import { newId, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import { NOTICE_TOPIC, type Notice } from './process.ts'

const QUIET_TOPIC = 'channels.quiet'
const SENT_TOGETHER_S = 2
const ASKED_AT_ONCE = 50
const LOCK_WAIT_MS = 200

type Look = { accountId: AccountId }

type Waiting = { id: string; item: string; outcome: Notice | null; isLeft: boolean; wasAsked: boolean; isQuiet: boolean; holds: boolean }

type Beside = { forward: string; id: string; isUnread: boolean }

const wordsBeside = (forward: string): string =>
  `(select (part.payload->>'sentAt')::bigint as at from channels_inbound part where part.id = ${forward}.id or part.joined_to = ${forward}.id) sent cross join lateral (
     select c.* from channels_inbound c
     where c.account_id = ${forward}.account_id and c.channel = ${forward}.channel and c.payload->>'chatId' = ${forward}.payload->>'chatId'
       and (c.payload->>'sentAt')::bigint between sent.at - ${SENT_TOGETHER_S} and sent.at + ${SENT_TOGETHER_S}
       and c.id <> ${forward}.id and c.joined_to is null and c.kind <> 'command'
       and c.payload->>'viaBot' is null and coalesce(c.payload->>'bare', 'false') <> 'true' and coalesce(c.payload->'message'->>'text', '') <> '' offset 0) words`

export const standsAlone = (forward: string): string =>
  `not ${forward}.wordless and ${forward}.run_id is null and coalesce(${forward}.payload->>'bare', 'false') = 'true'
     and not exists (select 1 from channels_inbound part where part.joined_to = ${forward}.id and coalesce(part.payload->>'bare', 'false') <> 'true')
     and not exists (select 1 from ${wordsBeside(forward)} where words.outcome->>'why' is null and (words.status = 'accepted' or words.run_id is not null or (words.status <> 'failed' and words.waits_for = ${forward}.waits_for)))`

export async function keepForwardsAlone(tx: Tx, accountId: AccountId, workItemId: string): Promise<ReadonlySet<string>> {
  const { rows } = await tx.query<{ id: string }>(
    `update channels_inbound f set wordless = true, step = null, outcome = coalesce(f.outcome, '{}') || '{"bare": true, "quiet": true}'
     where f.account_id = $1 and f.waits_for = $2 and ${standsAlone('f')}
     returning f.id`,
    [accountId, workItemId],
  )
  return new Set(rows.map(row => row.id))
}

export const isInChat = (payload: unknown): boolean => typeof payload === 'object' && payload !== null && 'chatId' in payload && payload.chatId !== null

export async function lookAtQuiet(platform: Pick<Platform, 'outbox'>, tx: Tx, accountId: AccountId): Promise<void> {
  await platform.outbox.add(tx, QUIET_TOPIC, newId('look'), { accountId } satisfies Look)
}

export function askAboutQuiet(platform: Pick<Platform, 'db' | 'outbox' | 'log'>, conversation: Pick<BotHandle, 'openAmong'>): void {
  const { db, outbox, log } = platform
  outbox.on<Look>(QUIET_TOPIC, ({ payload: { accountId } }) => db.tx(async tx => {
    await tx.query(`set local lock_timeout = '${LOCK_WAIT_MS}ms'`)
    await tx.query('select 1 from channels_inbound where account_id = $1 and waits_for is not null order by seq for update', [accountId])
    const { rows: waiting } = await tx.query<Waiting>(
      `select id, waits_for as item, outcome - 'notes' as outcome,
         w.is_left as "isLeft", w.is_left and outcome->>'bare' = 'true' and coalesce(outcome->>'quiet', 'false') <> 'true' as "wasAsked",
         w.is_left and text_deleted_at is null and coalesce(outcome->>'quiet', 'false') = 'true' as "isQuiet", not wordless and status <> 'failed' as holds
       from channels_inbound cross join lateral (select wordless and step is null and status = 'processed' as is_left) w
       where account_id = $1 and waits_for is not null order by seq`,
      [accountId],
    )
    const settled = new Set(waiting.flatMap(row => (row.wasAsked || row.holds ? [row.item] : [])))
    const quiet = waiting.filter(row => row.isQuiet && !settled.has(row.item)).toReversed()
    if (!quiet.length) return
    const { rows: beside } = await tx.query<Beside>(
      `select f.id as forward, words.id, words.status = 'accepted' as "isUnread" from channels_inbound f cross join lateral (select words.id, words.status from ${wordsBeside('f')} where words.kind <> 'new') words where f.id = any($1)`,
      [quiet.map(row => row.id)],
    )
    const open = await conversation.openAmong(tx, accountId, [...new Set(beside.map(words => words.id))])
    const held = new Set(beside.flatMap(words => (words.isUnread || open.has(words.id) ? [words.forward] : [])))
    const next = quiet.filter(({ id, item }) => {
      if (settled.has(item) || held.has(id)) return false
      settled.add(item)
      return true
    })
    const asked = next.slice(0, ASKED_AT_ONCE)
    await tx.query(`update channels_inbound set outcome = outcome || '{"quiet": false}' where id = any($1)`, [asked.map(row => row.id)])
    for (const { id, item, outcome } of asked) {
      await outbox.add(tx, NOTICE_TOPIC, `${id}:late`, { ...outcome!, quiet: false, late: true } satisfies Notice)
      log.info('channels.asked_late', { inboundId: id, workItemId: item, accountId })
    }
    if (next.length > asked.length) await lookAtQuiet(platform, tx, accountId)
  }))
}
