import type { Platform, Tx } from '../../../platform/index.ts'

export const UNOWNED_MAIL_BYTES = 200 * 1024 * 1024
const REFRESH_MS = 10 * 60_000

type Room = { left: number; refreshAt: number }
const rooms = new WeakMap<Platform['db'], Room>()

export async function mailRoom({ db, clock }: Platform, tx: Tx): Promise<Room> {
  await tx.query("select pg_advisory_xact_lock(hashtextextended('channels.unowned_mail', 0))")
  const now = clock.now().getTime()
  const room = rooms.get(db)
  if (room && now < room.refreshAt) return room
  const { rows } = await tx.query<{ used: string }>(
    `select coalesce(sum(bytes), 0) as used from (
       select max((payload->'envelope'->>'rawSize')::bigint) as bytes from channels_inbound
       where account_id is null and channel = 'email' and status = 'held' and raw_file_key is not null
       group by raw_file_key
     ) files`,
  )
  const fresh = { left: UNOWNED_MAIL_BYTES - Number(rows[0]!.used), refreshAt: now + REFRESH_MS }
  rooms.set(db, fresh)
  return fresh
}
