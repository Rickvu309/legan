import { newId, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import { NOTICE_TOPIC, type Notice } from './process.ts'

const QUIET_TOPIC = 'channels.quiet'
const SENT_TOGETHER_S = 2

type Look = { accountId: AccountId }

type Quiet = { id: string; item: string; asked: boolean; outcome: Notice; comments: string[]; held: boolean }

export const isInChat = (payload: unknown): boolean => typeof payload === 'object' && payload !== null && 'chatId' in payload && payload.chatId !== null

export async function lookAtQuiet(platform: Pick<Platform, 'outbox'>, tx: Tx, accountId: AccountId): Promise<void> {
  await platform.outbox.add(tx, QUIET_TOPIC, newId('look'), { accountId } satisfies Look)
}

export function askAboutQuiet(platform: Pick<Platform, 'db' | 'outbox' | 'log'>, conversation: Pick<BotHandle, 'isOpen'>): void {
  const { db, outbox, log } = platform
  outbox.on<Look>(QUIET_TOPIC, ({ payload: { accountId } }) => db.tx(async tx => {
    await tx.query('select 1 from channels_inbound where account_id = $1 and waits_for is not null order by seq for update', [accountId])
    const { rows } = await tx.query<Quiet>(
      `select f.id, f.waits_for as item, f.outcome - 'notes' as outcome,
         exists (select 1 from channels_inbound o where o.account_id = $1 and o.waits_for = f.waits_for and o.wordless and o.step is null and o.status = 'processed' and o.outcome->>'bare' = 'true' and coalesce(o.outcome->>'quiet', 'false') <> 'true') as asked,
         exists (select 1 from channels_inbound o where o.account_id = $1 and o.waits_for = f.waits_for and not o.wordless and o.status <> 'failed') or coalesce(bool_or(c.status = 'accepted'), false) as held,
         coalesce(array_agg(c.id) filter (where c.id is not null), '{}') as comments
       from channels_inbound f left join channels_inbound c on c.account_id = f.account_id and c.channel = f.channel and c.id <> f.id and c.joined_to is null and c.kind not in ('new', 'command')
         and c.payload->>'chatId' = f.payload->>'chatId' and c.payload->>'viaBot' is null and coalesce(c.payload->>'bare', 'false') <> 'true' and coalesce(c.payload->'message'->>'text', '') <> ''
         and exists (select 1 from channels_inbound part where (part.id = f.id or part.joined_to = f.id) and abs((c.payload->>'sentAt')::bigint - (part.payload->>'sentAt')::bigint) <= $2)
       where f.account_id = $1 and f.waits_for is not null and f.wordless and f.step is null and f.status = 'processed' and f.text_deleted_at is null and f.outcome->>'quiet' = 'true'
       group by f.id order by f.seq desc`,
      [accountId, SENT_TOGETHER_S],
    )
    const asked = new Set(rows.flatMap(row => (row.asked ? [row.item] : [])))
    for (const { id, item, outcome, comments, held } of rows) {
      if (asked.has(item) || held || (comments.length && (await conversation.isOpen(tx, accountId, comments)))) continue
      asked.add(item)
      await tx.query(`update channels_inbound set outcome = outcome || '{"quiet": false}' where id = $1`, [id])
      await outbox.add(tx, NOTICE_TOPIC, `${id}:late`, { ...outcome, quiet: false, late: true } satisfies Notice)
      log.info('channels.asked_late', { inboundId: id, workItemId: item, accountId })
    }
  }))
}
