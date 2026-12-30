import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { Busboy, type BusboyInstance } from '@fastify/busboy'
import type { Context, Hono } from 'hono'
import { HttpError, parseId, takesUpTo, type AccountId, type Env, type FileId } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { MAX_FILE_BYTES, STORE_LIMITS, toRef, type FileFunctions, type FileMeta, type FileRef } from './store.ts'
import { asciiName } from './text.ts'

type Readers = Pick<IdentityHandle, 'membershipIn' | 'requireReader'>
type Reader = Awaited<ReturnType<Readers['requireReader']>>

type Opens = (reader: Reader, file: FileId) => Promise<boolean>

const MULTIPART_OVERHEAD = 64 * 1024

const TOO_LARGE = 'The file is larger than 50 MB.'
const tooLarge = () => new HttpError(413, 'file_too_large', TOO_LARGE)
const invalid = () => new HttpError(400, 'multipart_invalid', 'The upload is not valid multipart/form-data.')
const keyInvalid = () => new HttpError(400, 'idempotency_key_invalid', 'The idempotency key must be 1 to 200 characters.')
const notFound = () => new HttpError(404, 'file_not_found', 'This file does not exist.')

function disposition(name: string): string {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${asciiName(name)}"; filename*=UTF-8''${encoded}`
}

function receive(c: Context<Env>, reader: Reader, store: FileFunctions, people: Readers, opens: Opens): Promise<FileRef> {
  const { workspace: accountId, person: uploader } = reader
  const type = c.req.header('content-type') ?? ''
  if (!/^multipart\/form-data\s*;/i.test(type)) throw new HttpError(415, 'multipart_required', 'Send the file as multipart/form-data.')
  const given = c.req.header('idempotency-key')
  if (given !== undefined && (given.length === 0 || given.length > 200)) throw keyInvalid()
  const idempotencyKey = given === undefined ? undefined : `upload:${createHash('sha256').update(uploader === accountId ? given : `${uploader}\0${given}`).digest('hex')}`
  const body = c.req.raw.body
  if (!body) throw new HttpError(400, 'file_missing', 'Attach one file.')

  return new Promise<FileRef>(resolve => {
    const input = Readable.fromWeb(body as WebReadableStream<Uint8Array>)
    let parser: BusboyInstance
    try {
      parser = new Busboy({ headers: { 'content-type': type }, defCharset: 'utf8', limits: { files: 1, fileSize: MAX_FILE_BYTES, fields: 20, fieldSize: 4096, parts: 40 } })
    } catch {
      throw invalid()
    }
    let file: Readable | null = null
    let upload: Promise<FileMeta> | null = null
    let extra = false
    let failed = false
    const refuse = async (reason: Error): Promise<never> => {
      const meta = await upload?.catch(() => null)
      if (meta && idempotencyKey === undefined) await store.remove(accountId, meta.id)
      throw reason
    }
    const fail = (error: Error) => {
      if (failed) return
      failed = true
      input.unpipe(parser)
      input.destroy()
      file?.destroy(error)
      resolve(refuse(error))
    }
    parser.on('file', (_field, stream, filename) => {
      if (upload) {
        stream.resume()
        return
      }
      file = stream
      stream.on('error', fail)
      stream.on('limit', () => fail(tooLarge()))
      upload = store.put(accountId, { name: filename ?? '', body: stream, source: 'upload', uploader, ...(idempotencyKey === undefined ? {} : { idempotencyKey }) }, {
        async mayUpload(tx) {
          const member = await people.membershipIn(tx, reader, { forUpload: true })
          return !!member && member.role !== 'Guest'
        },
        mayRead: id => opens(reader, id),
      })
      upload.catch(fail)
    })
    parser.on('filesLimit', () => {
      extra = true
    })
    parser.on('error', () => fail(invalid()))
    parser.on('finish', () => {
      if (!upload) return fail(new HttpError(400, 'file_missing', 'Attach one file.'))
      upload.then(meta => (extra ? fail(new HttpError(400, 'too_many_files', 'Send one file per upload.')) : resolve(toRef(meta))), fail)
    })
    input.on('error', error => fail(error instanceof HttpError ? error : invalid()))
    input.pipe(parser)
  })
}

export function fileRoutes(
  app: Hono<Env>,
  store: FileFunctions,
  people: Readers,
  opens: Opens,
): void {
  app.post('/files', takesUpTo(MAX_FILE_BYTES + MULTIPART_OVERHEAD, TOO_LARGE, 'file_too_large'), async c => {
    const reader = await people.requireReader(c)
    return c.json(await receive(c, reader, store, people, opens), 201)
  })

  readingRoutes(app, store, '/files/:id', async (c, file) => {
    const reader = await people.requireReader(c)
    return file && await opens(reader, file) ? reader.workspace : null
  })
}

export function readingRoutes(app: Hono<Env>, store: FileFunctions, path: string, holderOf: (c: Context<Env>, file: FileId | null) => Promise<AccountId | null>) {
  const file = async (c: Context<Env>) => {
    const id = parseId('file', c.req.param('id'))
    const accountId = await holderOf(c, id)
    if (!id || !accountId) throw notFound()
    return { accountId, id }
  }
  app.get(path, async c => {
    const { accountId, id } = await file(c)
    const opened = await store.open(accountId, id)
    if (!opened) throw notFound()
    const { meta, stream } = opened
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
      headers: {
        'content-type': meta.contentType,
        'content-length': String(meta.size),
        'content-disposition': disposition(meta.name),
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        'cache-control': 'private, no-store',
      },
    })
  })

  app.get(path + '/text', async c => {
    const { accountId, id } = await file(c)
    const text = await store.text(accountId, id, { until: AbortSignal.timeout(STORE_LIMITS.answerMs) })
    if (!text) throw notFound()
    return c.json(text)
  })
}
