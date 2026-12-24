import type { Platform } from '../../../platform/index.ts'
import type { Claim, Placement } from '../channel.ts'
import type { TelegramPayload } from './receive.ts'

const TOGETHER_S = 2
const LATE = '1 day'

type Beside = { bare: boolean; item: string | null }

export async function sentTogether(db: Platform['db'], { id, accountId, channel, kind, receivedAt, payload }: Claim<TelegramPayload>, bare: boolean): Promise<Placement | null> {
  if (kind === 'step' || !payload.sentAt || (!bare && kind === 'new')) return null
  const { rows } = await db.query<Beside>(
    `select coalesce((payload->>'bare')::boolean, false) as bare, nullif(coalesce(work_item_id, waits_for), (select planned_item_id from channels_inbound where id = $3)) as item from channels_inbound
     where account_id = $1 and channel = $2 and id <> $3 and joined_to is null and status in ('accepted', 'processed') and kind <> 'command'
       and received_at between $4::timestamptz - $5::interval and $4::timestamptz + $5::interval
       and payload->>'chatId' = $6 and abs((payload->>'sentAt')::bigint - $7) <= $8
       and (payload->>'bare' = 'true' or coalesce(payload->'message'->>'text', '') <> '')
     order by seq`,
    [accountId, channel, id, receivedAt, LATE, String(payload.chatId), payload.sentAt, TOGETHER_S],
  )
  const words = rows.filter(row => !row.bare)
  const others = rows.filter(row => row.bare)
  const waiting = others.find(row => row.item)?.item ?? null
  if (!bare) return waiting ? { continues: waiting, instead: null } : null
  const begun = words.find(row => row.item)?.item
  if (begun) return { continues: begun, instead: null, beside: 'work' }
  return words.length || waiting ? { continues: waiting, instead: null, beside: 'message' } : null
}
