import { addAbortSignal, pipeline, Readable, Transform } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import type { MaxFileBytes } from '../../../../shared/index.ts'
import { HttpError, newId, parseId, whole, type AccountId, type FileId, type Platform, type Row, type Tx } from '../../platform/index.ts'
import { NOT_STARTED, extract, inTurn, needsBytes } from './extract.ts'
import { cleanName, detect, type Extracted, type FileKind, type TextLine, type TextStatus } from './text.ts'

export const MAX_FILE_BYTES: MaxFileBytes = 52_428_800
const HEAD_BYTES = 4096
const MINUTE = 60_000
const STALE_CLAIM_MS = MINUTE
const PAUSES_MS = [MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE]
const AT_ONCE = 100
export const WAITING_EVERY_MS: number = MINUTE
export const STORE_LIMITS = { ms: 20_000, answerMs: 25_000 }

export type FileSource = 'upload' | 'run' | 'channel' | 'export'

export type FileRef = {
  id: FileId
  name: string
  kind: FileKind
  size: number
  sha256: string
  text: { status: TextStatus; lineCount: number; truncated: boolean; damaged?: true }
}

export type FileMeta = FileRef & { contentType: string; source: FileSource; outside: boolean | null; createdAt: string }

export type FileText = { status: TextStatus; lines: TextLine[]; truncated: boolean; damaged?: true; reading?: true }

export type PutInput = { name: string; body: Uint8Array | Readable; source: FileSource; uploader?: AccountId; outside?: boolean | null; idempotencyKey?: string | ((sha256: string) => string) }

type FileRow = {
  id: FileId
  account_id: AccountId
  name: string
  kind: FileKind
  content_type: string
  size: string
  sha256: string
  source: FileSource
  outside: boolean | null
  text_status: Exclude<TextStatus, 'waiting'> | 'pending'
  text_tries: number
  text_next_at: Date | null
  text_claimed_at: Date | null
  text_line_count: number
  text_truncated: boolean
  text_damaged: boolean
  created_at: Date
}

const COLUMNS = 'id, account_id, name, kind, content_type, size, sha256, source, outside, text_status, text_tries, text_next_at, text_claimed_at, text_line_count, text_truncated, text_damaged, created_at'

const GONE = new Set<unknown>(['ENOENT', 'NoSuchKey'])
export const isGone = (error: unknown): boolean => error instanceof Error && 'code' in error && GONE.has(error.code)
const reasonOf = (error: unknown) => (error instanceof Error ? error.message.slice(0, 200) : 'unknown')
const failed = (error: unknown): Extracted => ({ status: 'failed', lines: [], truncated: false, reason: reasonOf(error) })

function markOf({ source, outside = null }: PutInput): boolean | null {
  if (source === 'channel') return true
  return source === 'upload' ? false : outside
}

const storeKey = (row: { account_id: AccountId; id: FileId }) => `${row.account_id}/${row.id}`

function toMeta(row: FileRow): FileMeta {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    size: Number(row.size),
    sha256: row.sha256,
    text: { status: row.text_status === 'pending' ? 'waiting' : row.text_status, lineCount: row.text_line_count, truncated: row.text_truncated, ...(row.text_damaged && { damaged: true }) },
    contentType: row.content_type,
    source: row.source,
    outside: row.outside,
    createdAt: row.created_at.toISOString(),
  }
}

export function toRef(meta: FileMeta): FileRef {
  return { id: meta.id, name: meta.name, kind: meta.kind, size: meta.size, sha256: meta.sha256, text: meta.text }
}

type CheckUpload = {
  mayUpload(tx: Tx): Promise<boolean>
  mayRead(file: FileId): Promise<boolean>
}

export type FileFunctions = {
  put(accountId: AccountId, input: PutInput, check?: CheckUpload): Promise<FileMeta>
  kept(accountId: AccountId, idempotencyKey: string, outside: boolean): Promise<FileMeta | null>
  meta(accountId: AccountId, fileId: FileId, options?: { until?: AbortSignal }): Promise<FileMeta | null>
  readyUploads(accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlyMap<FileId, FileMeta>>
  metas(tx: Tx, accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlyMap<FileId, FileMeta>>
  origins(accountId: AccountId, fileIds: readonly FileId[], options?: { tx?: Tx }): Promise<Pick<FileMeta, 'id' | 'name' | 'source' | 'outside'>[]>
  present(tx: Tx, accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlySet<FileId>>
  firstRead(accountId: AccountId, fileIds: readonly FileId[], tx?: Tx): Promise<ReadonlyMap<FileId, boolean>>
  open(accountId: AccountId, fileId: FileId): Promise<{ meta: FileMeta; stream: Readable } | null>
  text(accountId: AccountId, fileId: FileId, options?: { until?: AbortSignal }): Promise<FileText | null>
  remove(accountId: AccountId, fileId: FileId): Promise<void>
}

const LATE = Symbol('late')

async function before<T>(limit: AbortSignal | undefined, work: Promise<T>): Promise<T | typeof LATE> {
  if (!limit) return work
  const { promise: late, resolve } = Promise.withResolvers<typeof LATE>()
  const end = () => resolve(LATE)
  if (limit.aborted) end()
  limit.addEventListener('abort', end, { once: true })
  return Promise.race([work, late]).finally(() => limit.removeEventListener('abort', end))
}

async function present(tx: Tx, accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlySet<FileId>> {
  if (!fileIds.length) return new Set()
  return new Set((await tx.query<{ id: FileId }>('select id from files_files where account_id = $1 and id = any($2)', [accountId, fileIds])).rows.map(({ id }) => id))
}

export function fileStore(platform: Platform): FileFunctions & { readWaiting(): Promise<void> } {
  const { db, files, clock, log } = platform

  const one = async (sql: string, params: unknown[]) => (await db.query<FileRow & Row>(sql, params)).rows[0] ?? null

  const find = (accountId: AccountId, fileId: FileId) => one(`select ${COLUMNS} from files_files where account_id = $1 and id = $2`, [accountId, fileId])

  const waits = (row: FileRow) => row.text_next_at !== null && row.text_next_at > clock.now()

  const reading = new Map<FileId, Promise<FileRow | null>>()

  const staleBefore = () => new Date(clock.now().getTime() - STALE_CLAIM_MS)

  async function readLater(row: FileRow, reason: string): Promise<FileRow | null> {
    const pause = PAUSES_MS[row.text_tries]
    const tries = row.text_tries + 1
    const nextAt = pause === undefined ? null : new Date(clock.now().getTime() + pause)
    log.warn('files.read_later', { accountId: row.account_id, fileId: row.id, kind: row.kind, reason, tries, nextAt })
    const saved = await one(
      `update files_files set text_status = $3, text_tries = $5, text_next_at = $4, text_claimed_at = null
       where account_id = $1 and id = $2 and text_status = 'pending' returning ${COLUMNS}`,
      [row.account_id, row.id, nextAt ? 'pending' : 'unread', nextAt, tries],
    )
    return saved ?? find(row.account_id, row.id)
  }

  async function bytesOf(row: FileRow): Promise<Uint8Array> {
    const bytes = new Uint8Array(Number(row.size))
    let filled = 0
    for await (const chunk of addAbortSignal(AbortSignal.timeout(STORE_LIMITS.ms), files.open(storeKey(row))) as AsyncIterable<Uint8Array>) {
      if (filled + chunk.length > bytes.length) throw new Error('The stored file is longer than it was.')
      bytes.set(chunk, filled)
      filled += chunk.length
    }
    if (filled < bytes.length) throw new Error('The stored file is shorter than it was.')
    return bytes
  }

  async function save(row: FileRow, result: Extracted): Promise<FileRow | null> {
    if (result.status === 'failed') log.warn('files.extract_failed', { accountId: row.account_id, fileId: row.id, kind: row.kind, reason: result.reason ?? 'unknown' })
    let saved: FileRow | null
    try {
      saved = await one(
        `update files_files set text_status = $3, text_lines = $4::jsonb, text_line_count = $5, text_truncated = $6, text_damaged = $7
         where account_id = $1 and id = $2 and text_status = 'pending' returning ${COLUMNS}`,
        [row.account_id, row.id, result.status, JSON.stringify(result.lines), result.lines.length, result.truncated, result.damaged ?? false],
      )
    } catch (error) {
      return readLater(row, reasonOf(error))
    }
    return saved ?? find(row.account_id, row.id)
  }

  function claim({ account_id: accountId, id }: Pick<FileRow, 'account_id' | 'id'>): Promise<FileRow | null> {
    return one(
      `update files_files set text_claimed_at = $3 where account_id = $1 and id = $2 and text_status = 'pending' and (text_next_at is null or text_next_at <= $3)
       and (text_claimed_at is null or text_claimed_at < $4) returning ${COLUMNS}`,
      [accountId, id, clock.now(), staleBefore()],
    )
  }

  const readInTurn = (asked: Pick<FileRow, 'account_id' | 'id'>, line: 'files' | 'retries', end = Infinity): Promise<'taken' | FileRow | null> => inTurn(async keepPlace => {
    const row = performance.now() > end ? null : await claim(asked)
    if (!row) return 'taken'
    let bytes: Uint8Array = new Uint8Array(0)
    try {
      if (needsBytes(row.kind)) bytes = await bytesOf(row)
    } catch (error) {
      return isGone(error) ? save(row, failed(error)) : readLater(row, reasonOf(error))
    }
    const result = await extract(row.kind, bytes, undefined, keepPlace).then(whole).catch(failed)
    return result.reason === NOT_STARTED ? readLater(row, NOT_STARTED) : save(row, result)
  }, { line, account: asked.account_id })

  async function readText(row: FileRow): Promise<FileRow | null> {
    if (!needsBytes(row.kind)) return save(row, await extract(row.kind, new Uint8Array(0)))
    for (;;) {
      const read = await readInTurn(row, 'files')
      if (read !== 'taken') return read
      for (;;) {
        const current = await find(row.account_id, row.id)
        if (current?.text_status !== 'pending' || waits(current)) return current
        if (!current.text_claimed_at || current.text_claimed_at < staleBefore()) break
        await sleep(100)
      }
    }
  }

  function settled(row: FileRow): Promise<FileRow | null> {
    if (row.text_status !== 'pending' || waits(row)) return Promise.resolve(row)
    const joined = reading.get(row.id)
    if (joined) return joined
    const read = db.apart(() => readText(row)).finally(() => reading.delete(row.id))
    reading.set(row.id, read)
    return read
  }

  async function begun(row: FileRow): Promise<FileRow | null> {
    const read = settled(row)
    if (!needsBytes(row.kind)) return read
    read.catch((error: unknown) => log.warn('files.read_failed', { accountId: row.account_id, fileId: row.id, error }))
    return row
  }

  let isLooking = false

  async function readWaiting(): Promise<void> {
    if (isLooking) return
    isLooking = true
    try {
      const end = performance.now() + WAITING_EVERY_MS
      const { rows } = await db.query<Pick<FileRow, 'account_id' | 'id'>>(
        `select account_id, id from (
           select account_id, id, due_at, row_number() over (partition by account_id order by due_at, id) as place
           from (
             select account_id, id, text_next_at as due_at from files_files where text_status = 'pending' and text_next_at <= $1
             union all
             select account_id, id, created_at from files_files
             where text_status = 'pending' and text_next_at is null and created_at < $2 and (text_claimed_at is null or text_claimed_at < $2)
           ) waiting where id <> all($3)
         ) due order by place, due_at, id limit ${AT_ONCE}`,
        [clock.now(), staleBefore(), [...reading.keys()]],
      )
      const readInOrder = async (own: typeof rows) => {
        for (const row of own) {
          if (performance.now() > end) return
          try {
            await readInTurn(row, 'retries', end)
          } catch (error) {
            log.warn('files.read_waiting_failed', { accountId: row.account_id, fileId: row.id, error })
          }
        }
      }
      await Promise.all([...Map.groupBy(rows, row => row.account_id).values()].map(readInOrder))
    } finally {
      isLooking = false
    }
  }

  async function byKey(accountId: AccountId, key: string, mark: boolean | null, queryOne: typeof one, check: CheckUpload | undefined): Promise<FileMeta | null> {
    const row = mark === false
      ? await queryOne(`select ${COLUMNS} from files_files where account_id = $1 and idempotency_key = $2`, [accountId, key])
      : await queryOne(
        `update files_files set outside = case when $3::boolean or ($3::boolean is null and not outside) then true else outside end
         where account_id = $1 and idempotency_key = $2 returning ${COLUMNS}`,
        [accountId, key, mark],
      )
    if (row && check && !await check.mayRead(row.id)) throw new HttpError(404, 'file_not_found', 'This file does not exist.')
    const known = row && (await begun(row))
    return known && toMeta(known)
  }

  async function kept(accountId: AccountId, key: string, outside: boolean): Promise<FileMeta | null> {
    const row = await one(`select ${COLUMNS} from files_files where account_id = $1 and idempotency_key = $2 and outside = $3`, [accountId, key, outside])
    return row && toMeta(row)
  }

  async function put(accountId: AccountId, input: PutInput, check?: CheckUpload): Promise<FileMeta> {
    const queryOne: typeof one = async (sql, params) => {
      if (!check) return one(sql, params)
      return db.tx(async tx => {
        if (!await check.mayUpload(tx)) throw new HttpError(404, 'not_found', 'Nothing is here.')
        return (await tx.query<FileRow & Row>(sql, params)).rows[0] ?? null
      })
    }
    const given = input.idempotencyKey
    let key = typeof given === 'function' ? undefined : given
    if (key !== undefined && (key.length === 0 || key.length > 200)) throw new HttpError(400, 'idempotency_key_invalid', 'The idempotency key must be 1 to 200 characters.')
    if (key !== undefined) {
      const first = await byKey(accountId, key, markOf(input), queryOne, check)
      if (first) {
        if (input.body instanceof Readable) input.body.resume()
        return first
      }
    }
    const name = cleanName(input.name)
    const id = newId('file')
    const target = storeKey({ account_id: accountId, id })
    let head: Uint8Array = Buffer.alloc(0)
    let stored
    if (input.body instanceof Readable) {
      let headBuf = Buffer.alloc(0)
      let size = 0
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length
          if (size > MAX_FILE_BYTES) return done(new HttpError(413, 'file_too_large', 'The file is larger than 50 MB.'))
          if (headBuf.length < HEAD_BYTES) headBuf = Buffer.concat([headBuf, chunk.subarray(0, HEAD_BYTES - headBuf.length)])
          done(null, chunk)
        },
      })
      stored = await files.put(target, pipeline(input.body, limit, () => {}))
      head = headBuf
    } else {
      if (input.body.byteLength > MAX_FILE_BYTES) throw new HttpError(413, 'file_too_large', 'The file is larger than 50 MB.')
      const raw = Buffer.from(input.body.buffer, input.body.byteOffset, input.body.byteLength)
      head = raw.subarray(0, HEAD_BYTES)
      stored = await files.put(target, raw)
    }
    if (typeof given === 'function') key = given(stored.sha256)
    const refuse = async (status: number, code: string, message: string): Promise<never> => {
      await files.remove(target)
      throw new HttpError(status, code, message)
    }
    if (input.source === 'upload' && stored.size === 0) await refuse(400, 'file_empty', 'The file is empty.')
    const { kind, contentType } = detect(head, name)
    if (input.source === 'upload' && kind === 'other') await refuse(415, 'file_type_unsupported', 'Legan takes Word, PowerPoint, Excel, PDF, text, Markdown, CSV, image and video files.')
    const row = await queryOne(
      `insert into files_files (id, account_id, name, kind, content_type, size, sha256, source, outside, idempotency_key, created_at, uploader, ever_held)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, false)
       on conflict (account_id, idempotency_key) do nothing returning ${COLUMNS}`,
      [id, accountId, name, kind, contentType, stored.size, stored.sha256, input.source, markOf(input), key ?? null, clock.now(), input.uploader ?? null],
    ).catch(async (error: unknown) => {
      if (error instanceof HttpError && error.code === 'not_found') await files.remove(target)
      throw error
    })
    if (!row) {
      await files.remove(target)
      const first = key === undefined ? null : await byKey(accountId, key, markOf(input), queryOne, check)
      if (!first) throw new Error('A file with this idempotency key vanished')
      return first
    }
    return toMeta((await begun(row)) ?? row)
  }

  async function meta(accountId: AccountId, fileId: FileId, { until }: { until?: AbortSignal } = {}): Promise<FileMeta | null> {
    const id = parseId('file', fileId)
    const row = id ? await find(accountId, id) : null
    const read = row && until ? await before(until, settled(row)) : row
    const latest = read === LATE ? row : read
    return latest && toMeta(latest)
  }

  async function readyUploads(accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlyMap<FileId, FileMeta>> {
    const ids = [...new Set(fileIds)].filter(id => parseId('file', id))
    if (!ids.length) return new Map()
    const { rows } = await db.query<FileRow>(`select ${COLUMNS} from files_files where account_id = $1 and id = any($2) and source = 'upload' and text_status <> 'pending'`, [accountId, ids])
    return new Map(rows.map(row => [row.id, toMeta(row)]))
  }

  async function metas(tx: Tx, accountId: AccountId, fileIds: readonly FileId[]): Promise<ReadonlyMap<FileId, FileMeta>> {
    if (!fileIds.length) return new Map()
    const { rows } = await tx.query<FileRow>(`select ${COLUMNS} from files_files where account_id = $1 and id = any($2)`, [accountId, fileIds])
    return new Map(rows.map(row => [row.id, toMeta(row)]))
  }

  async function origins(accountId: AccountId, fileIds: readonly FileId[], { tx }: { tx?: Tx } = {}): Promise<Pick<FileMeta, 'id' | 'name' | 'source' | 'outside'>[]> {
    if (!fileIds.length) return []
    return (await (tx ?? db).query<Pick<FileRow, 'id' | 'name' | 'source' | 'outside'>>(`select id, name, source, outside from files_files where account_id = $1 and id = any($2)${tx ? ' for share' : ''}`, [accountId, fileIds])).rows
  }

  async function firstRead(accountId: AccountId, fileIds: readonly FileId[], tx?: Tx): Promise<ReadonlyMap<FileId, boolean>> {
    if (!fileIds.length) return new Map()
    const { rows } = await (tx ?? db).query<{ id: FileId; first: boolean }>("select id, text_status = 'pending' and text_tries = 0 as first from files_files where account_id = $1 and id = any($2) and text_status in ('pending', 'unread')", [accountId, fileIds])
    return new Map(rows.map(({ id, first }) => [id, first]))
  }

  async function open(accountId: AccountId, fileId: FileId): Promise<{ meta: FileMeta; stream: Readable } | null> {
    const found = await meta(accountId, fileId)
    return found ? { meta: found, stream: files.open(`${accountId}/${found.id}`) } : null
  }

  async function text(accountId: AccountId, fileId: FileId, { until }: { until?: AbortSignal } = {}): Promise<FileText | null> {
    const id = parseId('file', fileId)
    const row = id ? await find(accountId, id) : null
    const read = row && (await before(until, settled(row)))
    if (read === LATE) return { status: 'waiting', lines: [], truncated: false, reading: true }
    if (!read) return null
    const { status, truncated, damaged } = toMeta(read).text
    const { rows } = await db.query<{ text_lines: TextLine[] }>(`select text_lines from files_files where account_id = $1 and id = $2`, [accountId, read.id])
    return { status, lines: rows[0]?.text_lines ?? [], truncated, ...(damaged && { damaged }) }
  }

  async function remove(accountId: AccountId, fileId: FileId): Promise<void> {
    const gone = await db.query(`delete from files_files where account_id = $1 and id = $2`, [accountId, fileId])
    if (gone.rowCount) await files.remove(`${accountId}/${fileId}`)
  }

  return { put, kept, meta, readyUploads, metas, origins, present, firstRead, open, text, remove, readWaiting }
}
