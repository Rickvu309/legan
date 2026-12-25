import type { Platform } from '../../../platform/index.ts'
import { NEW_REQUEST, type Claim, type Placement } from '../channel.ts'
import type { TelegramPayload } from './receive.ts'

const TOGETHER_S = 2
const LATE = '1 day'
const TURN_WAITS_MS = 6000

type Beside = { bare: boolean; item: string | null; joins: boolean; queued: boolean }

export async function sentTogether({ db, clock }: Pick<Platform, 'db' | 'clock'>, { id, accountId, channel, kind, receivedAt, payload }: Claim<TelegramPayload>, bare: boolean): Promise<Placement | null> {
  if (kind === 'step' || !payload.sentAt || (!bare && (kind === 'new' || payload.viaBot))) return null
  const { rows } = await db.query<Beside>(
    `select case when item is null then bare else wordless end as bare, item, kind <> 'new' as joins, status = 'accepted' as queued from (
       select seq, kind, status, wordless, coalesce((payload->>'bare')::boolean, false) as bare,
         nullif(coalesce(work_item_id, waits_for), (select planned_item_id from channels_inbound where id = $3)) as item
       from channels_inbound
       where account_id = $1 and channel = $2 and id <> $3 and joined_to is null and status in ('accepted', 'processed') and kind <> 'command'
         and received_at between $4::timestamptz - $5::interval and $4::timestamptz + $5::interval
         and payload->>'chatId' = $6 and abs((payload->>'sentAt')::bigint - $7) <= $8 and (payload->>'viaBot' is null or payload->>'bare' = 'true')
         and (payload->>'bare' = 'true' or coalesce(payload->'message'->>'text', '') <> '')) as beside
     order by seq`,
    [accountId, channel, id, receivedAt, LATE, String(payload.chatId), payload.sentAt, TOGETHER_S],
  )
  const words = rows.filter(row => !row.bare)
  const others = rows.filter(row => row.bare)
  const saved = others.find(row => row.item)?.item ?? null
  if (!bare) return saved ? { continues: saved, instead: null } : others.length ? NEW_REQUEST : null
  const begun = words.find(row => row.item)?.item
  if (begun) return { continues: begun, instead: null, beside: 'work' }
  const inTime = clock.now().getTime() - receivedAt.getTime() < TURN_WAITS_MS
  if (words.some(row => row.joins && (row.queued || inTime))) return { continues: saved, instead: null, beside: 'words' }
  return saved ? { continues: saved, instead: null, beside: 'question' } : null
}
