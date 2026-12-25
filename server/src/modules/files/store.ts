import { buffer } from 'node:stream/consumers'
import { pipeline, Readable, Transform } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { HttpError, newId, parseId, type AccountId, type FileId, type Platform, type Row } from '../../platform/index.ts'
import { EXTRACT_LIMITS, extract, needsBytes } from './extract.ts'
import { cleanName, detect, type FileKind, type TextLine, type TextStatus } from './text.ts'

export const MAX_FILE_BYTES: number = 50 * 1024 * 1024
const HEAD_BYTES = 4096
const STALE_CLAIM_MS = 2 * 60_000

export type FileSource = 'upload' | 'run' | 'channel' | 'export'

export type FileRef = {
  id: FileId
  name: string
  kind: FileKind
  size: number
  sha256: string
  text: { status: TextStatus; lineCount: number; truncated: boolean }
}

export type FileMeta = FileRef & { contentType: string; source: FileSource; outside: boolean | null; createdAt: string }

export type FileText = { status: TextStatus; lines: TextLine[]; truncated: boolean }

export type PutInput = { name: string; body: Uint8Array | Readable; source: FileSource; outside?: boolean | null; idempotencyKey?: string; contentKey?: (sha256: string) => string; listed?: (sha256: string) => Promise<FileId | undefined> }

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
  text_status: TextStatus | 'pending'
  text_line_count: number
  text_truncated: boolean
  created_at: Date
}

const COLUMNS = 'id, account_id, name, kind, content_type, size, sha256, source, outside, text_status, text_line_count, text_truncated, created_at'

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
    text: { status: row.text_status === 'pending' ? 'failed' : row.text_status, lineCount: row.text_line_count, truncated: row.text_truncated },
    contentType: row.content_type,
    source: row.source,
    outside: row.outside,
    createdAt: row.created_at.toISOString(),
  }
}

export function toRef(meta: FileMeta): FileRef {
  return { id: meta.id, name: meta.name, kind: meta.kind, size: meta.size, sha256: meta.sha256, text: meta.text }
}

export type StoredFile = FileMeta & { isNew: boolean }

export type FileFunctions = {
  put(accountId: AccountId, input: PutInput): Promise<StoredFile>
  meta(accountId: AccountId, fileId: FileId): Promise<FileMeta | null>
  origins(accountId: AccountId, fileIds: readonly FileId[]): Promise<Pick<FileMeta, 'id' | 'name' | 'source' | 'outside'>[]>
  open(accountId: AccountId, fileId: FileId): Promise<{ meta: FileMeta; stream: Readable } | null>
  text(accountId: AccountId, fileId: FileId): Promise<FileText | null>
  remove(accountId: AccountId, fileId: FileId): Promise<void>
}

export function fileStore(platform: Platform): FileFunctions {
  const { db, files, clock, log } = platform

  const one = async (sql: string, params: unknown[]) => (await db.query<FileRow & Row>(sql, params)).rows[0] ?? null

  const find = (accountId: AccountId, fileId: FileId) => one(`select ${COLUMNS} from files_files where account_id = $1 and id = $2`, [accountId, fileId])

  async function extractAndSave(row: FileRow, localBytes?: Uint8Array): Promise<FileRow> {
    let result
    try {
      const bytes = !needsBytes(row.kind) ? new Uint8Array(0) : localBytes ?? (await buffer(files.open(storeKey(row))))
      result = await extract(row.kind, bytes)
    } catch (error) {
      result = { status: 'failed' as const, lines: [], truncated: false, reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }
    }
    if (result.status === 'failed') log.warn('files.extract_failed', { accountId: row.account_id, fileId: row.id, kind: row.kind, reason: result.reason ?? 'unknown' })
    const saved = await one(
      `update files_files set text_status = $3, text_lines = $4::jsonb, text_line_count = $5, text_truncated = $6
       where account_id = $1 and id = $2 and text_status = 'pending' returning ${COLUMNS}`,
      [row.account_id, row.id, result.status, JSON.stringify(result.lines), result.lines.length, result.truncated],
    )
    return saved ?? (await find(row.account_id, row.id)) ?? row
  }

  async function settled(row: FileRow): Promise<FileRow> {
    if (row.text_status !== 'pending') return row
    const deadline = Date.now() + EXTRACT_LIMITS.ms * 2
    for (let current: FileRow | null = row; current; current = await find(row.account_id, row.id)) {
      if (current.text_status !== 'pending') return current
      const now = clock.now()
      const claimed = await one(
        `update files_files set text_claimed_at = $3 where account_id = $1 and id = $2 and text_status = 'pending'
         and (text_claimed_at is null or text_claimed_at < $4 or $5) returning ${COLUMNS}`,
        [row.account_id, row.id, now, new Date(now.getTime() - STALE_CLAIM_MS), Date.now() > deadline],
      )
      if (claimed) return extractAndSave(claimed)
      await sleep(100)
    }
    throw new Error(`File ${row.id} disappeared while its text was read`)
  }

  async function byKey(accountId: AccountId, key: string, mark: boolean | null, same: Pick<FileRow, 'sha256' | 'source'> | null = null, read: (row: FileRow) => Promise<FileRow> = settled): Promise<StoredFile | null> {
    const row = await one(
      `update files_files set outside = case when $3::boolean or ($3::boolean is null and not outside) then true else outside end
       where account_id = $1 and idempotency_key = $2 and ($4::text is null or (sha256 = $4 and source = $5)) returning ${COLUMNS}`,
      [accountId, key, mark, same?.sha256 ?? null, same?.source ?? null],
    )
    return row ? { ...toMeta(await read(row)), isNew: false } : null
  }

  async function put(accountId: AccountId, input: PutInput): Promise<StoredFile> {
    const key = input.idempotencyKey
    if (key !== undefined && (key.length === 0 || key.length > 200)) throw new HttpError(400, 'idempotency_key_invalid', 'The idempotency key must be 1 to 200 characters.')
    if (key !== undefined) {
      const first = await byKey(accountId, key, markOf(input))
      if (first) {
        if (input.body instanceof Readable) input.body.resume()
        return first
      }
    }
    const name = cleanName(input.name)
    const id = newId('file')
    const target = storeKey({ account_id: accountId, id })
    let head: Uint8Array = Buffer.alloc(0)
    let localBytes: Uint8Array | undefined
    let stored
    if (input.body instanceof Readable) {
      let headBuf = Buffer.alloc(0)
      let size = 0
      let chunks: Buffer[] | null = []
      let decided = false
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length
          if (size > MAX_FILE_BYTES) {
            chunks = null
            return done(new HttpError(413, 'file_too_large', 'The file is larger than 50 MB.'))
          }
          if (headBuf.length < HEAD_BYTES) {
            headBuf = Buffer.concat([headBuf, chunk.subarray(0, HEAD_BYTES - headBuf.length)])
            if (headBuf.length >= HEAD_BYTES && !decided) {
              decided = true
              if (!needsBytes(detect(headBuf, name).kind)) chunks = null
            }
          }
          if (chunks) chunks.push(chunk)
          done(null, chunk)
        },
      })
      stored = await files.put(target, pipeline(input.body, limit, () => {}))
      head = headBuf
      if (chunks) localBytes = Buffer.concat(chunks)
    } else {
      if (input.body.byteLength > MAX_FILE_BYTES) throw new HttpError(413, 'file_too_large', 'The file is larger than 50 MB.')
      const raw = Buffer.from(input.body.buffer, input.body.byteOffset, input.body.byteLength)
      head = raw.subarray(0, HEAD_BYTES)
      localBytes = raw
      stored = await files.put(target, raw)
    }
    const refuse = async (status: number, code: string, message: string): Promise<never> => {
      await files.remove(target)
      throw new HttpError(status, code, message)
    }
    if (input.source === 'upload' && stored.size === 0) await refuse(400, 'file_empty', 'The file is empty.')
    const { kind, contentType } = detect(head, name)
    if (input.source === 'upload' && kind === 'other') await refuse(415, 'file_type_unsupported', 'Legan takes Word, PowerPoint, Excel, PDF, text, Markdown, CSV, image and video files.')
    const rowKey = key ?? input.contentKey?.(stored.sha256)
    const read = (row: FileRow) => (row.text_status === 'pending' ? extractAndSave(row, localBytes) : Promise.resolve(row))
    let hasNoRow = true
    try {
      const listedId = await input.listed?.(stored.sha256)
      const listed = listedId ? await find(accountId, listedId) : null
      if (listed?.sha256 === stored.sha256) return { ...toMeta(await read(listed)), isNew: false }
      for (let tries = 0; tries < 3; tries++) {
        hasNoRow = false
        const isKeyTaken = key === undefined && tries === 2
        const row = await one(
          `insert into files_files (id, account_id, name, kind, content_type, size, sha256, source, outside, idempotency_key, text_claimed_at, created_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
           on conflict (account_id, idempotency_key) do nothing returning ${COLUMNS}`,
          [id, accountId, name, kind, contentType, stored.size, stored.sha256, input.source, markOf(input), isKeyTaken ? null : rowKey ?? null, clock.now()],
        )
        if (row) return { ...toMeta(await read(row)), isNew: true }
        hasNoRow = true
        const first = rowKey === undefined ? null : await (key === undefined ? byKey(accountId, rowKey, markOf(input), { sha256: stored.sha256, source: input.source }, read) : byKey(accountId, rowKey, markOf(input)))
        if (first) return first
      }
      throw new Error('A file with this idempotency key vanished')
    } finally {
      if (hasNoRow) await files.remove(target)
    }
  }

  async function meta(accountId: AccountId, fileId: FileId): Promise<FileMeta | null> {
    const id = parseId('file', fileId)
    const row = id ? await find(accountId, id) : null
    return row ? toMeta(await settled(row)) : null
  }

  async function origins(accountId: AccountId, fileIds: readonly FileId[]): Promise<Pick<FileMeta, 'id' | 'name' | 'source' | 'outside'>[]> {
    if (!fileIds.length) return []
    return (await db.query<Pick<FileRow, 'id' | 'name' | 'source' | 'outside'>>('select id, name, source, outside from files_files where account_id = $1 and id = any($2)', [accountId, fileIds])).rows
  }

  async function open(accountId: AccountId, fileId: FileId): Promise<{ meta: FileMeta; stream: Readable } | null> {
    const found = await meta(accountId, fileId)
    return found ? { meta: found, stream: files.open(`${accountId}/${found.id}`) } : null
  }

  async function text(accountId: AccountId, fileId: FileId): Promise<FileText | null> {
    const found = await meta(accountId, fileId)
    if (!found) return null
    const row = await db.query<{ text_lines: TextLine[] }>(`select text_lines from files_files where account_id = $1 and id = $2`, [accountId, found.id])
    return { status: found.text.status, lines: row.rows[0]?.text_lines ?? [], truncated: found.text.truncated }
  }

  async function remove(accountId: AccountId, fileId: FileId): Promise<void> {
    const gone = await db.query(`delete from files_files where account_id = $1 and id = $2`, [accountId, fileId])
    if (gone.rowCount) await files.remove(`${accountId}/${fileId}`)
  }

  return { put, meta, origins, open, text, remove }
}
