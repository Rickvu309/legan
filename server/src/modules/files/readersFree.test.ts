import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { newId, type FileId } from '../../platform/index.ts'
import { s3FileStore, testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { EXTRACT_LIMITS } from './extract.ts'
import { files } from './index.ts'
import { STORE_LIMITS } from './store.ts'

const { platform } = await testApp([identity, workspace, files])
after(() => platform.close())

const own = createServer((_req, res) => {
  res.writeHead(200, { 'content-length': 11 })
  res.write('some')
})
await new Promise<void>(resolve => own.listen(0, '127.0.0.1', resolve))
after(() => {
  own.closeAllConnections()
  own.close()
})
const other = s3FileStore({ endpoint: `http://127.0.0.1:${(own.address() as AddressInfo).port}`, bucket: 'legan-test', accessKeyId: { reveal: () => 'id' } as never, secretAccessKey: { reveal: () => 'key' } as never, region: 'auto' })

test('the places of the readers are free at the limit of the store, and the files are read later', async () => {
  let isOther = true
  const inUse = { ...platform, files: { ...platform.files, open: (key: string) => (isOther ? other : platform.files).open(key) } }
  const accounts = identity.start(inUse, () => {
    throw new Error('identity uses no module')
  })
  const on = files.start(inUse, (() => accounts) as unknown as Parameters<typeof files.start>[1])
  const account = newId('acct')
  const { ms } = STORE_LIMITS
  STORE_LIMITS.ms = 300
  const began = performance.now()
  const all = Promise.all(Array.from({ length: EXTRACT_LIMITS.concurrent * 2 }, async (_, n) => {
    const { id } = await on.put(account, { name: `file-${n}.txt`, body: Buffer.from('eleven more'), source: 'upload' })
    return { id, status: (await on.text(account, id))?.status }
  }))
  const late = setInterval(() => own.closeAllConnections(), 3_000)
  const saved = await all.finally(() => {
    STORE_LIMITS.ms = ms
    clearInterval(late)
  })
  const tookMs = Math.round(performance.now() - began)
  assert.deepEqual([...new Set(saved.map(({ status }) => status))], ['waiting'])
  assert.ok(tookMs < 2_500, `${EXTRACT_LIMITS.concurrent * 2} files gave their places back after ${tookMs} ms`)
  isOther = false
  platform.clock.advance(60_000)
  assert.deepEqual((await on.text(account, saved[0]?.id as FileId))?.lines, [{ text: 'eleven more' }])
})
