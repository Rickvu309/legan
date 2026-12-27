import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { after, afterEach, test } from 'node:test'
import { newId, type AccountId, type FileId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { EXTRACT_LIMITS } from './extract.ts'
import { files, type FilesHandle } from './index.ts'
import { STORE_LIMITS, WAITING_EVERY_MS } from './store.ts'

const { platform } = await testApp([identity, files])
after(() => platform.close())

type Store = Pick<typeof platform.files, 'open'>

function server(store: Partial<Store> = {}, every: typeof platform.every = platform.every): FilesHandle {
  const own = { ...platform, every, files: { ...platform.files, ...store } }
  const accounts = identity.start(own, () => {
    throw new Error('identity uses no module')
  })
  return files.start(own, (() => accounts) as unknown as Parameters<typeof files.start>[1])
}

async function until(isTrue: () => boolean | Promise<boolean>, what: string) {
  for (let tries = 0; !(await isTrue()); tries++) {
    assert.ok(tries < 500, what)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

const releases: Array<() => void> = []
afterEach(() => releases.splice(0).forEach(release => release()))

async function busyReaders() {
  let begun = 0
  const { promise: free, resolve: release } = Promise.withResolvers<void>()
  releases.push(release)
  const slow = server({
    open(key) {
      const stored = platform.files.open(key)
      return Readable.from((async function* () {
        begun++
        await free
        yield* stored
      })(), { objectMode: false })
    },
  })
  const held = Array.from({ length: EXTRACT_LIMITS.concurrent }, () => slow.put(newId('acct'), { name: 'slow.txt', body: Buffer.from('slow'), source: 'upload' }))
  await until(() => begun === EXTRACT_LIMITS.concurrent, 'the readers are not free')
  return async () => {
    release()
    await Promise.all(held)
  }
}

const rowOf = async (name: string) => (await platform.db.query<{ id: FileId; text_status: string; text_claimed_at: Date | null }>('select id, text_status, text_claimed_at from files_files where name = $1', [name])).rows[0]

async function waiting(on: FilesHandle, account: AccountId, name: string, text = name) {
  const put = on.put(account, { name, body: Buffer.from(text), source: 'upload' })
  await until(async () => (await rowOf(name)) !== undefined, 'the file was not stored')
  const id = (await rowOf(name))?.id
  assert.ok(id)
  return { put, id }
}

function counted() {
  const opened: string[] = []
  const on = server({ open: key => (opened.push(key.split('/').at(-1) ?? ''), platform.files.open(key)) })
  return { on, reads: (id: string) => opened.filter(one => one === id).length }
}

test('a file that waits longer than a claim lasts is read once, whoever asks for it meanwhile', async () => {
  const release = await busyReaders()
  const { on, reads } = counted()
  const account = newId('acct')
  const { put, id } = await waiting(on, account, 'long-wait.txt')
  const asks = [on.meta(account, id), on.text(account, id)] as const
  platform.clock.advance(10 * 60_000)
  const late = on.meta(account, id)
  await release()
  assert.equal((await put).text.status, 'ok')
  assert.equal((await asks[0])?.text.status, 'ok')
  assert.deepEqual((await asks[1])?.lines, [{ text: 'long-wait.txt' }])
  assert.equal((await late)?.text.status, 'ok')
  assert.equal(reads(id), 1)
})

test('a file deleted while it waits is not read, whoever asks for it hears that it is gone, and nothing is logged as broken', async () => {
  const release = await busyReaders()
  const { on, reads } = counted()
  const account = newId('acct')
  const asked = await waiting(on, account, 'asked-and-gone.txt')
  const alone = await waiting(on, account, 'gone.txt')
  const asks = [on.meta(account, asked.id), on.text(account, asked.id), on.open(account, asked.id)]
  await on.remove(account, asked.id)
  await on.remove(account, alone.id)
  const from = platform.logs.length
  await release()
  assert.deepEqual(await Promise.all(asks), [null, null, null])
  assert.deepEqual([(await asked.put).text.status, (await alone.put).text.status], ['failed', 'failed'])
  assert.deepEqual([reads(asked.id), reads(alone.id)], [0, 0])
  assert.equal(await rowOf('gone.txt'), undefined)
  assert.deepEqual(platform.logs.slice(from).filter(line => String(line['event']).startsWith('files.')), [])
})

test('a file that waited when its server stopped is read at once for the first who asks the next server', async () => {
  const release = await busyReaders()
  const account = newId('acct')
  const left = await waiting(server(), account, 'left-waiting.txt')
  assert.deepEqual([(await rowOf('left-waiting.txt'))?.text_status, (await rowOf('left-waiting.txt'))?.text_claimed_at], ['pending', null])
  const next = server()
  const ask = next.text(account, left.id)
  await release()
  assert.deepEqual((await ask)?.lines, [{ text: 'left-waiting.txt' }])
  await left.put
})

test('while another server reads a waiting file, this one does not read it and answers its upload with that text', async () => {
  const release = await busyReaders()
  const { on, reads } = counted()
  const account = newId('acct')
  const { put, id } = await waiting(on, account, 'read-elsewhere.txt')
  await platform.db.query('update files_files set text_claimed_at = $2 where id = $1', [id, platform.clock.now()])
  await release()
  let answered = false
  void put.then(() => (answered = true))
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(answered, false)
  await platform.db.query(`update files_files set text_status = 'ok', text_lines = '[{"text":"one"},{"text":"two"},{"text":"three"}]', text_line_count = 3 where id = $1`, [id])
  assert.deepEqual((await put).text, { status: 'ok', lineCount: 3, truncated: false })
  assert.equal(reads(id), 0)
})

test('a file that an earlier server claimed at its upload is left to it until the claim runs out, and is then read', async () => {
  const { on, reads } = counted()
  const account = newId('acct')
  const { id } = await on.put(account, { name: 'earlier.txt', body: Buffer.from('earlier'), source: 'upload' })
  const before = reads(id)
  await platform.db.query(`update files_files set text_status = 'pending', text_lines = '[]', text_line_count = 0, created_at = $2, text_claimed_at = $2 where id = $1`, [id, platform.clock.now()])
  const ask = on.text(account, id)
  platform.clock.advance(59_000)
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(reads(id), before)
  platform.clock.advance(2000)
  assert.deepEqual((await ask)?.lines, [{ text: 'earlier' }])
  assert.equal(reads(id), before + 1)
})

test('when the store fails, the file waits, the log names it by its id, and it is read a minute later', async () => {
  let fault: Error | null = Object.assign(new Error('no answer'), { code: 'ECONNRESET' })
  const on = server({
    open(key) {
      if (!fault) return platform.files.open(key)
      const error = fault
      return Readable.from((async function* () {
        yield Buffer.from('sec')
        throw error
      })(), { objectMode: false })
    },
  })
  const account = newId('acct')
  const from = platform.logs.length
  const ref = await on.put(account, { name: 'secret plan.txt', body: Buffer.from('secret'), source: 'upload' })
  assert.equal(ref.text.status, 'waiting')
  assert.deepEqual([(await rowOf('secret plan.txt'))?.text_status, (await rowOf('secret plan.txt'))?.text_claimed_at], ['pending', null])
  const warned = platform.logs.slice(from).filter(line => line['event'] === 'files.read_later')
  assert.deepEqual(warned.map(line => [line['fileId'], line['reason']]), [[ref.id, 'no answer']])
  assert.ok(!JSON.stringify(warned).includes('secret'))
  fault = null
  platform.clock.advance(60_000)
  assert.deepEqual((await on.text(account, ref.id))?.lines, [{ text: 'secret' }])
})

test('files that are just uploaded are read before a file that is tried again, which gets every fifth turn', async () => {
  const jobs = new Map<number, () => unknown>()
  const opened: string[] = []
  let isAway = true
  const on = server({
    open(key) {
      if (isAway) return new Readable({ read() { this.destroy(new Error('no answer')) } })
      opened.push(key.split('/').at(-1) ?? '')
      return platform.files.open(key)
    },
  }, (ms, job) => void jobs.set(ms, job))
  const account = newId('acct')
  const { id } = await on.put(account, { name: 'again.txt', body: Buffer.from('again'), source: 'upload' })
  isAway = false
  platform.clock.advance(60_000)
  const release = await busyReaders()
  const round = jobs.get(WAITING_EVERY_MS)?.()
  await new Promise(resolve => setTimeout(resolve, 300))
  const uploads = await Promise.all(Array.from({ length: 8 }, (_, n) => waiting(on, newId('acct'), `just-now-${n}.txt`)))
  await release()
  await Promise.all([round, ...uploads.map(({ put }) => put)])
  assert.equal((await on.meta(account, id))?.text.status, 'ok')
  const at = opened.indexOf(id)
  assert.ok(at >= EXTRACT_LIMITS.concurrent && at < 7, `read as number ${at + 1} of ${opened.length}`)
})

test('a file whose turn comes after the minute of its round is left to the next round', async t => {
  const jobs = new Map<number, () => unknown>()
  let isAway = true
  let opened = 0
  const on = server({
    open(key) {
      if (isAway) return new Readable({ read() { this.destroy(new Error('no answer')) } })
      opened++
      return platform.files.open(key)
    },
  }, (ms, job) => void jobs.set(ms, job))
  const account = newId('acct')
  const { id } = await on.put(account, { name: 'next-round.txt', body: Buffer.from('next round'), source: 'upload' })
  isAway = false
  platform.clock.advance(60_000)
  const release = await busyReaders()
  const now = performance.now.bind(performance)
  let later = 0
  t.mock.method(performance, 'now', () => now() + later)
  const round = jobs.get(WAITING_EVERY_MS)?.()
  await new Promise(resolve => setTimeout(resolve, 300))
  later = WAITING_EVERY_MS + 1
  await release()
  await round
  const left = await rowOf('next-round.txt')
  assert.deepEqual([opened, left?.text_status, left?.text_claimed_at], [0, 'pending', null])
  await jobs.get(WAITING_EVERY_MS)?.()
  assert.equal((await rowOf('next-round.txt'))?.text_status, 'ok')
  assert.deepEqual([opened, (await on.text(account, id))?.lines], [1, [{ text: 'next round' }]])
})

test('a store that sends nothing gives its reader free, and the file can be read later', async () => {
  let isStuck = true
  let closed = 0
  const on = server({ open: key => (isStuck ? new Readable({ read() {}, destroy: (_error, done) => (closed++, done(null)) }) : platform.files.open(key)) })
  const { ms } = STORE_LIMITS
  STORE_LIMITS.ms = 300
  const account = newId('acct')
  const stuck = await Promise.all(['stuck-1.txt', 'stuck-2.txt'].map(name => on.put(account, { name, body: Buffer.from(name), source: 'upload' }))).finally(() => (STORE_LIMITS.ms = ms))
  assert.deepEqual([stuck.map(({ text }) => text.status), closed], [['waiting', 'waiting'], 2])
  isStuck = false
  assert.equal((await rowOf('stuck-1.txt'))?.text_claimed_at, null)
  platform.clock.advance(60_000)
  assert.deepEqual((await on.text(account, stuck[0]?.id as FileId))?.lines, [{ text: 'stuck-1.txt' }])
})
