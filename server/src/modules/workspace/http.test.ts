import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { serve } from '@hono/node-server'
import { createApp, migrate, Secret, type AccountId, type Module } from '../../platform/index.ts'
import { testPlatform, TEST_SITE_ORIGIN, TEST_TASK_ORIGIN } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { changeStream } from './stream.ts'
import { workspace, type Change, type MutationResult, type WorkspaceHandle } from './index.ts'

async function boot(database?: string) {
  const platform = await testPlatform(database ? { database } : {})
  if (!database) await migrate(platform.db, [identity, workspace])
  const members = new Map<AccountId, AccountId>()
  const probe: { ws?: WorkspaceHandle } = {}
  const probeModule: Module = {
    name: 'probe',
    migrations: new URL('./migrations/', import.meta.url),
    start(_platform, use) {
      probe.ws = use(workspace)
      const auth = use(identity)
      const read = auth.requireReader
      auth.requireReader = async c => {
        const who = await read(c)
        return { ...who, workspace: members.get(who.person) ?? who.workspace }
      }
      return {}
    },
  }
  const app = createApp([identity, workspace, probeModule], platform)
  if (!probe.ws) throw new Error('no handle')
  return { app, platform, ws: probe.ws, members }
}

const main = await boot()
after(() => main.platform.close())
const { app, platform } = main

type Event = { event: string; id?: string; data?: string; comment?: string }

function reader(body: ReadableStream<Uint8Array>) {
  const r = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const events: Event[] = []
  let ended = false
  const pump = (async () => {
    for (;;) {
      const { value, done } = await r.read().catch(() => ({ value: undefined, done: true }))
      if (done) {
        ended = true
        return
      }
      buffer += decoder.decode(value, { stream: true })
      let at: number
      while ((at = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        const event: Event = { event: 'message' }
        for (const line of block.split('\n')) {
          if (line.startsWith(':')) event.comment = line.slice(1).trim()
          else if (line.startsWith('event: ')) event.event = line.slice(7)
          else if (line.startsWith('id: ')) event.id = line.slice(4)
          else if (line.startsWith('data: ')) event.data = line.slice(6)
        }
        events.push(event)
      }
    }
  })()
  return {
    events,
    ended: () => ended,
    changes: () => events.filter(e => e.event === 'change').map(e => JSON.parse(e.data ?? '') as Change),
    async until(check: () => boolean, ms = 5000) {
      const end = Date.now() + ms
      while (!check()) {
        if (Date.now() > end) throw new Error(`timed out; got ${JSON.stringify(events)}`)
        await new Promise(resolve => setTimeout(resolve, 10))
      }
    },
    async cancel() {
      await r.cancel()
      await pump
    },
    pump,
  }
}

const json = (headers: Record<string, string>, body: unknown) => ({ method: 'POST', headers, body: JSON.stringify(body) })
let n = 0
const put = (collection: string, id: string, data: Record<string, unknown>) => ({ mutationId: `h-${++n}-${Date.now()}`, collection, id, op: 'put', data })

async function send(headers: Record<string, string>, mutations: unknown[]): Promise<MutationResult[]> {
  const res = await app.request('/api/sync/mutations', json(headers, { mutations }))
  assert.equal(res.status, 200, await res.clone().text())
  return ((await res.json()) as { results: MutationResult[] }).results
}

test('every sync route needs a session', async () => {
  for (const [path, init] of [
    ['/api/sync/snapshot', {}],
    ['/api/sync/stream?after=0', {}],
    ['/api/sync/mutations', json({ origin: TEST_SITE_ORIGIN, 'content-type': 'application/json' }, { mutations: [] })],
  ] as const) {
    const res = await app.request(path, init)
    assert.equal(res.status, 401, path)
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'unauthenticated')
  }
})

test('mutations from the browser apply as origin browser, and the snapshot returns them', async () => {
  const a = await testSignIn(app, platform)
  main.ws.policy('httpDocs', { owner: 'documents', reads: 'owner', serverOwnedFields: ['state'] })
  const results = await send(a.headers, [put('projects', 'p-1', { name: 'Alpha' }), put('httpDocs', 'd', { state: 'x' })])
  assert.deepEqual(results.map(r => r.status), ['applied', 'refused'])
  const snap = await app.request('/api/sync/snapshot', { headers: a.headers })
  assert.equal(snap.headers.get('cache-control'), 'no-store')
  const body = (await snap.json()) as { seq: number; records: Array<{ id: string; data: unknown }> }
  assert.deepEqual(body.records.map(r => [r.id, r.data]), [['p-1', { name: 'Alpha' }]])
  const changes = await main.ws.changesSince(a.accountId, 0)
  assert.ok(!changes.resync && changes.changes[0]?.origin === 'browser')
})

test('a late request that says the value it was made on is a conflict over HTTP, and one from a page that says nothing still saves', async () => {
  const a = await testSignIn(app, platform)
  await send(a.headers, [put('projects', 'late', { name: 'Newer' })])
  const change = { op: 'patch' as const, collection: 'projects', id: 'late', data: { name: 'Late' } }
  const results = await send(a.headers, [{ ...change, mutationId: 'late-1', from: { name: 'Old' } }, { ...change, mutationId: 'late-2' }, { ...change, mutationId: 'late-3', fromLong: { name: '9.9.9' }, data: { name: 'Later' } }])
  assert.deepEqual(results.map(r => r.status), ['conflict', 'applied', 'conflict'])
})

test('the mutations route refuses bad requests by name', async () => {
  const a = await testSignIn(app, platform)
  const tooMany = await app.request('/api/sync/mutations', json(a.headers, { mutations: Array.from({ length: 501 }, (_, i) => put('p', `x${i}`, {})) }))
  assert.equal(tooMany.status, 413)
  assert.equal(((await tooMany.json()) as { error: { code: string } }).error.code, 'too_many_mutations')
  const shapeless = await app.request('/api/sync/mutations', json(a.headers, { mutations: [{ op: 'put' }] }))
  assert.equal(shapeless.status, 400)
  const badId = await app.request('/api/sync/mutations', json(a.headers, { mutations: [{ ...put('p', 'x', {}), mutationId: 'has space' }] }))
  assert.equal(((await badId.json()) as { error: { code: string } }).error.code, 'invalid_mutation_id')
  const huge = await app.request('/api/sync/mutations', json(a.headers, { mutations: [put('p', 'x', { t: 'x'.repeat(8_100_000) })] }))
  assert.equal(huge.status, 413)
  assert.equal(((await huge.json()) as { error: { code: string } }).error.code, 'request_too_large')
  const fromElsewhere = await app.request('/api/sync/mutations', json({ ...a.headers, origin: 'https://evil.test' }, { mutations: [] }))
  assert.equal(fromElsewhere.status, 403)
  const badCursor = await app.request('/api/sync/stream?after=abc', { headers: a.headers })
  assert.equal(badCursor.status, 400)
})

test('the stream replays from the cursor, then follows, with the right headers and the seq as each event id', async () => {
  const a = await testSignIn(app, platform)
  const [first] = await send(a.headers, [put('issues', 'i-1', { t: 1 })])
  await send(a.headers, [put('issues', 'i-2', { t: 2 })])
  assert.ok(first?.status === 'applied')

  const res = await app.request(`/api/sync/stream?after=${first.seq}`, { headers: a.headers })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8')
  assert.equal(res.headers.get('cache-control'), 'no-cache, no-transform')
  assert.equal(res.headers.get('x-accel-buffering'), 'no')
  const s = reader(res.body as ReadableStream<Uint8Array>)
  await s.until(() => s.events.some(e => e.event === 'ready'))
  assert.deepEqual(s.changes().map(c => c.id), ['i-2'])

  await send(a.headers, [put('issues', 'i-3', { t: 3 }), put('issues', 'i-4', { t: 4 })])
  await s.until(() => s.changes().length === 3)
  assert.deepEqual(s.changes().map(c => c.id), ['i-2', 'i-3', 'i-4'])
  for (const e of s.events.filter(x => x.event === 'change')) assert.equal(e.id, String((JSON.parse(e.data ?? '') as Change).seq))
  await s.cancel()
})

test('a stream asks for the reader’s newest number until it is ready', async () => {
  const a = await testSignIn(app, platform)
  const reads: boolean[] = []
  const stream = reader(changeStream({
    subscribe: main.ws.subscribe,
    async missedSince(...args) {
      const missed = await main.ws.missedSince(...args)
      assert.ok(!missed.resync)
      reads.push(true)
      return missed
    },
    async changesSince(...args) {
      const page = await main.ws.changesSince(...args)
      assert.equal(page.resync, false)
      reads.push(page.visibleSeq !== undefined)
      return page
    },
  }, a.accountId, 0, { shutdown: platform.shutdown }, platform.log, a.accountId))
  try {
    await stream.until(() => stream.events.some(e => e.event === 'ready'))
    assert.deepEqual(reads, [true])
    await send(a.headers, [put('projects', 'later', { name: 'Later' })])
    await stream.until(() => stream.changes().length === 1)
    assert.ok(reads.length >= 2 && reads.slice(1).every(asked => !asked))
  } finally {
    await stream.cancel()
  }
})

test('Last-Event-ID wins over the query cursor, so a reconnect neither repeats nor skips', async () => {
  const a = await testSignIn(app, platform)
  const results = await send(a.headers, [put('issues', 'a', {}), put('issues', 'b', {}), put('issues', 'c', {})])
  const seqs = results.map(r => (r.status === 'applied' ? r.seq : 0))
  const res = await app.request('/api/sync/stream?after=0', { headers: { ...a.headers, 'last-event-id': String(seqs[1]) } })
  const s = reader(res.body as ReadableStream<Uint8Array>)
  await s.until(() => s.events.some(e => e.event === 'ready'))
  assert.deepEqual(s.changes().map(c => c.id), ['c'])
  assert.deepEqual(JSON.parse(s.events.find(e => e.event === 'ready')?.data ?? ''), { seq: seqs[2] })
  await s.cancel()
})

const patch = (collection: string, id: string, data: Record<string, unknown>) => ({ ...put(collection, id, data), op: 'patch' })
const remove = (collection: string, id: string) => ({ mutationId: `h-${++n}-${Date.now()}`, collection, id, op: 'delete' })
const seqOf = (results: MutationResult[]) => results.map(r => (r.status === 'applied' ? r.seq : 0))

function kept(changes: Change[]) {
  const records = new Map<string, unknown>()
  for (const c of changes) {
    if (c.deleted) records.delete(`${c.collection}/${c.id}`)
    else records.set(`${c.collection}/${c.id}`, { data: c.data, rev: c.rev })
  }
  return new Map([...records].toSorted(([x], [y]) => (x < y ? -1 : 1)))
}

async function stored(headers: Record<string, string>) {
  const snap = (await (await app.request('/api/sync/snapshot', { headers })).json()) as { records: Array<{ collection: string; id: string; data: unknown; rev: number }> }
  return new Map(snap.records.map(r => [`${r.collection}/${r.id}`, { data: r.data, rev: r.rev }] as const).toSorted(([x], [y]) => (x < y ? -1 : 1)))
}

test('a tab that was away gets the first and the newest missed version of each record and every delete, and ends where the snapshot is', async () => {
  const a = await testSignIn(app, platform)
  const before = seqOf(await send(a.headers, [put('documents', 'd-1', { body: 'v0' }), put('issues', 'i-1', { t: 0 })])).at(-1) ?? 0
  const saves = seqOf(await send(a.headers, Array.from({ length: 6 }, (_, i) => patch('documents', 'd-1', { body: `v${i + 1}` }))))
  const single = seqOf(await send(a.headers, [patch('issues', 'i-1', { t: 1 })]))
  const again = seqOf(await send(a.headers, [put('issues', 'i-2', { t: 0 }), patch('issues', 'i-2', { t: 1 }), remove('issues', 'i-2'), put('issues', 'i-2', { t: 2 }), patch('issues', 'i-2', { t: 3 }), patch('issues', 'i-2', { t: 4 }), remove('issues', 'i-3'), put('issues', 'i-3', { t: 0 }), remove('issues', 'i-3')]))
  const more = seqOf(await send(a.headers, [patch('documents', 'd-1', { title: 'T' }), patch('documents', 'd-1', { title: 'U' })]))
  assert.ok(![before, ...saves, ...single, ...more].includes(0) && again.filter(seq => !seq).length === 1)

  const s = reader((await app.request(`/api/sync/stream?after=${before}`, { headers: a.headers })).body as ReadableStream<Uint8Array>)
  await s.until(() => s.events.some(e => e.event === 'ready'))
  assert.deepEqual(s.changes().map(c => c.seq), [saves[0], single[0], again[0], again[2], again[5], again[7], again[8], more[1]])
  assert.deepEqual(s.changes().filter(c => c.id === 'd-1').map(c => c.data), [{ body: 'v1' }, { body: 'v6', title: 'U' }])
  assert.deepEqual(JSON.parse(s.events.find(e => e.event === 'ready')?.data ?? ''), { seq: more[1] })
  assert.deepEqual(kept([...(await changesFrom(a.accountId, 0)).filter(c => c.seq <= before), ...s.changes()]), await stored(a.headers))
  assert.deepEqual(kept(await changesFrom(a.accountId, 0)), await stored(a.headers))

  const live = seqOf(await send(a.headers, [patch('documents', 'd-1', { body: 'v7' }), patch('documents', 'd-1', { body: 'v8' }), patch('documents', 'd-1', { body: 'v9' })]))
  await s.until(() => s.changes().at(-1)?.seq === live[2])
  assert.deepEqual(s.changes().slice(-3).map(c => c.seq), live)
  await s.cancel()
})

async function changesFrom(accountId: Parameters<WorkspaceHandle['changesSince']>[0], cursor: number): Promise<Change[]> {
  const page = await main.ws.changesSince(accountId, cursor)
  assert.ok(!page.resync && !page.more)
  return page.changes
}

test('a catch-up that was cut goes on from the last event it delivered and ends where the snapshot is', async () => {
  const a = await testSignIn(app, platform)
  await send(a.headers, Array.from({ length: 5 }, (_, i) => put('documents', `d-${i}`, { body: 'v0' })))
  for (let v = 1; v <= 4; v++) await send(a.headers, Array.from({ length: 5 }, (_, i) => patch('documents', `d-${i}`, { body: `v${v}` })))
  await send(a.headers, [remove('documents', 'd-0'), patch('documents', 'd-1', { body: 'v5' })])
  const whole = reader((await app.request('/api/sync/stream?after=0', { headers: a.headers })).body as ReadableStream<Uint8Array>)
  await whole.until(() => whole.events.some(e => e.event === 'ready'))
  await whole.cancel()
  assert.equal(whole.changes().length, 10)
  for (let cut = 1; cut < whole.changes().length; cut++) {
    const got = whole.changes().slice(0, cut)
    const rest = reader((await app.request('/api/sync/stream?after=0', { headers: { ...a.headers, 'last-event-id': String(got.at(-1)?.seq) } })).body as ReadableStream<Uint8Array>)
    await rest.until(() => rest.events.some(e => e.event === 'ready'))
    await rest.cancel()
    assert.ok(rest.changes().every(c => c.seq > (got.at(-1)?.seq ?? 0)))
    assert.deepEqual(kept([...got, ...rest.changes()]), await stored(a.headers))
  }
})

test('missed changes are read in pages bounded by rows and by stored bytes', async () => {
  const a = await testSignIn(app, platform)
  for (let i = 0; i < 3; i++) await main.ws.mutate(a.accountId, 'browser', Array.from({ length: 400 }, (_, j) => put('issues', `i-${i}-${j}`, { j })) as never)
  const small = await main.ws.missedSince(a.accountId, 0)
  assert.ok(!small.resync)
  assert.deepEqual((await Promise.all(small.pages.map(read => read()))).map(page => page.length), [1000, 200])

  const b = await testSignIn(app, platform)
  for (let i = 0; i < 9; i++) await main.ws.mutate(b.accountId, 'browser', [put('documents', `d-${i}`, { body: randomBytes(450_000).toString('base64') })] as never)
  const large = await main.ws.missedSince(b.accountId, 0)
  assert.ok(!large.resync)
  const pages = await Promise.all(large.pages.map(read => read()))
  assert.deepEqual(pages.flat().map(c => c.id), Array.from({ length: 9 }, (_, i) => `d-${i}`))
  assert.ok(pages.length >= 2 && pages.every(page => page.length <= 7), JSON.stringify(pages.map(page => page.length)))
  assert.deepEqual(await main.ws.missedSince(b.accountId, large.seq + 1), { resync: true })
  assert.deepEqual(await main.ws.missedSince(b.accountId, -1), { resync: true })
})

test('the stream reads the next page of missed changes only when most of the one before it was taken', async () => {
  const a = await testSignIn(app, platform)
  const read: number[] = []
  const page = (seqs: number[]) => async () => {
    read.push(seqs[0] ?? 0)
    return seqs.map((seq): Change => ({ seq, collection: 'documents', id: `d-${seq}`, op: 'put', data: { body: 'x'.repeat(600_000) }, rev: 1, deleted: false, origin: 'browser', mutationId: `m-${seq}` }))
  }
  const ws = { changesSince: main.ws.changesSince, subscribe: async () => () => {}, missedSince: async () => ({ resync: false as const, seq: 6, visibleSeq: 6, pages: [page([1, 2]), page([3, 4]), page([5, 6])] }) }
  const stream = changeStream(ws, a.accountId, 0, { shutdown: new AbortController().signal }, platform.log)
  const r = stream.getReader()
  const text = new TextDecoder()
  const next = async () => text.decode((await r.read()).value).slice(0, 40)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual(read, [1])
  assert.match(await next(), /open/)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual(read, [1])
  assert.match(await next(), /^id: 1\n/)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual(read, [1, 3])
  assert.match(await next(), /^id: 2\n/)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual(read, [1, 3])
  assert.match(await next(), /^id: 3\n/)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual(read, [1, 3, 5])
  assert.match(await next(), /^id: 4\n/)
  assert.match(await next(), /^id: 5\n/)
  assert.match(await next(), /^id: 6\n/)
  assert.match(await next(), /^event: ready\ndata: {"seq":6}/)
  assert.deepEqual(read, [1, 3, 5])
  await r.cancel()
})

test('a cursor the server never issued gets a resync event and the stream ends', async () => {
  const a = await testSignIn(app, platform)
  const res = await app.request('/api/sync/stream?after=999999999', { headers: a.headers })
  const s = reader(res.body as ReadableStream<Uint8Array>)
  await s.pump
  assert.ok(s.ended())
  assert.deepEqual(s.events.filter(e => e.event !== 'message').map(e => e.event), ['resync'])
})

test('account B never sees account A on any route', async () => {
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  const streamB = reader((await app.request('/api/sync/stream?after=0', { headers: b.headers })).body as ReadableStream<Uint8Array>)
  await streamB.until(() => streamB.events.some(e => e.event === 'ready'))
  await send(a.headers, [put('projects', 'secret', { name: 'A only' })])
  const bResults = await send(b.headers, [{ mutationId: 'b-1', collection: 'projects', id: 'secret', op: 'patch', data: { name: 'B was here' } }])
  assert.deepEqual(bResults.map(r => r.status === 'refused' && r.reason), ['not_found'])
  const snapB = (await (await app.request('/api/sync/snapshot', { headers: b.headers })).json()) as { records: unknown[] }
  assert.deepEqual(snapB.records, [])
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.deepEqual(streamB.changes(), [])
  const aSeq = ((await (await app.request('/api/sync/snapshot', { headers: a.headers })).json()) as { seq: number }).seq
  const peek = reader((await app.request(`/api/sync/stream?after=${aSeq - 1}`, { headers: b.headers })).body as ReadableStream<Uint8Array>)
  await peek.pump
  assert.deepEqual(peek.changes(), [])
  assert.ok(peek.events.some(e => e.event === 'resync'))
  await streamB.cancel()
  const snapA = (await (await app.request('/api/sync/snapshot', { headers: a.headers })).json()) as { records: Array<{ data: unknown }> }
  assert.deepEqual(snapA.records.map(r => r.data), [{ name: 'A only' }])
})

const naming = (headers: Record<string, string>, accountId: string) => ({ ...headers, 'x-legan-account': accountId })
const refusedAsSignedOut = async (res: Response) => {
  assert.equal(res.status, 401)
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'unauthenticated')
}

test('a page opened for account A that writes while the browser holds B\'s session gets 401, and nothing is written to A or B', async () => {
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  const res = await app.request('/api/sync/mutations', json(naming(b.headers, a.accountId), { mutations: [put('projects', 'stale', { name: 'from A' })] }))
  await refusedAsSignedOut(res)
  assert.deepEqual(await main.ws.changesSince(a.accountId, 0), { resync: false, seq: 0, changes: [], more: false })
  assert.deepEqual(await main.ws.changesSince(b.accountId, 0), { resync: false, seq: 0, changes: [], more: false })
})

test('a page opened for account A gets 401 under B\'s session when B\'s session was just read and is remembered', async () => {
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  assert.equal((await app.request('/api/sync/snapshot', { headers: b.headers })).status, 200)
  await refusedAsSignedOut(await app.request('/api/sync/snapshot', { headers: naming(b.headers, a.accountId) }))
  await refusedAsSignedOut(await app.request('/api/sync/mutations', json(naming(b.headers, a.accountId), { mutations: [put('projects', 'stale', { name: 'from A' })] })))
  assert.deepEqual(await main.ws.changesSince(b.accountId, 0), { resync: false, seq: 0, changes: [], more: false })
})

test('a page that names the account of the browser\'s session, or names none, syncs as before', async () => {
  const b = await testSignIn(app, platform)
  const [named] = await send(naming(b.headers, b.accountId), [put('projects', 'named', { name: 'named' })])
  const [plain] = await send(b.headers, [put('projects', 'plain', { name: 'plain' })])
  assert.deepEqual([named?.status, plain?.status], ['applied', 'applied'])
  const snap = (await (await app.request('/api/sync/snapshot', { headers: naming(b.headers, b.accountId) })).json()) as { records: Array<{ id: string }> }
  assert.deepEqual(snap.records.map(r => r.id).toSorted(), ['named', 'plain'])
})

test('a stream whose address names account A gets 401 under B\'s session, and one naming B opens', async () => {
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  await refusedAsSignedOut(await app.request(`/api/sync/stream?after=0&account=${a.accountId}`, { headers: b.headers }))
  const res = await app.request(`/api/sync/stream?after=0&account=${b.accountId}`, { headers: b.headers })
  assert.equal(res.status, 200)
  const s = reader(res.body as ReadableStream<Uint8Array>)
  await s.until(() => s.events.some(e => e.event === 'ready'))
  await s.cancel()
})

test('a stream sends a named ping event every 15 seconds, which a browser hands to the page', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const a = await testSignIn(app, platform)
  const s = reader((await app.request('/api/sync/stream?after=0', { headers: a.headers })).body as ReadableStream<Uint8Array>)
  await s.until(() => s.events.some(e => e.event === 'ready'))
  t.mock.timers.tick(14_999)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(!s.events.some(e => e.event === 'ping'))
  t.mock.timers.tick(1)
  await s.until(() => s.events.some(e => e.event === 'ping'))
  t.mock.timers.tick(15_000)
  await s.until(() => s.events.filter(e => e.event === 'ping').length === 2)
  assert.deepEqual(s.events.filter(e => e.event === 'ping').map(e => e.data), ['{}', '{}'])
  assert.ok(!s.events.some(e => e.comment === 'heartbeat'))
  await s.cancel()
})

test('over real HTTP, a client that goes away and a server that shuts down both end the stream and leave no listener', async () => {
  const own = await boot()
  const server = serve({ fetch: own.app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const a = await testSignIn(own.app, own.platform)

  const gone = new AbortController()
  const first = await fetch(`${base}/api/sync/stream?after=0`, { headers: a.headers, signal: gone.signal })
  const s1 = reader(first.body as ReadableStream<Uint8Array>)
  await s1.until(() => s1.events.some(e => e.event === 'ready'))
  assert.equal(own.ws.listenerCount(), 1)
  gone.abort()
  await waitFor(() => own.ws.listenerCount() === 0)

  const second = await fetch(`${base}/api/sync/stream?after=0`, { headers: a.headers })
  const s2 = reader(second.body as ReadableStream<Uint8Array>)
  await s2.until(() => s2.events.some(e => e.event === 'ready'))
  assert.equal(own.ws.listenerCount(), 1)
  const closing = own.platform.close()
  await s2.pump
  assert.ok(s2.ended())
  assert.equal(own.ws.listenerCount(), 0)
  await closing
  server.close()
})

test('a change made through one server process reaches a stream held by another on the same database', async t => {
  const other = await boot(platform.database)
  t.after(() => other.platform.close())
  const a = await testSignIn(app, platform)
  const s = reader((await other.app.request('/api/sync/stream?after=0', { headers: a.headers })).body as ReadableStream<Uint8Array>)
  await s.until(() => s.events.some(e => e.event === 'ready'))
  await send(a.headers, [put('projects', 'cross', { via: 'process one' })])
  await s.until(() => s.changes().length === 1)
  assert.deepEqual(s.changes()[0]?.data, { via: 'process one' })
  await s.cancel()
  await waitFor(() => other.ws.listenerCount() === 0)
})

test('snapshot sets ETag and answers 304 for matching If-None-Match or ?after= cursor', async t => {
  platform.config.edgeSecret = new Secret('test-key')
  t.after(() => { platform.config.edgeSecret = null })
  const a = await testSignIn(app, platform)
  await send(a.headers, [put('projects', 'etag-1', { name: 'First' })])
  const snap = await app.request('/api/sync/snapshot', { headers: a.headers })
  assert.equal(snap.status, 200)
  assert.equal(snap.headers.get('cache-control'), 'no-store')
  const body = (await snap.json()) as { seq: number; records: unknown[] }
  const etag = snap.headers.get('etag')
  assert.ok(etag && etag !== `W/"${body.seq}"`)

  const notModified = await app.request('/api/sync/snapshot', { headers: { ...a.headers, 'if-none-match': etag ?? '' } })
  assert.equal(notModified.status, 304)
  assert.equal(notModified.headers.get('etag'), etag)
  assert.equal(notModified.headers.get('cache-control'), 'no-store')

  const byAfter = await app.request(`/api/sync/snapshot?after=${body.seq}`, { headers: a.headers })
  assert.equal(byAfter.status, 304)
  assert.equal(byAfter.headers.get('etag'), etag)

  await send(a.headers, [put('projects', 'etag-2', { name: 'Second' })])
  const refreshed = await app.request('/api/sync/snapshot', { headers: { ...a.headers, 'if-none-match': etag ?? '' } })
  assert.equal(refreshed.status, 200)
  const nextBody = (await refreshed.json()) as { seq: number; records: unknown[] }
  assert.ok(nextBody.seq > body.seq)
  assert.notEqual(refreshed.headers.get('etag'), etag)
  assert.equal(nextBody.records.length, 2)

  const refreshedAfter = await app.request(`/api/sync/snapshot?after=${body.seq}`, { headers: a.headers })
  assert.equal(refreshedAfter.status, 200)
  assert.equal(((await refreshedAfter.json()) as { seq: number }).seq, nextBody.seq)
})

async function waitFor(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}


test('a logout ends the live connections of that session and of no other', async () => {
  const out = await testSignIn(app, platform)
  const stays = await testSignIn(app, platform)
  const listen = async (headers: Record<string, string>) => {
    const stream = reader((await app.request('/api/sync/stream?after=0', { headers })).body as ReadableStream<Uint8Array>)
    await stream.until(() => stream.events.some(event => event.event === 'ready'))
    return stream
  }
  const [ended, open] = [await listen(out.headers), await listen(stays.headers)]
  assert.equal((await app.request('/api/auth/sign-out', { method: 'POST', headers: out.headers })).status, 204)
  await ended.until(ended.ended)
  assert.equal((await app.request('/api/sync/stream?after=0', { headers: out.headers })).status, 401)
  await send(stays.headers, [put('projects', 'after-logout', { name: 'Still here' })])
  await open.until(() => open.changes().length === 1)
  assert.equal(open.ended(), false)
  await open.cancel()
})

const cookies = (res: Response) => res.headers.getSetCookie().map(line => line.split(';')[0] ?? '')

const LIVE_BEAT_MS = 15_000

test('a live connection from before the switch ends, at the next request or the next beat, and one from after it stays', async t => {
  const edgeSecret = 'edge-secret-0123456789-abcdefghijkl'
  const jobs: Array<() => unknown> = []
  const shared = { ...(await testPlatform({ edgeSecret, taskOrigin: TEST_TASK_ORIGIN })), every: (ms: number, job: () => unknown) => void (ms === LIVE_BEAT_MS && jobs.push(job)) }
  t.after(() => shared.close())
  await migrate(shared.db, [identity, workspace])
  const switched = createApp([identity, workspace], shared)
  const ask = async (path: string, said: string, cookie = '', body?: unknown) =>
    switched.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-legan-edge': edgeSecret, 'x-legan-origin': TEST_SITE_ORIGIN, 'x-legan-sign-in': said, origin: TEST_SITE_ORIGIN, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const signIn = async (said: string) => {
    shared.clock.advance(61_000)
    await ask('/api/auth/start', said, '', { email: 'ada@example.com' })
    const code = shared.mail.sent.at(-1)?.text.match(/^(\d{6})$/m)?.[1]
    const res = await ask('/api/auth/verify', said, '', { email: 'ada@example.com', code })
    return cookies(res).join('; ')
  }
  const listen = async (said: string, cookie: string) => {
    const res = await ask('/api/sync/stream?after=0', said, cookie)
    assert.equal(res.status, 200)
    const stream = reader(res.body as ReadableStream<Uint8Array>)
    await stream.until(() => stream.events.some(event => event.event === 'ready'))
    return stream
  }
  const beat = async () => {
    for (const job of jobs) await job()
  }
  const asksOnBeat = async () => {
    const { query } = shared.db
    let asked = 0
    shared.db.query = (sql, params) => {
      asked++
      return query(sql, params)
    }
    await beat()
    shared.db.query = query
    return asked
  }

  const old = await signIn('anywhere')
  const byRequest = await listen('anywhere', old)
  await beat()
  assert.equal(byRequest.ended(), false)
  shared.clock.advance(1000)
  const since = shared.clock.now().getTime()
  const split = `site;since=${since}`
  const fresh = await signIn(split)
  await byRequest.until(byRequest.ended)
  assert.equal((await ask('/api/sync/stream?after=0', split, old)).status, 401)
  const stays = await listen(split, fresh)
  await beat()
  await ask('/api/auth/session', split, fresh)
  assert.equal(stays.ended(), false)

  const back = await listen('anywhere', old)
  await beat()
  assert.equal(back.ended(), false)
  shared.clock.advance(1000)
  const elsewhere = createApp([identity, workspace], { ...shared, every: () => {} })
  await elsewhere.request('/api/auth/handover/begin', { headers: { 'x-legan-edge': edgeSecret, 'x-legan-sign-in': `site;since=${shared.clock.now().getTime()}` } })
  assert.equal(back.ended(), false)
  await beat()
  await Promise.all([back, stays].map(stream => stream.until(stream.ended)))

  assert.equal(await asksOnBeat(), 0, 'nothing is open')
  const left = await listen('anywhere', old)
  assert.equal(await asksOnBeat(), 1)
  await left.cancel()
  assert.equal(await asksOnBeat(), 0, 'a closed connection is forgotten')
})

async function twoAddresses(t: test.TestContext) {
  const edgeSecret = 'edge-secret-0123456789-abcdefghijkl'
  const jobs: Array<() => unknown> = []
  const shared = { ...(await testPlatform({ edgeSecret, taskOrigin: TEST_TASK_ORIGIN })), every: (_ms: number, job: () => unknown) => void jobs.push(job) }
  t.after(() => shared.close())
  await migrate(shared.db, [identity, workspace])
  const server = createApp([identity, workspace], shared)
  const elsewhere = createApp([identity, workspace], { ...shared, every: () => {} })
  const said = `site;since=${shared.clock.now().getTime()}`
  const beat = async () => {
    for (const job of jobs) await job()
  }
  const ask = async (origin: string, path: string, cookie = '', body?: unknown, at = server, method = body === undefined ? 'GET' : 'POST') =>
    at.request(path, {
      method,
      headers: { 'x-legan-edge': edgeSecret, 'x-legan-origin': origin, 'x-legan-sign-in': said, origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const signIn = async (email: string, held = '', at = server) => {
    shared.clock.advance(721_000)
    await ask(TEST_SITE_ORIGIN, '/api/auth/start', held, { email })
    const code = shared.mail.sent.at(-1)?.text.match(/^(\d{6})$/m)?.[1]
    const [session = '', family = ''] = cookies(await ask(TEST_SITE_ORIGIN, '/api/auth/verify', held, { email, code }, at))
    await ask(TEST_SITE_ORIGIN, '/api/auth/workspace', `${session}; ${family}`, { name: email.split('@')[0] })
    return { session, family }
  }
  const handOver = async ({ session, family }: { session: string; family: string }) => {
    const begun = await ask(TEST_TASK_ORIGIN, '/api/auth/handover/begin')
    const [round = ''] = cookies(begun)
    const issued = await ask(TEST_SITE_ORIGIN, new URL(begun.headers.get('location') ?? '').href.replace(TEST_SITE_ORIGIN, ''), `${session}; ${family}`)
    const finished = await ask(TEST_TASK_ORIGIN, (issued.headers.get('location') ?? '').replace(TEST_TASK_ORIGIN, ''), `${round}; ${family}`)
    return cookies(finished).find(cookie => cookie.startsWith('__Host-legan_session=')) ?? ''
  }
  const listen = async (cookie: string) => {
    const res = await ask(TEST_TASK_ORIGIN, '/api/sync/stream?after=0', cookie)
    assert.equal(res.status, 200)
    const stream = reader(res.body as ReadableStream<Uint8Array>)
    await stream.until(() => stream.events.some(event => event.event === 'ready'))
    return stream
  }
  return { shared, elsewhere, beat, ask, signIn, handOver, listen }
}

test('a live connection ends when its browser belongs to someone else now, at the next request or the next beat', async t => {
  const { shared, elsewhere, beat, ask, signIn, handOver, listen } = await twoAddresses(t)
  const ada = await signIn('ada@example.com')
  const adaAtTask = await handOver(ada)
  assert.equal((await ask(TEST_TASK_ORIGIN, '/api/sync/stream?after=0', adaAtTask)).status, 401)
  const open = await listen(`${adaAtTask}; ${ada.family}`)
  await beat()
  assert.equal(open.ended(), false)

  const ben = await signIn('ben@example.com')
  assert.equal(open.ended(), false)
  const inMemory = () => ask(TEST_TASK_ORIGIN, '/api/sync/snapshot', `${adaAtTask}; ${ada.family}`)
  assert.equal((await inMemory()).status, 200)
  assert.equal((await ask(TEST_TASK_ORIGIN, '/api/sync/snapshot', `${adaAtTask}; ${ben.family}`)).status, 401, 'also when the answer is remembered')
  await open.until(open.ended)

  const again = await listen(`${adaAtTask}; ${ada.family}`)
  await signIn('cy@example.com', ada.family, elsewhere)
  assert.equal(again.ended(), false)
  await beat()
  await again.until(again.ended)
  shared.clock.advance(6000)
  assert.equal((await inMemory()).status, 401)
})

test('ending another session ends its live connection at an app too, and leaves the current one open', async t => {
  const { beat, ask, signIn, handOver, listen } = await twoAddresses(t)
  const [laptop, phone] = [await signIn('ada@example.com'), await signIn('ada@example.com')]
  const atTask = async (person: typeof laptop) => `${await handOver(person)}; ${person.family}`
  const [laptopAtTask, phoneAtTask] = [await atTask(laptop), await atTask(phone)]
  const [stays, ends] = [await listen(laptopAtTask), await listen(phoneAtTask)]
  const { sessions } = (await (await ask(TEST_TASK_ORIGIN, '/api/auth/sessions', laptopAtTask)).json()) as { sessions: { id: string; current: boolean }[] }
  assert.deepEqual(sessions.map(session => session.current), [true, false])
  assert.equal((await ask(TEST_TASK_ORIGIN, `/api/auth/sessions/${sessions[1]?.id}`, laptopAtTask, undefined, undefined, 'DELETE')).status, 204)
  await ends.until(ends.ended)
  assert.equal((await ask(TEST_TASK_ORIGIN, '/api/sync/snapshot', phoneAtTask)).status, 401)
  assert.equal((await ask(TEST_SITE_ORIGIN, '/api/auth/session', `${phone.session}; ${phone.family}`)).status, 401)
  await beat()
  assert.equal(stays.ended(), false)
  await stays.cancel()
})

test('a server without a signing key answers every snapshot request with a new snapshot', async () => {
  const a = await testSignIn(app, platform)
  const response = await app.request('/api/sync/snapshot?after=0', { headers: { ...a.headers, 'if-none-match': '*' } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('etag'), null)
})

for (const collection of ['computers', 'agentAccounts', 'aiSources', 'hubs', 'hubUses']) {
  test(`each person sees their own changes to ${collection} through deletion`, async t => {
    const a = await testSignIn(app, platform)
    const b = await testSignIn(app, platform)
    main.members.set(b.accountId, a.accountId)
    platform.config.edgeSecret = new Secret('test-key')
    t.after(() => { platform.config.edgeSecret = null })
    main.ws.policy(collection, { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
    const write = async (id: string, person: AccountId, op: 'put' | 'delete' = 'put') => {
      const [result] = await main.ws.mutate(a.accountId, 'server:machines', [{ mutationId: `machines:${id}:${op}`, collection, id, ...(op === 'put' ? { op, person, data: { person: 'label' } } : { op }) }])
      assert.ok(result?.status === 'applied')
      return result.seq
    }
    const load = (who: typeof a, tag = '', query = '') => app.request('/api/sync/snapshot' + query, { headers: { ...who.headers, 'if-none-match': tag } })
    const list = async (who: typeof a, ids: string[], seq: number) => {
      const response = await load(who)
      const body = await response.json() as { seq: number; records: { id: string }[] }
      assert.deepEqual([body.records.map(r => r.id), body.seq], [ids, seq])
      const tag = response.headers.get('etag')
      assert.ok(tag && !tag.includes(who.accountId))
      return tag
    }
    const first = await write('first', a.accountId)
    const tag = await list(a, ['first'], first)
    const next = await write('second', b.accountId)
    const other = await list(b, ['second'], next)
    assert.equal((await load(a, tag)).status, 304)
    assert.equal((await load(a, `W/"${first}"`)).status, 304)
    assert.equal((await load(b, tag)).status, 200)
    assert.equal((await load(b, '*')).status, 200)
    assert.equal((await load(b, '', '?after=' + next)).status, 200)
    const last = await write('first', a.accountId, 'delete')
    assert.equal((await load(b, other)).status, 304)
    await list(a, [], last)
    const end = await write('second', b.accountId, 'delete')
    for (const [who, ids, seq] of [[a, [first, last], last], [b, [next, end], end]] as const) {
      const stream = reader((await app.request('/api/sync/stream?after=0', { headers: who.headers })).body!)
      try {
        await stream.until(() => stream.events.some(e => e.event === 'ready'))
        assert.deepEqual(stream.changes().map(c => c.seq), ids)
        assert.equal(stream.events.find(e => e.event === 'ready')?.data, JSON.stringify({ seq }))
      } finally {
        await stream.cancel()
      }
    }
  })
}

test('a computer record belongs to the workspace owner by default', async () => {
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  main.members.set(b.accountId, a.accountId)
  await platform.db.query("insert into workspace_records (account_id, collection, id, data, rev) values ($1, 'computers', 'old', '{}', 1)", [a.accountId])
  await platform.db.query("insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at) values ($1, 'computers', 'old', 'put', '{}', 1, 'server:machines', 'machines:old', now())", [a.accountId])
  for (const who of [a, b]) {
    const response = await app.request('/api/sync/snapshot', { headers: who.headers })
    const snapshot = await response.json() as { records: unknown[]; seq: number }
    assert.equal(snapshot.records.length, who === a ? 1 : 0)
    assert.equal(snapshot.seq > 0, who === a)
  }
})

test('two people at the same revision each have their own snapshot validator', async t => {
  const a = await testSignIn(app, platform)
  const b = await testSignIn(app, platform)
  main.members.set(b.accountId, a.accountId)
  platform.config.edgeSecret = new Secret('test-key')
  t.after(() => { platform.config.edgeSecret = null })
  await send(a.headers, [put('projects', 'shared', { name: 'Shared' })])
  const load = (who: typeof a, tag = '', query = '') => app.request('/api/sync/snapshot' + query, { headers: { ...who.headers, 'if-none-match': tag } })
  const first = await load(a)
  const second = await load(b)
  const { seq } = await first.json() as { seq: number }
  assert.equal((await second.json() as { seq: number }).seq, seq)
  const one = first.headers.get('etag')
  const two = second.headers.get('etag')
  assert.ok(one && two && one !== two)
  assert.equal((await load(a, two)).status, 200)
  assert.equal((await load(b, one)).status, 200)
  assert.equal((await load(b, two)).status, 304)
  assert.equal((await load(b, `W/"${seq}"`)).status, 200)
  for (const value of ['broken', String(seq), String(seq + 1)]) assert.equal((await load(b, '', '?after=' + value)).status, 200)
  platform.config.edgeSecret = new Secret('another-key')
  assert.equal((await load(b, two)).status, 200)
})

for (const name of ['runs', 'channels', 'factory', 'machines', 'workspace', 'documents']) test(`a change from a page leaves server ids to ${name}`, async () => {
  const a = await testSignIn(app, platform)
  const mutations = [put('projects', 'one', {}), { ...put('projects', 'two', {}), mutationId: name + ':one' }]
  const before = await main.ws.snapshot(a.accountId)
  const res = await app.request('/api/sync/mutations', json(a.headers, { mutations }))
  assert.equal(res.status, 400)
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'invalid_request')
  assert.deepEqual(await main.ws.snapshot(a.accountId), before)
})

test('a saved change can be sent again by a page opened earlier', async () => {
  const a = await testSignIn(app, platform)
  const changes = ['m-a', 'm-b.2', 'm-c.ask', 'm-d:entry'].map(mutationId => ({ ...put('projects', mutationId, {}), mutationId }))
  assert.ok((await send(a.headers, changes)).every(r => r.status === 'applied'))
  assert.ok((await send(a.headers, changes)).every(r => r.status === 'duplicate'))
})
