import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { after, afterEach, test } from 'node:test'
import { buffer } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { newId, type AccountId, type FileId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { EXTRACT_LIMITS } from './extract.ts'
import { files, type FilesHandle } from './index.ts'
import { PDF_LIMITS } from './pdf.ts'
import { STORE_LIMITS, WAITING_EVERY_MS } from './store.ts'
import { startWith } from './testing/start.ts'

const { platform } = await testApp([identity, workspace, files])
after(() => platform.close())

type Store = Pick<typeof platform.files, 'open'>

function server(store: Partial<Store> = {}, every: typeof platform.every = platform.every): FilesHandle {
  return startWith({ ...platform, every, files: { ...platform.files, ...store } }).handle
}

async function until(isTrue: () => boolean | Promise<boolean>, what: string) {
  for (let tries = 0; !(await isTrue()); tries++) {
    assert.ok(tries < 500, what)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

async function putRead(on: FilesHandle, account: AccountId, name: string, text: string) {
  const { id } = await on.put(account, { name, body: Buffer.from(text), source: 'upload' })
  const read = await on.text(account, id)
  assert.ok(read)
  return { id, status: read.status }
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
  const held = Array.from({ length: EXTRACT_LIMITS.concurrent }, async () => {
    const account = newId('acct')
    const { id } = await slow.put(account, { name: 'slow.txt', body: Buffer.from('slow'), source: 'upload' })
    return slow.text(account, id)
  })
  await until(() => begun === EXTRACT_LIMITS.concurrent, 'the readers are not free')
  return async () => {
    release()
    await Promise.all(held)
  }
}

const rowOf = async (name: string) => (await platform.db.query<{ id: FileId; text_status: string; text_claimed_at: Date | null }>('select id, text_status, text_claimed_at from files_files where name = $1', [name])).rows[0]

async function waiting(on: FilesHandle, account: AccountId, name: string, text = name) {
  const { id } = await on.put(account, { name, body: Buffer.from(text), source: 'upload' })
  return { id, read: on.text(account, id) }
}

async function atOnce<T>(work: Promise<T>): Promise<T> {
  const late = new AbortController()
  const over = sleep(5_000, undefined, { signal: late.signal }).then(() => assert.fail('it waited for the readers'), () => assert.fail('over'))
  return Promise.race([work, over]).finally(() => late.abort())
}

test('a reader who waits on a read that another call began gets it, also when that call hangs up', async () => {
  const account = newId('acct')
  const { id, status } = await putRead(server(), account, 'shared.txt', 'shared')
  await platform.db.query("update files_files set text_status = 'pending', text_claimed_at = null, text_lines = '[]' where id = $1", [id])
  const [begun, free] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  releases.push(free.resolve)
  const slow = server({
    open: key => Readable.from((async function* () {
      begun.resolve()
      await free.promise
      yield* platform.files.open(key)
    })(), { objectMode: false }),
  })
  const gone = new AbortController()
  const enter = async () => {
    gone.signal.throwIfAborted()
    return () => {}
  }
  const agent = platform.db.endingAt(performance.now() + 30_000, () => slow.text(account, id, { until: gone.signal }), enter).catch((error: unknown) => error)
  await begun.promise
  const page = slow.text(account, id)
  gone.abort()
  await agent
  free.resolve()
  const read = await atOnce(page)
  assert.deepEqual([read?.status, read?.lines.length], [status, 1])
})

function counted() {
  const opened: string[] = []
  const on = server({ open: key => (opened.push(key.split('/').at(-1) ?? ''), platform.files.open(key)) })
  return { on, reads: (id: string) => opened.filter(one => one === id).length }
}

const accountOf = (key: string) => key.split('/')[0] ?? ''

test('an upload is answered when the file is stored, also when it is sent again, and its text follows', async () => {
  const release = await busyReaders()
  const { on, reads } = counted()
  const account = newId('acct')
  const lease = { name: 'stored.txt', body: Buffer.from('stored'), source: 'upload', idempotencyKey: 'stored' } as const
  const first = await atOnce(on.put(account, lease))
  assert.deepEqual([first.name, first.size, first.text], ['stored.txt', 6, { status: 'waiting', lineCount: 0, truncated: false }])
  assert.deepEqual(await atOnce(on.put(account, lease)), first)
  assert.equal((await atOnce(on.meta(account, first.id)))?.text.status, 'waiting')
  const opened = await atOnce(on.open(account, first.id))
  assert.ok(opened)
  assert.equal((await buffer(opened.stream)).toString(), 'stored')
  const text = on.text(account, first.id)
  await release()
  assert.deepEqual(await text, { status: 'ok', lines: [{ text: 'stored' }], truncated: false })
  assert.equal((await on.meta(account, first.id))?.text.status, 'ok')
  assert.equal(reads(first.id), 2)
})

test('a file that nobody asked for since its server stopped is read by the look of each minute, once it is a minute old', async () => {
  const jobs = new Map<number, () => unknown>()
  const on = server({}, (ms, job) => void jobs.set(ms, job))
  const look = () => jobs.get(WAITING_EVERY_MS)?.()
  const account = newId('acct')
  const { id } = await putRead(on, account, 'never-tried.txt', 'never tried')
  const leave = (claimedAt: Date | null) => platform.db.query(`update files_files set text_status = 'pending', text_lines = '[]', text_line_count = 0, created_at = $2, text_claimed_at = $3 where id = $1`, [id, platform.clock.now(), claimedAt])
  for (const claimedAt of [null, platform.clock.now()]) {
    await leave(claimedAt)
    platform.clock.advance(59_000)
    await look()
    assert.equal((await rowOf('never-tried.txt'))?.text_status, 'pending')
    platform.clock.advance(2000)
    await look()
    assert.equal((await rowOf('never-tried.txt'))?.text_status, 'ok')
  }
})

test('a file waits for one file of another account, however many that account has waiting', { timeout: 30_000 }, async () => {
  const release = await busyReaders()
  const opened: string[] = []
  const { promise: placesTaken, resolve: goOn } = Promise.withResolvers<void>()
  releases.push(goOn)
  const on = server({
    open(key) {
      const stored = platform.files.open(key)
      if (opened.push(accountOf(key)) === EXTRACT_LIMITS.concurrent) goOn()
      return Readable.from((async function* () {
        await placesTaken
        yield* stored
      })(), { objectMode: false })
    },
  })
  const [many, one] = [newId('acct'), newId('acct')]
  const own = await Promise.all(Array.from({ length: 8 }, (_, n) => waiting(on, many, `many-${n}.txt`)))
  const small = await waiting(on, one, 'one.txt')
  await release()
  const texts = await Promise.all([...own, small].map(({ read }) => read))
  assert.deepEqual(new Set(texts.map(text => text?.status)), new Set(['ok']))
  assert.equal(opened.length, 9)
  assert.deepEqual(new Set(opened.slice(0, EXTRACT_LIMITS.concurrent)), new Set([many, one]))
})

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void
const heldBytes = () => {
  collect()
  return process.memoryUsage().arrayBuffers
}

test('files that wait for a reader hold no bytes, and each of them is read once', async () => {
  const release = await busyReaders()
  const { on, reads } = counted()
  const account = newId('acct')
  const size = 1024 * 1024
  const body = () => Readable.from((function* () {
    for (let part = 0; part < 4; part++) yield Buffer.alloc(size / 4, `${'a'.repeat(1_023)}\n`)
  })(), { objectMode: false })
  const before = heldBytes()
  const stored = await Promise.all(Array.from({ length: 10 }, (_, n) => on.put(account, { name: `held-${n}.txt`, body: body(), source: 'upload' })))
  const texts = stored.map(({ id }) => on.text(account, id).then(text => [text?.status, text?.lines.length]))
  await until(() => heldBytes() - before < 2 * size, 'the waiting files are held in memory')
  assert.deepEqual(stored.map(({ id }) => reads(id)), stored.map(() => 0))
  await release()
  assert.deepEqual(await Promise.all(texts), stored.map(() => ['ok', 1_024]))
  assert.deepEqual(stored.map(({ id }) => reads(id)), stored.map(() => 1))
})

function pdfWithoutText(pages: number): string {
  const kids = Array.from({ length: pages }, (_, at) => `${at + 3} 0 R`)
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages} /Kids [${kids.join(' ')}] /MediaBox [0 0 200 200] >>`,
    ...kids.map(() => '<< /Type /Page /Parent 2 0 R >>'),
  ].map((object, at) => `${at + 1} 0 obj\n${object}\nendobj\n`)
  let end = '%PDF-1.4\n'.length
  const starts = objects.map(object => `${String((end += object.length) - object.length).padStart(10, '0')} 00000 n \n`)
  return `%PDF-1.4\n${objects.join('')}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF\n`
}

test('a small file is read when one of two PDFs of another account is done, and before the third file of that account', async () => {
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  releases.push(...gates.map(({ resolve }) => resolve))
  const opened: string[] = []
  const on = server({
    open(key) {
      const gate = gates[opened.push(accountOf(key)) - 1]
      const stored = platform.files.open(key)
      return Readable.from((async function* () {
        await gate?.promise
        yield* stored
      })(), { objectMode: false })
    },
  })
  const [many, one] = [newId('acct'), newId('acct')]
  const pdf = pdfWithoutText(PDF_LIMITS.pages + 40)
  const pdfs = await Promise.all([1, 2].map(n => waiting(on, many, `pages-${n}.pdf`, pdf)))
  await until(() => opened.length === 2, 'the PDFs are not being read')
  const third = await waiting(on, many, 'third.txt')
  const small = await waiting(on, one, 'small.txt')
  gates[0]?.resolve()
  assert.deepEqual((await small.read)?.lines, [{ text: 'small.txt' }])
  gates[1]?.resolve()
  assert.deepEqual((await third.read)?.lines, [{ text: 'third.txt' }])
  assert.deepEqual(await Promise.all(pdfs.map(({ read }) => read)), pdfs.map(() => ({ status: 'none', lines: [], truncated: false })))
  assert.deepEqual(opened, [many, many, one, many])
})

test('a file that waits longer than a claim lasts is read once, whoever asks for it meanwhile', async () => {
  const release = await busyReaders()
  const { on, reads } = counted()
  const account = newId('acct')
  const { read, id } = await waiting(on, account, 'long-wait.txt')
  const ask = on.text(account, id)
  platform.clock.advance(10 * 60_000)
  const late = on.text(account, id)
  await release()
  for (const text of await Promise.all([read, ask, late])) assert.deepEqual(text?.lines, [{ text: 'long-wait.txt' }])
  assert.equal(reads(id), 1)
})

test('a file deleted while it waits is not read, whoever asks for it hears that it is gone, and nothing is logged as broken', async () => {
  const release = await busyReaders()
  const { on, reads } = counted()
  const account = newId('acct')
  const asked = await waiting(on, account, 'asked-and-gone.txt')
  const alone = await waiting(on, account, 'gone.txt')
  const asks = [asked.read, on.text(account, asked.id), alone.read]
  await on.remove(account, asked.id)
  await on.remove(account, alone.id)
  const from = platform.logs.length
  await release()
  assert.deepEqual(await Promise.all(asks), [null, null, null])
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
  await left.read
})

test('while another server reads a waiting file, this one does not read it and answers with that text', async () => {
  const release = await busyReaders()
  const { on, reads } = counted()
  const account = newId('acct')
  const { read, id } = await waiting(on, account, 'read-elsewhere.txt')
  await platform.db.query('update files_files set text_claimed_at = $2 where id = $1', [id, platform.clock.now()])
  await release()
  let answered = false
  void read.then(() => (answered = true))
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(answered, false)
  await platform.db.query(`update files_files set text_status = 'ok', text_lines = '[{"text":"one"},{"text":"two"},{"text":"three"}]', text_line_count = 3 where id = $1`, [id])
  assert.deepEqual(await read, { status: 'ok', lines: [{ text: 'one' }, { text: 'two' }, { text: 'three' }], truncated: false })
  assert.equal(reads(id), 0)
})

test('a file that an earlier server claimed at its upload is left to it until the claim runs out, and is then read', async () => {
  const { on, reads } = counted()
  const account = newId('acct')
  const { id } = await putRead(on, account, 'earlier.txt', 'earlier')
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
  const ref = await putRead(on, account, 'secret plan.txt', 'secret')
  assert.equal(ref.status, 'waiting')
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
  const { id } = await putRead(on, account, 'again.txt', 'again')
  isAway = false
  platform.clock.advance(60_000)
  const release = await busyReaders()
  const round = jobs.get(WAITING_EVERY_MS)?.()
  await new Promise(resolve => setTimeout(resolve, 300))
  const uploads = await Promise.all(Array.from({ length: 8 }, (_, n) => waiting(on, newId('acct'), `just-now-${n}.txt`)))
  await release()
  await Promise.all([round, ...uploads.map(({ read }) => read)])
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
  const { id } = await putRead(on, account, 'next-round.txt', 'next round')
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

test('a round that tries files again reads the files of two accounts side by side', async () => {
  const jobs = new Map<number, () => unknown>()
  const [first, second] = [newId('acct'), newId('acct')]
  const { promise: free, resolve: release } = Promise.withResolvers<void>()
  releases.push(release)
  const opened: string[] = []
  let isAway = true
  const on = server({
    open(key) {
      if (isAway) return new Readable({ read() { this.destroy(new Error('no answer')) } })
      opened.push(accountOf(key))
      const stored = platform.files.open(key)
      if (accountOf(key) === second) return stored
      return Readable.from((async function* () {
        await free
        yield* stored
      })(), { objectMode: false })
    },
  }, (ms, job) => void jobs.set(ms, job))
  const due = []
  for (const account of [first, first, second]) {
    due.push({ account, ...(await putRead(on, account, 'due.txt', 'due')) })
    platform.clock.advance(1)
  }
  assert.deepEqual(due.map(({ status }) => status), ['waiting', 'waiting', 'waiting'])
  isAway = false
  platform.clock.advance(60_000)
  const round = jobs.get(WAITING_EVERY_MS)?.()
  await until(() => opened.length === 2, 'the second account waits for the first')
  assert.deepEqual(new Set(opened), new Set([first, second]))
  release()
  await round
  assert.deepEqual(await Promise.all(due.map(async ({ account, id }) => (await on.meta(account, id))?.text.status)), ['ok', 'ok', 'ok'])
  assert.deepEqual([opened.length, opened[2]], [3, first])
})

test('a store that sends nothing gives its reader free, and the file can be read later', async () => {
  let isStuck = true
  let closed = 0
  const on = server({ open: key => (isStuck ? new Readable({ read() {}, destroy: (_error, done) => (closed++, done(null)) }) : platform.files.open(key)) })
  const { ms } = STORE_LIMITS
  STORE_LIMITS.ms = 300
  const account = newId('acct')
  const stuck = await Promise.all(['stuck-1.txt', 'stuck-2.txt'].map(name => putRead(on, account, name, name))).finally(() => (STORE_LIMITS.ms = ms))
  assert.deepEqual([stuck.map(({ status }) => status), closed], [['waiting', 'waiting'], 2])
  isStuck = false
  assert.equal((await rowOf('stuck-1.txt'))?.text_claimed_at, null)
  platform.clock.advance(60_000)
  assert.deepEqual((await on.text(account, stuck[0]?.id as FileId))?.lines, [{ text: 'stuck-1.txt' }])
})
