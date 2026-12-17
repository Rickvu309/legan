import { newId, type AccountId, type InboundId, type Tx } from '../../platform/index.ts'

export type Channel = 'email' | 'telegram'
export type InboundStatus = 'accepted' | 'held' | 'ignored' | 'processed'

export type HeldReason =
  | 'dmarc'
  | 'unknown_sender'
  | 'no_account'
  | 'too_large'
  | 'malformed'
  | 'not_private'
  | 'link_code_invalid'

export type IgnoredReason = 'automatic' | 'sender_verified' | 'linked' | 'unsupported' | 'empty' | 'armed'

export type Decision = {
  status: 'accepted' | 'held' | 'ignored'
  reason: HeldReason | IgnoredReason | null
  accountId: AccountId | null
  kind: string
  continuesItemId: string | null
}

export type InboundRow = {
  channel: Channel
  sourceId: string
  rawFileKey: string | null
  payload: unknown
  receivedAt: Date
}

export const INBOUND_NOTIFY: string = 'channels_inbound'

export type Stored = { id: InboundId; stored: boolean; status: Decision['status'] | 'processed'; reason: Decision['reason'] }

export async function storeInbound(tx: Tx, row: InboundRow, decision: Decision): Promise<Stored> {
  const id = newId('inb', row.receivedAt.getTime())
  const { rows } = await tx.query<{ id: InboundId }>(
    `insert into channels_inbound (id, channel, source_id, account_id, status, reason, kind, continues_item_id, raw_file_key, payload, received_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (channel, source_id) do update set
       account_id = excluded.account_id, status = excluded.status, reason = excluded.reason, kind = excluded.kind,
       continues_item_id = excluded.continues_item_id, raw_file_key = excluded.raw_file_key, payload = excluded.payload,
       received_at = excluded.received_at
     where channels_inbound.status = 'held' and excluded.status <> 'held'
     returning id`,
    [id, row.channel, row.sourceId, decision.accountId, decision.status, decision.reason, decision.kind, decision.continuesItemId, row.rawFileKey, JSON.stringify(row.payload), row.receivedAt],
  )
  const stored = rows[0]
  if (!stored) {
    const existing = await tx.query<{ id: InboundId; status: Stored['status']; reason: Decision['reason'] }>(
      'select id, status, reason from channels_inbound where channel = $1 and source_id = $2',
      [row.channel, row.sourceId],
    )
    const found = existing.rows[0]
    if (!found) throw new Error('The inbound row vanished while it was being stored.')
    return { ...found, stored: false }
  }
  if (decision.status === 'accepted') await tx.query('select pg_notify($1, $2)', [INBOUND_NOTIFY, stored.id])
  return { id: stored.id, stored: true, status: decision.status, reason: decision.reason }
}
