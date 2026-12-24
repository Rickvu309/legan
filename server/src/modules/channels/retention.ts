import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Platform } from '../../platform/index.ts'
import { STRANGER_TOPIC } from './email/stranger.ts'
import { HELD_DAYS, STORED_DAYS, STRANGER_ADDRESS_DAYS } from './limits.ts'
import { NOTICE_TOPIC } from './process.ts'
import { lockRawFile, RAW_MAIL_FOLDER, SETTLED_TOPIC, WAITING_TOPIC } from './store.ts'

const DAY_MS = 24 * 60 * 60_000
const EVERY_MS = 60 * 60_000
const COPY_WAIT_MS = 60_000
const BATCH = 100

const EXPIRED = "text_deleted_at is null and received_at < $1 and (received_at < $2 or status = 'held') and status <> 'accepted'"

export type Deleted = { inbound: number; sends: number; strangers: number; messages: number; files: number }

export async function deleteOldText(platform: Platform): Promise<Deleted> {
  const { db, clock, log, outbox, files, config, shutdown } = platform
  const now = clock.now()
  const heldBefore = new Date(now.getTime() - HELD_DAYS * DAY_MS)
  const storedBefore = new Date(now.getTime() - STORED_DAYS * DAY_MS)
  const strangerBefore = new Date(now.getTime() - STRANGER_ADDRESS_DAYS * DAY_MS)
  const deleted: Deleted = { inbound: 0, sends: 0, strangers: 0, messages: 0, files: 0 }

  async function inboundRow(id: string): Promise<void> {
    const removed = await db.tx(async tx => {
      const { rows } = await tx.query<{ raw_file_key: string | null }>(`select raw_file_key from channels_inbound where id = $3 and ${EXPIRED} for update skip locked`, [heldBefore, storedBefore, id])
      const row = rows[0]
      if (!row) return null
      let file = false
      if (row.raw_file_key) {
        await lockRawFile(tx, row.raw_file_key)
        const shared = await tx.query('select 1 from channels_inbound where raw_file_key = $1 and id <> $2 limit 1', [row.raw_file_key, id])
        if (!shared.rowCount) {
          await files.remove(row.raw_file_key)
          file = true
        }
      }
      await tx.query(
        `update channels_inbound set payload = '{}', raw_file_key = null, sender = null, fingerprint = null, outcome = outcome - 'notes', text_deleted_at = $2 where id = $1`,
        [id, now],
      )
      return { file }
    })
    if (!removed) return
    deleted.inbound++
    if (removed.file) deleted.files++
  }

  async function inbound(): Promise<void> {
    let after = '0'
    while (!shutdown.aborted) {
      const { rows } = await db.query<{ id: string; seq: string }>(`select id, seq from channels_inbound where ${EXPIRED} and seq > $3 order by seq limit ${BATCH}`, [heldBefore, storedBefore, after])
      for (const row of rows) {
        if (shutdown.aborted) return
        await inboundRow(row.id).catch((error: unknown) => log.warn('channels.text_not_deleted', { inboundId: row.id, error }))
        after = row.seq
      }
      if (rows.length < BATCH) return
    }
  }

  async function inBatches(sql: string, params: unknown[]): Promise<number> {
    let total = 0
    while (!shutdown.aborted) {
      const { rowCount } = await db.query(sql, params)
      total += rowCount
      if (rowCount < BATCH) break
    }
    return total
  }

  async function filesWithoutRow(): Promise<void> {
    if (config.s3) return
    const folder = join(config.filesDir, RAW_MAIL_FOLDER)
    const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const name of names) {
      if (shutdown.aborted) return
      if (!name.endsWith('.eml')) continue
      const found = await stat(join(folder, name)).catch(() => null)
      if (!found || found.mtimeMs >= heldBefore.getTime()) continue
      const key = `${RAW_MAIL_FOLDER}/${name}`
      const removed = await db.tx(async tx => {
        await lockRawFile(tx, key)
        if ((await tx.query('select 1 from channels_inbound where raw_file_key = $1 limit 1', [key])).rowCount) return false
        await files.remove(key)
        return true
      })
      if (removed) deleted.files++
    }
  }

  await inbound()
  const unsent = await outbox.waiting<{ runId?: string | null; inboundId?: string }>([SETTLED_TOPIC, WAITING_TOPIC, NOTICE_TOPIC])
  const stillSending = unsent.flatMap(message => [message.runId, message.inboundId]).filter(id => typeof id === 'string')
  deleted.sends = await inBatches(
    `update channels_sends set payload = '{}', text_deleted_at = $1 where key in (
       select key from channels_sends where text_deleted_at is null and created_at < $2 and not (status = 'sending' and split_part(key, ':', 3) = any($3))
       order by created_at limit ${BATCH} for update skip locked)`,
    [now, storedBefore, stillSending],
  )
  deleted.strangers = await inBatches(`delete from channels_stranger_replies where address in (select address from channels_stranger_replies where replied_at < $1 limit ${BATCH} for update skip locked)`, [strangerBefore])
  deleted.messages = (await outbox.forget(NOTICE_TOPIC, storedBefore)) + (await outbox.forget(STRANGER_TOPIC, strangerBefore))
  await filesWithoutRow()
  if (Object.values(deleted).some(Boolean)) log.info('channels.text_deleted', deleted)
  return deleted
}

export function startDeleting(platform: Platform, firstCopy: Promise<void>, waitMs: number = COPY_WAIT_MS): void {
  const run = () => deleteOldText(platform).catch((error: unknown) => platform.log.warn('channels.delete_failed', { error }))
  const first = () => {
    if (!platform.shutdown.aborted) void run()
  }
  platform.every(EVERY_MS, run)
  const waited = setTimeout(first, waitMs)
  waited.unref()
  const ended = () => {
    clearTimeout(waited)
    first()
  }
  firstCopy.then(ended, ended)
}
