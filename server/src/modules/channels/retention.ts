import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Platform } from '../../platform/index.ts'
import { STRANGER_TOPIC } from './email/stranger.ts'
import { clearInboundBatch, removeRawFile } from './forget.ts'
import { HELD_DAYS, STORED_DAYS, STRANGER_ADDRESS_DAYS } from './limits.ts'
import { NOTICE_TOPIC } from './process.ts'
import { RAW_FILE_TOPIC, RAW_MAIL_FOLDER, SETTLED_TOPIC, WAITING_TOPIC, type RawFile } from './store.ts'

const DAY_MS = 24 * 60 * 60_000
const EVERY_MS = 60 * 60_000
const COPY_WAIT_MS = 60_000
const BATCH = 100

const EXPIRED = "text_deleted_at is null and received_at < $1 and (received_at < $2 or status = 'held') and status <> 'accepted'"

export type Deleted = { inbound: number; sends: number; strangers: number; messages: number; files: number }

export async function deleteOldText(platform: Platform): Promise<Deleted> {
  const { db, clock, log, outbox, config, shutdown } = platform
  const now = clock.now()
  const heldBefore = new Date(now.getTime() - HELD_DAYS * DAY_MS)
  const storedBefore = new Date(now.getTime() - STORED_DAYS * DAY_MS)
  const strangerBefore = new Date(now.getTime() - STRANGER_ADDRESS_DAYS * DAY_MS)
  const deleted: Deleted = { inbound: 0, sends: 0, strangers: 0, messages: 0, files: 0 }
  const leaving = new Set<string>()

  async function inbound(): Promise<void> {
    let after = '0'
    let batch: { id: string; seq: string }[] = []

    async function clear(inboundId?: string): Promise<void> {
      const where = inboundId === undefined ? `seq > $3 order by seq limit ${BATCH}` : 'id = $3'
      const removed = await db.tx(async tx => {
        const { rows } = await tx.query<{ id: string; seq: string; raw_file_key: string | null }>(
          `select id, seq, raw_file_key from channels_inbound where ${EXPIRED} and ${where} for update skip locked`,
          [heldBefore, storedBefore, inboundId ?? after],
        )
        if (inboundId === undefined) batch = rows
        const { files } = await clearInboundBatch(tx, outbox, rows, now, { mark: true })
        return { count: rows.length, files }
      })
      deleted.inbound += removed.count
      for (const file of removed.files) leaving.add(file)
      deleted.files = leaving.size
    }

    while (!shutdown.aborted) {
      batch = []
      try {
        await clear()
      } catch (batchError) {
        if (!batch.length) {
          log.warn('channels.text_not_deleted', { error: batchError })
          return
        }
        for (const { id } of batch) {
          if (shutdown.aborted) return
          await clear(id).catch((error: unknown) => log.warn('channels.text_not_deleted', { inboundId: id, error }))
        }
      }
      if (batch.length < BATCH) return
      after = batch.at(-1)!.seq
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
    for (const { key } of await outbox.waiting<RawFile>([RAW_FILE_TOPIC])) leaving.add(key)
    for (const name of names) {
      if (shutdown.aborted) return
      if (!name.endsWith('.eml')) continue
      const found = await stat(join(folder, name)).catch(() => null)
      if (!found || found.mtimeMs >= heldBefore.getTime()) continue
      const key = `${RAW_MAIL_FOLDER}/${name}`
      if (!leaving.has(key) && (await removeRawFile(platform, { key }))) deleted.files++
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
