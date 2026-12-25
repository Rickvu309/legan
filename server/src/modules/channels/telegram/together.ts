import type { Platform } from '../../../platform/index.ts'
import type { BotHandle } from '../../bot/index.ts'
import { NEW_REQUEST, type Claim, type Placement } from '../channel.ts'
import type { TelegramPayload } from './receive.ts'

const TOGETHER_S = 2
const LATE = '1 day'

type Beside = { id: string; bare: boolean; item: string | null; joins: boolean; queued: boolean }

export async function sentTogether(db: Platform['db'], conversation: Pick<BotHandle, 'openAmong'>, { id, accountId, channel, kind, receivedAt, payload, album }: Claim<TelegramPayload>, bare: boolean): Promise<Placement | null> {
  const sentAt = [payload, ...album].flatMap(part => part.sentAt ?? [])
  if (!sentAt.length || (!bare && (kind === 'new' || payload.viaBot))) return null
  const { rows } = await db.query<Beside>(
    `select id, case when item is null then bare else wordless end as bare, item, kind <> 'new' as joins, status = 'accepted' as queued from (
       select id, seq, kind, status, wordless, coalesce((payload->>'bare')::boolean, false) as bare,
         nullif(coalesce(work_item_id, waits_for), (select planned_item_id from channels_inbound where id = $3)) as item
       from channels_inbound
       where account_id = $1 and channel = $2 and id <> $3 and joined_to is null and status in ('accepted', 'processed') and kind <> 'command'
         and ($9 or coalesce(run_id, step, '') = (select coalesce(run_id, step, '') from channels_inbound where id = $3))
         and received_at between $4::timestamptz - $5::interval and $4::timestamptz + $5::interval
         and payload->>'chatId' = $6 and exists (select 1 from unnest($7::bigint[]) as sent where abs((payload->>'sentAt')::bigint - sent) <= $8) and (payload->>'viaBot' is null or payload->>'bare' = 'true')
         and (payload->>'bare' = 'true' or coalesce(payload->'message'->>'text', '') <> '')) as beside
     order by seq`,
    [accountId, channel, id, receivedAt, LATE, String(payload.chatId), sentAt, TOGETHER_S, kind !== 'step'],
  )
  const words = rows.filter(row => !row.bare)
  const others = rows.filter(row => row.bare)
  const saved = others.find(row => row.item)?.item ?? null
  if (!bare) return saved ? { continues: saved, instead: null } : others.length ? NEW_REQUEST : null
  const begun = words.find(row => row.item)?.item
  if (begun) return { continues: begun, instead: null, beside: 'work' }
  const comments = words.filter(row => row.joins)
  if (comments.some(row => row.queued) || (comments.length && (await conversation.openAmong(db, accountId, comments.map(row => row.id))).size)) return { continues: saved, instead: null, beside: 'words' }
  return saved ? { continues: saved, instead: null, beside: 'question' } : null
}
