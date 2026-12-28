import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { after, describe, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { loadConfig, Secret } from './config.ts'
import { diskFileStore, s3FileStore, signV4, type FileStore } from './files.ts'

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function contract(name: string, make: () => { store: FileStore; prefix: string }) {
  describe(`FileStore contract: ${name}`, () => {
    const { store, prefix } = make()
    const key = (leaf: string) => `${prefix}${leaf}`
    const written: string[] = []
    after(async () => {
      for (const k of written) await store.remove(k)
    })
    const put = async (leaf: string, body: Uint8Array | Readable) => {
      written.push(key(leaf))
      return store.put(key(leaf), body)
    }

    test('put returns the true size and SHA-256, and open gives the same bytes', async () => {
      const bytes = Buffer.from('Hợp đồng thuê nhà\n'.repeat(100))
      assert.deepEqual(await put('acct_1/file_bytes', bytes), { size: bytes.length, sha256: sha(bytes) })
      assert.deepEqual(await buffer(store.open(key('acct_1/file_bytes'))), bytes)
    })

    test('a stream body is stored whole', async () => {
      const chunks = [randomBytes(70_000), randomBytes(3), randomBytes(200_000)]
      const all = Buffer.concat(chunks)
      assert.deepEqual(await put('acct_1/file_stream', Readable.from(chunks)), { size: all.length, sha256: sha(all) })
      assert.equal(sha(await buffer(store.open(key('acct_1/file_stream')))), sha(all))
    })

    test('an empty file is stored', async () => {
      assert.deepEqual(await put('acct_1/file_empty', new Uint8Array()), { size: 0, sha256: sha(new Uint8Array()) })
      assert.equal((await buffer(store.open(key('acct_1/file_empty')))).length, 0)
    })

    test('a second put to a key replaces the first', async () => {
      await put('acct_1/file_twice', Buffer.from('một'))
      await put('acct_1/file_twice', Buffer.from('hai'))
      assert.equal((await buffer(store.open(key('acct_1/file_twice')))).toString(), 'hai')
    })

    test('remove deletes, opening a missing key fails, and removing twice is fine', async () => {
      await put('acct_1/file_gone', Buffer.from('x'))
      await store.remove(key('acct_1/file_gone'))
      await store.remove(key('acct_1/file_gone'))
      await assert.rejects(buffer(store.open(key('acct_1/file_gone'))))
      await assert.rejects(buffer(store.open(key('acct_1/file_never'))))
    })

    test('a source that fails leaves nothing behind', async () => {
      const failing = new Readable({
        read() {
          this.destroy(new Error('source broke'))
        },
      })
      await assert.rejects(put('acct_1/file_broken', failing), /source broke/)
      await assert.rejects(buffer(store.open(key('acct_1/file_broken'))))
    })

    test('keys that could escape are refused', async () => {
      for (const bad of ['../x', '/abs', 'a//b', 'a/../b', 'a b', '']) {
        await assert.rejects(async () => store.put(bad, Buffer.from('x')), /Invalid file key/, bad)
      }
    })

    test('a 50 MB stream is stored and read back', async () => {
      const block = randomBytes(1024 * 1024)
      const hash = createHash('sha256')
      for (let i = 0; i < 50; i++) hash.update(block)
      const want = hash.digest('hex')
      const result = await put('acct_1/file_large', Readable.from(Array.from({ length: 50 }, () => block)))
      assert.deepEqual(result, { size: 50 * 1024 * 1024, sha256: want })
      const read = createHash('sha256')
      for await (const chunk of store.open(key('acct_1/file_large'))) read.update(chunk as Buffer)
      assert.equal(read.digest('hex'), want)
    })
  })
}

const diskRoot = mkdtempSync(join(tmpdir(), 'legan-contract-'))
after(() => rmSync(diskRoot, { recursive: true, force: true }))
contract('disk', () => ({ store: diskFileStore(diskRoot), prefix: '' }))

test('the disk store names the file it is writing until it is saved or has failed', async () => {
  const store = diskFileStore(diskRoot)
  for (const end of [(body: PassThrough) => body.end(), (body: PassThrough) => body.destroy(new Error('cut off'))]) {
    const body = new PassThrough()
    const saving = store.put('acct_1/file_named', body)
    saving.catch(() => {})
    body.write('half')
    for (const until = Date.now() + 5000; !store.writing?.size && Date.now() < until;) await sleep(5)
    assert.match([...(store.writing ?? [])].join(), /file_named\.partial-\d+-\d+$/)
    end(body)
    await Promise.allSettled([saving])
    assert.equal(store.writing?.size, 0)
  }
})

const ACCESS = 'AKIDLEGANTEST'
const SECRET = 'legan-test-secret'

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

const objects = new Map<string, Buffer>()
const fake = createServer(async (req, res) => {
  const body = await readBody(req)
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`)
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => name !== 'authorization' && name !== 'connection' && name !== 'host' && !name.startsWith('x-amz-')).map(([name, value]) => [name, String(value)]))
  const signedNames = /SignedHeaders=([^,]+)/.exec(req.headers.authorization ?? '')?.[1]?.split(';') ?? []
  const signedHeaders = Object.fromEntries(Object.entries(headers).filter(([name]) => signedNames.includes(name)))
  const stamp = String(req.headers['x-amz-date'])
  const expected = signV4({
    method: req.method ?? 'GET',
    url,
    headers: signedHeaders,
    payloadHash: String(req.headers['x-amz-content-sha256']),
    accessKeyId: ACCESS,
    secretAccessKey: SECRET,
    region: 'auto',
    service: 's3',
    now: new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`),
  })
  if (expected['authorization'] !== req.headers.authorization) {
    res.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>')
    return
  }
  if (req.headers['x-amz-content-sha256'] !== sha(body)) {
    res.writeHead(400).end('<Error><Code>XAmzContentSHA256Mismatch</Code></Error>')
    return
  }
  if (!url.pathname.startsWith('/legan-test/')) {
    res.writeHead(404).end('<Error><Code>NoSuchBucket</Code></Error>')
    return
  }
  const object = url.pathname
  if (req.method === 'PUT') {
    objects.set(object, body)
    res.writeHead(200).end()
  } else if (req.method === 'GET') {
    const found = objects.get(object)
    if (found) res.writeHead(200, { 'content-length': found.length }).end(found)
    else res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>')
  } else if (req.method === 'DELETE') {
    objects.delete(object)
    res.writeHead(204).end()
  } else res.writeHead(405).end()
})
await new Promise<void>(resolve => fake.listen(0, '127.0.0.1', resolve))
after(() => fake.close())
const fakeEndpoint = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`
const fakeStore = (secret = SECRET) => s3FileStore({ endpoint: fakeEndpoint, bucket: 'legan-test', accessKeyId: new Secret(ACCESS), secretAccessKey: new Secret(secret), region: 'auto' })
contract('S3 against a local fake that checks signatures and payload hashes', () => ({ store: fakeStore(), prefix: '' }))

const live = {
  endpoint: process.env['S3_TEST_ENDPOINT'],
  bucket: process.env['S3_TEST_BUCKET'],
  accessKeyId: process.env['S3_TEST_ACCESS_KEY_ID'],
  secretAccessKey: process.env['S3_TEST_SECRET_ACCESS_KEY'],
}
if (live.endpoint && live.bucket && live.accessKeyId && live.secretAccessKey) {
  const { endpoint, bucket, accessKeyId, secretAccessKey } = live
  contract('S3 against the bucket in S3_TEST_*', () => ({
    store: s3FileStore({ endpoint, bucket, accessKeyId: new Secret(accessKeyId), secretAccessKey: new Secret(secretAccessKey), region: process.env['S3_TEST_REGION'] || 'auto' }),
    prefix: `contract-test/${randomBytes(8).toString('hex')}/`,
  }))
}

async function sending(answer: (res: ServerResponse) => void) {
  const own = createServer((_req, res) => answer(res))
  await new Promise<void>(resolve => own.listen(0, '127.0.0.1', resolve))
  after(() => {
    own.closeAllConnections()
    own.close()
  })
  return s3FileStore({ endpoint: `http://127.0.0.1:${(own.address() as AddressInfo).port}`, bucket: 'legan-test', accessKeyId: new Secret(ACCESS), secretAccessKey: new Secret(SECRET), region: 'auto' })
}

const PARTS = Array.from({ length: 8 }, () => randomBytes(20_000))

async function inParts(res: ServerResponse) {
  res.writeHead(200, { 'content-length': 160_000 })
  for (const part of PARTS) {
    res.write(part)
    await sleep(40)
  }
  res.end()
}

describe('S3 store', () => {
  test('a file that arrives in parts is read whole', async () => {
    const store = await sending(inParts)
    assert.deepEqual(await buffer(store.open('acct_1/file_parts')), Buffer.concat(PARTS))
  })

  test('a reader whose stream is stopped gets an error and never a short file', async () => {
    const store = await sending(inParts)
    const stream = store.open('acct_1/file_parts')
    const read = buffer(stream)
    stream.once('data', () => stream.destroy())
    await assert.rejects(read, { code: 'ERR_STREAM_PREMATURE_CLOSE' })
  })

  test('a missing file is told by its code', async () => {
    await assert.rejects(buffer(fakeStore().open('acct_1/file_missing')), { name: 'S3Error', status: 404, code: 'NoSuchKey', message: 'S3 GET answered 404 NoSuchKey' })
  })

  test('a refusal names the S3 code and never the secret', async () => {
    const error = await fakeStore('wrong-secret')
      .put('acct_1/file_x', Buffer.from('x'))
      .then(
        () => null,
        (e: unknown) => e,
      )
    assert.ok(error instanceof Error)
    assert.equal(error.message, 'S3 PUT answered 403 SignatureDoesNotMatch')
    assert.ok(!JSON.stringify({ error, message: error.message }).includes('wrong-secret'))
  })

  test('the signer matches the GET example in the AWS SigV4 documentation', () => {
    const headers = signV4({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { range: 'bytes=0-9' },
      payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 's3',
      now: new Date('2013-05-24T00:00:00Z'),
    })
    assert.equal(
      headers['authorization'],
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    )
  })
})

describe('S3 config', () => {
  const base = { DATABASE_URL: 'postgres://x', SITE_ORIGIN: 'https://legan.test' }
  const all = { S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com', S3_BUCKET: 'legan-files', S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'shh' }

  test('none set keeps the disk store', () => {
    assert.equal(loadConfig(base).s3, null)
  })

  test('all set gives S3, with the region auto and the keys hidden', () => {
    const { s3 } = loadConfig({ ...base, ...all })
    assert.ok(s3)
    assert.deepEqual([s3.endpoint, s3.bucket, s3.region, s3.accessKeyId.reveal(), s3.secretAccessKey.reveal()], ['https://acct.r2.cloudflarestorage.com', 'legan-files', 'auto', 'id', 'shh'])
    assert.ok(!JSON.stringify(s3).includes('shh'))
    assert.equal(loadConfig({ ...base, ...all, S3_REGION: 'us-east-1' }).s3?.region, 'us-east-1')
  })

  test('some set is a start-up error that names what is missing', () => {
    assert.throws(() => loadConfig({ ...base, S3_ENDPOINT: all.S3_ENDPOINT, S3_BUCKET: all.S3_BUCKET }), /missing S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY/)
    assert.throws(() => loadConfig({ ...base, ...all, S3_ENDPOINT: 'not a url' }), /S3_ENDPOINT/)
  })
})
