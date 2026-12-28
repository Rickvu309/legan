import { createHash, createHmac } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Secret } from './config.ts'

export type StoredFile = { size: number; sha256: string }

export type FileStore = {
  put(key: string, body: Uint8Array | Readable): Promise<StoredFile>
  open(key: string): Readable
  remove(key: string): Promise<void>
  removeFolder(key: string): Promise<void>
  writing?: ReadonlySet<string>
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]*(\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/

export function diskFileStore(root: string): FileStore {
  const base = resolve(root)
  const writing = new Set<string>()
  const path = (key: string) => {
    const full = join(base, key)
    if (!KEY.test(key) || !full.startsWith(base + sep)) throw new Error(`Invalid file key ${JSON.stringify(key)}`)
    return full
  }
  return {
    writing,
    async put(key, body) {
      const target = path(key)
      await mkdir(dirname(target), { recursive: true })
      const partial = `${target}.partial-${process.pid}-${Date.now()}`
      const hash = createHash('sha256')
      let size = 0
      const count = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk)
          size += chunk.length
          done(null, chunk)
        },
      })
      writing.add(partial)
      try {
        await pipeline(body instanceof Readable ? body : Readable.from([body]), count, createWriteStream(partial))
        await rename(partial, target)
      } catch (error) {
        await rm(partial, { force: true })
        throw error
      } finally {
        writing.delete(partial)
      }
      return { size, sha256: hash.digest('hex') }
    },
    open: key => createReadStream(path(key)),
    remove: key => rm(path(key), { force: true }),
    removeFolder: key => rm(path(key), { recursive: true, force: true }),
  }
}

export type S3Options = {
  endpoint: string
  bucket: string
  accessKeyId: Secret<string>
  secretAccessKey: Secret<string>
  region: string
  now?: () => Date
  tmpDir?: string
}

export type SignInput = {
  method: string
  url: URL
  headers: Record<string, string>
  payloadHash: string
  accessKeyId: string
  secretAccessKey: string
  region: string
  service: string
  now: Date
}

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

const hmac = (key: Buffer | string, value: string) => createHmac('sha256', key).update(value).digest()
const hex = (value: string) => createHash('sha256').update(value).digest('hex')
const rfc3986 = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)

export function signV4(input: SignInput): Record<string, string> {
  const stamp = input.now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const day = stamp.slice(0, 8)
  const headers: Record<string, string> = { ...input.headers, host: input.url.host, 'x-amz-content-sha256': input.payloadHash, 'x-amz-date': stamp }
  const names = Object.keys(headers)
    .map(name => name.toLowerCase())
    .toSorted()
  const lower = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value.trim().replace(/\s+/g, ' ')]))
  const signed = names.join(';')
  const query = [...input.url.searchParams]
    .map(([name, value]) => `${rfc3986(name)}=${rfc3986(value)}`)
    .toSorted()
    .join('&')
  const path = input.url.pathname
    .split('/')
    .map(segment => rfc3986(decodeURIComponent(segment)))
    .join('/')
  const canonical = [input.method, path, query, names.map(name => `${name}:${lower[name]}\n`).join(''), signed, input.payloadHash].join('\n')
  const scope = `${day}/${input.region}/${input.service}/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, hex(canonical)].join('\n')
  const key = hmac(hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), input.service), 'aws4_request')
  const signature = createHmac('sha256', key).update(toSign).digest('hex')
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}` }
}

export class S3Error extends Error {
  readonly status: number
  readonly code: string
  constructor(method: string, status: number, code: string) {
    super(`S3 ${method} answered ${status} ${code}`)
    this.name = 'S3Error'
    this.status = status
    this.code = code
  }
}

async function s3Error(method: string, res: Response): Promise<S3Error> {
  const text = await res.text().catch(() => '')
  return new S3Error(method, res.status, /<Code>([^<]{1,100})<\/Code>/.exec(text)?.[1] ?? res.statusText)
}

export function s3FileStore(options: S3Options): FileStore {
  const now = options.now ?? (() => new Date())
  const base = options.endpoint.replace(/\/+$/, '')
  const objectUrl = (key: string) => {
    if (!KEY.test(key)) throw new Error(`Invalid file key ${JSON.stringify(key)}`)
    return new URL(`${base}/${rfc3986(options.bucket)}/${key.split('/').map(rfc3986).join('/')}`)
  }
  const send = (method: string, key: string, init: { payloadHash?: string; headers?: Record<string, string>; body?: ReadableStream<Uint8Array>; timeoutMs: number; stopped?: AbortSignal }) => {
    const url = objectUrl(key)
    const headers = signV4({
      method,
      url,
      headers: init.headers ?? {},
      payloadHash: init.payloadHash ?? EMPTY_SHA256,
      accessKeyId: options.accessKeyId.reveal(),
      secretAccessKey: options.secretAccessKey.reveal(),
      region: options.region,
      service: 's3',
      now: now(),
    })
    delete headers['host']
    return fetch(url, { method, headers, signal: AbortSignal.any([AbortSignal.timeout(init.timeoutMs), ...(init.stopped ? [init.stopped] : [])]), ...(init.body ? { body: init.body, duplex: 'half' } : {}) } as RequestInit)
  }
  return {
    async put(key, body) {
      objectUrl(key)
      const dir = await mkdtemp(join(options.tmpDir ?? tmpdir(), 'legan-s3-'))
      const spool = join(dir, 'body')
      try {
        const hash = createHash('sha256')
        let size = 0
        const count = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            hash.update(chunk)
            size += chunk.length
            done(null, chunk)
          },
        })
        await pipeline(body instanceof Readable ? body : Readable.from([body]), count, createWriteStream(spool))
        const sha256 = hash.digest('hex')
        const res = await send('PUT', key, {
          payloadHash: sha256,
          headers: { 'content-length': String(size), 'content-type': 'application/octet-stream' },
          body: Readable.toWeb(createReadStream(spool)) as ReadableStream<Uint8Array>,
          timeoutMs: 300_000,
        })
        if (!res.ok) throw await s3Error('PUT', res)
        await res.body?.cancel()
        return { size, sha256 }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
    open(key) {
      objectUrl(key)
      const stopped = new AbortController()
      let parts: AsyncIterator<Uint8Array> | undefined
      const begin = async () => {
        const res = await send('GET', key, { timeoutMs: 300_000, stopped: stopped.signal })
        if (!res.ok || !res.body) throw await s3Error('GET', res)
        return res.body[Symbol.asyncIterator]()
      }
      return new Readable({
        async read() {
          try {
            parts ??= await begin()
            const { done, value } = await parts.next()
            this.push(done ? null : value)
          } catch (error) {
            this.destroy(error as Error)
          }
        },
        destroy(error, done) {
          stopped.abort()
          done(error)
        },
      })
    },
    async removeFolder() {
      throw new Error('This store cannot remove a folder.')
    },
    async remove(key) {
      const res = await send('DELETE', key, { timeoutMs: 30_000 })
      if (!res.ok && res.status !== 404) throw await s3Error('DELETE', res)
      await res.body?.cancel()
    },
  }
}
