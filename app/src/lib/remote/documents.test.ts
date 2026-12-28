import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import type { SaveAnswer, SaveEvent, SaveInput, SaverApi, SaverClient } from './documents.ts'
import { createSaver } from './documents.ts'
import type { Data } from './records.ts'
import type { TabLocks } from './tabs.ts'

type Stored = { rev: number; data: Data }

type FakeClient = SaverClient & {
  released: [string, Data | undefined, number | undefined][]
  edit(id: string, fields: Data): void
  setRev(id: string, n: number): void
}

const statusOf = (error: unknown) => (error as { status?: number }).status

function fakeClient(records: Record<string, Stored>): FakeClient {
  const held = new Map<string, { fields: Data; baseRev: number | undefined }>()
  const listeners = new Set<(collection: string, id: string) => void>()
  const released: FakeClient['released'] = []
  let rev: Record<string, number> = Object.fromEntries(Object.entries(records).map(([id, r]) => [id, r.rev]))
  const fake = {
    released,
    edit(id: string, fields: Data) {
      held.set(id, { fields: { ...held.get(id)?.fields, ...fields }, baseRev: held.get(id)?.baseRev ?? rev[id] })
      for (const fn of listeners) fn('documents', id)
    },
    setRev(id: string, n: number) {
      rev = { ...rev, [id]: n }
    },
    busy: () => false,
    landing: () => null,
    sentText: () => () => {},
    mayLand: () => [],
    whenChecked: () => null,
    undone: () => null,
    typing: () => false,
    idle: async () => {},
    parked: () => ({}),
    answering: () => false,
    held(collection: string, id: string) {
      const h = held.get(id)
      return h ? { fields: { ...h.fields }, baseRev: h.baseRev, data: { ...records[id]!.data, ...h.fields }, base: Object.fromEntries(Object.keys(h.fields).map(f => [f, records[id]!.data[f]])) } : null
    },
    copy: (collection: string, id: string) => ({ data: { ...records[id]!.data }, rev: rev[id] }),
    current: (collection: string, id: string) => ({ data: { ...records[id]!.data, ...held.get(id)?.fields }, rev: rev[id] }),
    reached: async () => {},
    release(collection: string, id: string, sent?: Data, n?: number) {
      released.push([id, sent, n])
      const h = held.get(id)
      if (!h) return
      if (!sent) return void held.delete(id)
      for (const [f, v] of Object.entries(sent)) if (h.fields[f] === v) delete h.fields[f]
      if (!Object.keys(h.fields).length) held.delete(id)
      else h.baseRev = n
    },
    onHeld(fn: (collection: string, id: string) => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
  return fake as unknown as FakeClient
}

function fakeTimers() {
  const queue = new Map<unknown, { fn: () => void; ms: number }>()
  let next = 0
  return {
    setTimer: (fn: () => void, ms: number) => (queue.set(++next, { fn, ms }), next),
    clearTimer: (id: unknown) => queue.delete(id),
    async run() {
      const all = [...queue.values()]
      queue.clear()
      for (const t of all) t.fn()
      await new Promise(resolve => setTimeout(resolve, 0))
    },
    get size() {
      return queue.size
    },
  }
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T | 'stuck'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<'stuck'>(resolve => { timer = setTimeout(() => resolve('stuck'), ms) })])
  } finally {
    clearTimeout(timer)
  }
}

const deck = { rev: 4, data: { id: 'k', kind: 'deck', title: 'Deck', slides: ['s1'], body: [] } }
const doc = { rev: 7, data: { id: 'd', title: 'Doc', body: ['b1'] } }

test('an edit is saved once after a pause with the base rev it started from, and the held copy is released at the saved rev', async () => {
  const client = fakeClient({ k: structuredClone(deck), d: structuredClone(doc) })
  const calls: [string, SaveInput][] = []
  const events: SaveEvent[] = []
  const timers = fakeTimers()
  let n = 0
  const api: SaverApi = { documents: { save: async (id, input) => (calls.push([id, input]), { status: 'saved', rev: 9, version: { n: 3 } }) } }
  createSaver({ client, api, emit: e => events.push(e), ...timers, requestId: () => `req-${++n}` })

  const slides = ['s2']
  client.edit('k', { slides: ['s1b'] })
  client.edit('k', { slides })
  client.edit('d', { body: ['b2'] })
  assert.equal(timers.size, 2, 'one pending save per document')
  await timers.run()
  assert.deepEqual(calls, [
    ['k', { requestId: 'req-1', baseRev: 4, slides }],
    ['d', { requestId: 'req-2', baseRev: 7, body: ['b2'] }],
  ])
  assert.deepEqual(client.released.map(([id, , rev]) => [id, rev]), [['k', 9], ['d', 9]])
  assert.equal(client.held('documents', 'k'), null)
  assert.deepEqual(events.map(e => [e.id, e.status, e.newVersion]), [['k', 'saved', false], ['d', 'saved', false]])
})

test('Save version sends newVersion with the current content even when nothing is waiting, and a conflict drops the held copy', async () => {
  const client = fakeClient({ k: structuredClone(deck) })
  const calls: SaveInput[] = []
  const events: SaveEvent[] = []
  const timers = fakeTimers()
  let answer = { status: 'saved', rev: 5, version: { n: 2 } }
  const api: SaverApi = { documents: { save: async (id, input) => (calls.push(input), answer) } }
  const saver = createSaver({ client, api, emit: e => events.push(e), ...timers, requestId: () => 'req' })

  const first = await saver.save('k', { newVersion: true })
  assert.equal(first?.version?.n, 2)
  assert.deepEqual(calls[0], { requestId: 'req', baseRev: 4, slides: ['s1'], newVersion: true })

  client.edit('k', { slides: ['mine'] })
  answer = { status: 'conflict', rev: 6, version: { n: 3 } }
  const second = await saver.save('k', { newVersion: true })
  assert.equal(second?.status, 'conflict')
  assert.equal(timers.size, 0, 'Save version took the waiting edit')
  assert.deepEqual(client.released.at(-1), ['k', { slides: ['mine'] }, undefined])
  assert.equal(client.held('documents', 'k'), null)
  assert.deepEqual(events.map(e => [e.status, e.version?.n]), [['saved', 2], ['conflict', 3]])
  assert.equal(await saver.flush('k'), null, 'nothing left to save')
})

test('a lost connection retries the same request, and a refusal keeps the edit and says why', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const ids: string[] = []
  const events: SaveEvent[] = []
  let fail = 2
  const api: SaverApi = { documents: { save: async (id, input) => {
    ids.push(input.requestId)
    if (fail-- > 0) throw Object.assign(new Error('offline'), { code: 'network' })
    return { status: 'saved', rev: 8, version: { n: 1 } }
  } } }
  let n = 0
  const saver = createSaver({ client, api, emit: e => events.push(e), ...fakeTimers(), wait: async () => {}, requestId: () => `req-${++n}` })
  client.edit('d', { body: ['b2'] })
  await saver.flush('d')
  assert.deepEqual(ids, ['req-1', 'req-1', 'req-1'])

  const refusing: SaverApi = { documents: { save: async () => { throw Object.assign(new Error('This document is too large to save.'), { code: 'too_large' }) } } }
  const other = createSaver({ client, api: refusing, emit: e => events.push(e), ...fakeTimers(), wait: async () => {} })
  client.edit('d', { body: ['huge'] })
  await assert.rejects(other.flush('d'), /too large/)
  assert.deepEqual(client.held('documents', 'd')?.fields, { body: ['huge'] })
  assert.equal(events.at(-1)?.status, 'error')
})

test('saves of one document run one after another, so the second starts from the first one’s rev', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const order: number[] = []
  let release: (value?: unknown) => void = () => {}
  const gate = new Promise(resolve => { release = resolve })
  const api: SaverApi = { documents: { save: async (id, input) => {
    order.push(input.baseRev)
    if (order.length === 1) await gate
    return { status: 'saved', rev: input.baseRev + 1, version: { n: order.length } }
  } } }
  const saver = createSaver({ client, api, ...fakeTimers() })
  client.edit('d', { body: ['one'] })
  const a = saver.save('d')
  await new Promise(resolve => setTimeout(resolve, 0))
  client.edit('d', { body: ['two'] })
  const b = saver.save('d')
  release()
  await Promise.all([a, b])
  assert.deepEqual(order, [7, 8])
})

test('hiding the page sends waiting edits at once with keepalive, and the next save of the same content reuses its requestId', async () => {
  const client = fakeClient({ k: structuredClone(deck), d: structuredClone(doc) })
  const calls: [string, string, number, boolean][] = []
  const timers = fakeTimers()
  let n = 0
  let answer: ((value: unknown) => void) | null = null
  const api: SaverApi = { documents: { save: (id, input, options) => (calls.push([id, input.requestId, input.baseRev, options?.keepalive ?? false]), new Promise(resolve => { answer = resolve })) } }
  const saver = createSaver({ client, api, ...timers, requestId: () => `req-${++n}` })

  client.edit('k', { slides: ['s2'] })
  saver.hide()
  assert.deepEqual(calls, [['k', 'req-1', 4, true]], 'sent before any await')
  assert.equal(timers.size, 0, 'the pending timer is gone')

  saver.hide()
  assert.deepEqual(calls[1], ['k', 'req-1', 4, true], 'hiding again resends the same request')
  answer!({ status: 'saved', rev: 5, version: { n: 2 } })
  await new Promise(resolve => setTimeout(resolve, 0))
})

test('a save after an unanswered keepalive save of the same content uses the same requestId, and new content gets a new one', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const calls: [string, boolean][] = []
  let n = 0
  const api: SaverApi = { documents: { save: async (id, input, options) => {
    calls.push([input.requestId, options?.keepalive ?? false])
    if (options?.keepalive) throw Object.assign(new Error('offline'), { code: 'network' })
    return { status: 'saved', rev: 8, version: { n: 1 } }
  } } }
  const saver = createSaver({ client, api, ...fakeTimers(), retries: [], requestId: () => `req-${++n}` })
  client.edit('d', { body: ['b2'] })
  await saver.hide()
  await saver.flush('d')
  assert.deepEqual(calls, [['req-1', true], ['req-1', false]])

  client.edit('d', { body: ['b3'] })
  await saver.flush('d')
  assert.equal(calls.at(-1)?.[0], 'req-2')
})

test('content too big for keepalive falls back to a normal save', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const calls: boolean[] = []
  const api: SaverApi = { documents: { save: async (id, input, options) => (calls.push(options?.keepalive ?? false), { status: 'saved', rev: 8, version: { n: 1 } }) } }
  const saver = createSaver({ client, api, ...fakeTimers(), keepaliveBytes: 50 })
  client.edit('d', { body: ['x'.repeat(200)] })
  await saver.hide()
  assert.deepEqual(calls, [false])
  assert.equal(client.held('documents', 'd'), null)
})

test('a save that changes nothing answers the same version and rev, and is released at once without waiting for the stream', async () => {
  const client = fakeClient({ k: structuredClone(deck) })
  client.reached = (collection, id, rev) => (rev <= 4 ? Promise.resolve() : new Promise(() => {}))
  const events: SaveEvent[] = []
  const api: SaverApi = { documents: { save: async () => ({ status: 'saved', rev: 4, version: { n: 1, rev: 4 } }) } }
  const saver = createSaver({ client, api, emit: e => events.push(e), ...fakeTimers(), settleWithin: 60_000, wait: ms => (ms >= 60_000 ? new Promise(() => {}) : Promise.resolve()) })

  client.edit('k', { slides: ['same as version 1'] })
  const autosave = await within(saver.flush('k'), 200)
  assert.notEqual(autosave, 'stuck')
  const saved = autosave as SaveAnswer
  assert.deepEqual([saved.status, saved.rev, saved.version?.n], ['saved', 4, 1])
  assert.equal(client.held('documents', 'k'), null)
  assert.deepEqual(client.released.at(-1), ['k', { slides: ['same as version 1'] }, 4])

  const kept = await within(saver.save('k', { newVersion: true }), 200)
  assert.notEqual(kept, 'stuck', 'a Save version with nothing new does not wait either')
  assert.equal((kept as SaveAnswer).version?.n, 1)
  assert.deepEqual(events.map(e => [e.status, e.version?.n, e.newVersion]), [['saved', 1, false], ['saved', 1, true]])
})

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    get length() { return data.size },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: unknown) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
  }
}

const refused = (status: number) => Object.assign(new Error(''), { code: `http_${status}`, status })

test('a save the server refuses for now with 500, 502, 503, 408 or 429 is retried with the same request until it lands', async () => {
  for (const status of [500, 502, 503, 408, 429]) {
    const client = fakeClient({ d: structuredClone(doc) })
    const ids: string[] = []
    const events: SaveEvent[] = []
    const pauses: number[] = []
    let fail = 3
    const api: SaverApi = { documents: { save: async (id, input) => {
      ids.push(input.requestId)
      if (fail-- > 0) throw refused(status)
      return { status: 'saved', rev: 8, version: { n: 1 } }
    } } }
    const saver = createSaver({ client, api, emit: e => events.push(e), ...fakeTimers(), wait: async ms => void pauses.push(ms), requestId: () => 'req-1' })
    client.edit('d', { body: ['b2'] })
    const result = await saver.flush('d')
    assert.equal(result?.status, 'saved', `answered ${status}`)
    assert.deepEqual(ids, ['req-1', 'req-1', 'req-1', 'req-1'])
    assert.ok(pauses.every((ms, i) => i === 0 || ms >= pauses[i - 1]!), 'the wait grows')
    assert.equal(client.held('documents', 'd'), null)
    assert.equal(events.some(e => e.status === 'error'), false, 'no refusal is told while it can still land')
  }
})

test('online retries a waiting document immediately with the same request and clears the offline state', async t => {
  const client = fakeClient({ d: structuredClone(doc) })
  const reports = new EventTarget()
  const sent: number[] = []
  const ids: string[] = []
  let elapsed = 0
  const timer = Promise.withResolvers<void>()
  const waits: number[] = []
  const api: SaverApi = { documents: { save: async (_, input) => {
    sent.push(elapsed)
    ids.push(input.requestId)
    if (sent.length === 1) throw Object.assign(new Error('offline'), { code: 'network' })
    return { status: 'saved', rev: 8, version: { n: 1 } }
  } } }
  const saver = createSaver({
    client, api, ...fakeTimers(),
    online(fn) {
      reports.addEventListener('online', fn)
      return () => reports.removeEventListener('online', fn)
    },
    wait(ms) {
      waits.push(ms)
      return timer.promise
    },
  })
  t.after(() => saver.stop())
  client.edit('d', { body: ['b2'] })
  const saving = saver.save('d')
  await setImmediate()
  assert.equal(saver.unreachable(), true)
  assert.deepEqual(waits, [1000])
  reports.dispatchEvent(new Event('online'))
  reports.dispatchEvent(new Event('online'))
  await setImmediate()
  elapsed += waits[0]!
  timer.resolve()
  await setImmediate()
  assert.deepEqual(sent, [0, 0])
  assert.equal(ids[1], ids[0])
  assert.equal(saver.unreachable(), false)
  assert.equal((await saving)?.status, 'saved')
  assert.equal(client.released.length, 1)
})

test('stopping the document saver during a retry wait or a send leaves no online listener', async () => {
  for (const waiting of [true, false]) {
    const client = fakeClient({ d: structuredClone(doc) })
    const post = Promise.withResolvers<SaveAnswer>()
    const timer = Promise.withResolvers<void>()
    let listeners = 0
    let sent = false
    const saver = createSaver({
      client, ...fakeTimers(),
      api: { documents: { save: () => {
        sent = true
        return post.promise
      } } },
      wait: () => timer.promise,
      online() {
        listeners++
        return () => { listeners-- }
      },
    })
    client.edit('d', { body: ['b2'] })
    const saving = assert.rejects(saver.save('d'), { code: 'network' })
    assert.ok(sent)
    if (!waiting) saver.stop()
    post.reject(Object.assign(new Error('offline'), { code: 'network' }))
    await setImmediate()
    if (waiting) {
      assert.equal(listeners, 1)
      saver.stop()
    }
    assert.equal(listeners, 0)
    timer.resolve()
    await saving
  }
})

test('a lost connection keeps retrying past the first few waits instead of giving up', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  let fail = 12
  const api: SaverApi = { documents: { save: async () => {
    if (fail-- > 0) throw Object.assign(new Error('offline'), { code: 'network', status: 0 })
    return { status: 'saved', rev: 8, version: { n: 1 } }
  } } }
  const saver = createSaver({ client, api, ...fakeTimers(), wait: async () => {} })
  client.edit('d', { body: ['b2'] })
  assert.equal((await saver.save('d'))?.status, 'saved')
})

test('an edit the server refuses with 500 forever is still on the device after the page closes and opens again', async () => {
  const storage = memoryStorage()
  const failing: SaverApi = { documents: { save: async () => { throw refused(500) } } }
  const first = fakeClient({ d: structuredClone(doc) })
  const saver = createSaver({ client: first, api: failing, ...fakeTimers(), wait: () => new Promise(() => {}), storage, account: 'a1' })
  first.edit('d', { body: ['typed while the server was down'] })
  void saver.save('d')
  await new Promise(resolve => setTimeout(resolve, 0))
  await saver.hide()

  const events: SaveEvent[] = []
  const second = fakeClient({ d: structuredClone(doc) })
  const restored: [string, Data][] = []
  second.restore = (collection, id, fields) => (restored.push([id, fields]), true)
  const after = createSaver({ client: second, api: failing, emit: e => events.push(e), ...fakeTimers(), wait: () => new Promise(() => {}), storage, account: 'a1' })
  assert.deepEqual(await after.restore(), ['d'])
  assert.deepEqual(restored, [['d', { body: ['typed while the server was down'] }]])
  assert.equal(events.at(-1)?.status, 'restored')
})

test('an edit still retrying when the page hides is kept on the device even after a later hide', async () => {
  const storage = memoryStorage()
  const failing: SaverApi = { documents: { save: async () => { throw refused(503) } } }
  const client = fakeClient({ d: structuredClone(doc) })
  const saver = createSaver({ client, api: failing, ...fakeTimers(), wait: () => new Promise(() => {}), storage, account: 'a1' })
  client.edit('d', { body: ['kept'] })
  void saver.save('d')
  await new Promise(resolve => setTimeout(resolve, 0))
  await saver.hide()
  await saver.hide()
  const kept = JSON.parse(storage.getItem('legan.drafts.documents.a1')!)
  assert.deepEqual(kept.d.content.body, ['kept'])
})

test('a refusal with a reason ends the retries at once and keeps the edit in the page', async () => {
  for (const status of [400, 404, 409, 413]) {
    const client = fakeClient({ d: structuredClone(doc) })
    let calls = 0
    const events: SaveEvent[] = []
    const api: SaverApi = { documents: { save: async () => {
      calls++
      throw Object.assign(new Error('This document is too large to save.'), { code: 'too_large', status })
    } } }
    const saver = createSaver({ client, api, emit: e => events.push(e), ...fakeTimers(), wait: async () => {} })
    client.edit('d', { body: ['huge'] })
    await assert.rejects(saver.flush('d'), /too large/)
    assert.equal(calls, 1, `answered ${status}`)
    assert.equal(events.at(-1)?.status, 'error')
    assert.deepEqual(client.held('documents', 'd')?.fields, { body: ['huge'] })
  }
})

test('a save that meets a newer copy after the server came back is still kept as a version, not applied', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const events: SaveEvent[] = []
  let fail = 2
  const api: SaverApi = { documents: { save: async () => {
    if (fail-- > 0) throw refused(502)
    return { status: 'conflict', rev: 9, version: { n: 4 } }
  } } }
  const saver = createSaver({ client, api, emit: e => events.push(e), ...fakeTimers(), wait: async () => {} })
  client.edit('d', { body: ['mine'] })
  const result = await saver.flush('d')
  assert.equal(result?.status, 'conflict')
  assert.deepEqual(events.filter(e => e.status !== 'waiting').map(e => [e.status, e.version?.n]), [['conflict', 4]])
  assert.equal(client.held('documents', 'd'), null)
  assert.deepEqual(client.released.at(-1), ['d', { body: ['mine'] }, undefined])
})

test('a person waiting on a save hears the refusal after a few tries, while the edit keeps retrying until it lands', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  let fail = 6
  let calls = 0
  const events: SaveEvent[] = []
  const api: SaverApi = { documents: { save: async () => {
    calls++
    if (fail-- > 0) throw refused(500)
    return { status: 'saved', rev: 8, version: { n: 1 } }
  } } }
  let release: (value?: unknown) => void = () => {}
  const gate = new Promise(resolve => { release = resolve })
  const saver = createSaver({ client, api, emit: e => events.push(e), ...fakeTimers(), wait: () => (calls >= 4 ? gate : Promise.resolve()) })
  client.edit('d', { body: ['b2'] })
  await assert.rejects(saver.flush('d'), error => statusOf(error) === 500)
  assert.equal(calls, 4)
  await assert.rejects(saver.flush('d'), error => statusOf(error) === 500, 'a second wait is told at once')
  assert.deepEqual(client.held('documents', 'd')?.fields, { body: ['b2'] })
  release()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(calls, 7)
  assert.equal(client.held('documents', 'd'), null)
  assert.deepEqual(events.map(e => e.status), ['waiting', 'saved'])
})

test('Save version gives up after a few tries without leaving the edit behind', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const timers = fakeTimers()
  const api: SaverApi = { documents: { save: async () => { throw refused(503) } } }
  const saver = createSaver({ client, api, ...timers, wait: async () => {} })
  client.edit('d', { body: ['b2'] })
  timers.clearTimer(1)
  await assert.rejects(saver.save('d', { newVersion: true }), error => statusOf(error) === 503)
  assert.equal(timers.size, 1, 'the edit goes back to the autosave, which keeps trying')
})

test('a draft too big to keep with the body it was typed on is still kept on the device, and comes back as a conflict version under a new request', async () => {
  const typed = ['x'.repeat(3000)]
  const storage = memoryStorage()
  const setItem = storage.setItem
  storage.setItem = (key, value) => {
    if (String(value).length > 3500) throw new Error('quota')
    setItem(key, value)
  }
  const big = { rev: 7, data: { id: 'd', title: 'Doc', body: ['y'.repeat(3000)] } }
  const failing: SaverApi = { documents: { save: async () => { throw refused(500) } } }
  const first = fakeClient({ d: structuredClone(big) })
  const saver = createSaver({ client: first, api: failing, ...fakeTimers(), wait: () => new Promise(() => {}), storage, account: 'a1' })
  first.edit('d', { body: typed })
  void saver.save('d')
  await new Promise(resolve => setTimeout(resolve, 0))
  await saver.hide()
  const kept = JSON.parse(storage.getItem('legan.drafts.documents.a1')!).d
  const calls: SaveInput[] = []
  const answering: SaverApi = { documents: { save: async (id, input) => (calls.push(input), { status: 'conflict', rev: 7, version: { n: 2 } }) } }
  const second = fakeClient({ d: structuredClone(big) })
  const after = createSaver({ client: second, api: answering, ...fakeTimers(), storage, account: 'a1' })
  await after.restore()
  assert.deepEqual({ body: kept.content.body, base: kept.base, sent: calls.map(c => [c.requestId === kept.requestId, c.baseRev, c.body]) }, { body: typed, base: null, sent: [[false, 0, typed]] })
})

test('a draft kept on hiding the page after the document became a deck gets a request of its own, not the one its body was sent under', async () => {
  const storage = memoryStorage()
  const record = structuredClone(doc)
  const client = fakeClient({ d: record })
  const calls: SaveInput[] = []
  const api: SaverApi = { documents: { save: (id, input) => (calls.push(input), new Promise(() => {})) } }
  const saver = createSaver({ client, api, ...fakeTimers(), storage, account: 'a1' })
  client.edit('d', { body: ['typed'] })
  void saver.hide()
  await new Promise(resolve => setTimeout(resolve, 0))
  Object.assign(record.data, { kind: 'deck', slides: ['s1'] })
  void saver.hide()
  await new Promise(resolve => setTimeout(resolve, 0))
  const kept = JSON.parse(storage.getItem('legan.drafts.documents.a1')!).d
  assert.deepEqual({ sent: calls.map(c => 'body' in c), keptSlides: 'slides' in kept.content, sameRequest: kept.requestId === calls[0]?.requestId }, { sent: [true], keptSlides: true, sameRequest: false })
})

type Asked = { input: SaveInput; answer(result: unknown): void; refuse(error: unknown): void }

function heldAnswers() {
  const asked: Asked[] = []
  const api: SaverApi = { documents: { save: (id, input) => new Promise((answer, refuse) => asked.push({ input, answer, refuse })) } }
  return { asked, api }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const neverEchoed = (client: FakeClient) => { client.reached = () => new Promise(() => {}) }
const never = { settleWithin: 60_000, wait: () => new Promise(() => {}) }

test('stored answers null at once when the server already has everything', () => {
  const saver = createSaver({ client: fakeClient({ d: structuredClone(doc) }), api: heldAnswers().api, ...fakeTimers() })
  assert.equal(saver.stored('d'), null)
})

test('stored sends the save before it returns, and resolves when the server answers, not when the stream catches up', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  neverEchoed(client)
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers(), ...never })
  client.edit('d', { body: ['new text'] })
  let stored = false
  const wait = saver.stored('d')!.then(result => { stored = true; return result })
  assert.deepEqual(asked.map(a => 'body' in a.input && a.input.body), [['new text']], 'the save leaves inside the click')
  await settle()
  assert.equal(stored, false, 'the server has not answered')
  asked[0]!.answer({ status: 'saved', rev: 8, version: { n: 2 } })
  assert.equal(await within(wait, 200).then(r => (r as SaveAnswer).rev), 8)
  assert.equal(saver.stored('d'), null, 'the text is on the server although the stream has not shown it')
  assert.notEqual(client.held('documents', 'd'), null, 'the edit stays held until the stream shows it')
})

test('stored shares an autosave already on its way with the same text', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  neverEchoed(client)
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers(), ...never })
  client.edit('d', { body: ['same'] })
  void saver.save('d')
  const wait = saver.stored('d')!
  asked[0]!.answer({ status: 'saved', rev: 8 })
  assert.equal((await within(wait, 200) as SaveAnswer).rev, 8)
  assert.equal(asked.length, 1)
})

test('stored waits for the newer text when an older save is on its way, and the older text is sent first', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers() })
  client.edit('d', { body: ['older'] })
  void saver.save('d')
  client.edit('d', { body: ['newer'] })
  let stored = false
  const wait = saver.stored('d')!.then(() => { stored = true })
  await settle()
  assert.equal(asked.length, 1, 'the newer save waits for the older one')
  asked[0]!.answer({ status: 'saved', rev: 8 })
  await settle()
  await settle()
  assert.equal(stored, false, 'the older text landing is not enough')
  assert.deepEqual(asked.map(a => ['body' in a.input && a.input.body, a.input.baseRev]), [[['older'], 7], [['newer'], 8]])
  asked[1]!.answer({ status: 'saved', rev: 9 })
  await wait
})

test('stored waits for a change to the same workspace that is still on its way', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  let quiet: () => void = () => {}
  client.busy = () => true
  client.idle = () => new Promise<void>(resolve => { quiet = resolve })
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers() })
  client.edit('d', { body: ['b2'] })
  void saver.stored('d')
  await settle()
  assert.equal(asked.length, 0)
  quiet()
  await settle()
  assert.equal(asked.length, 1)
})

test('stored refuses text the server refused, every time, until the text changes', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers() })
  client.edit('d', { body: ['huge'] })
  const first = saver.stored('d')!
  asked[0]!.refuse(Object.assign(new Error('This document is too large to save.'), { code: 'too_large', status: 413 }))
  await assert.rejects(first, /too large/)
  await assert.rejects(saver.stored('d')!, /too large/)
  assert.equal(asked.length, 1, 'the same text is not sent again')
  client.edit('d', { body: ['short'] })
  const next = saver.stored('d')!
  asked[1]!.answer({ status: 'saved', rev: 8 })
  assert.equal((await next)?.status, 'saved')
})

test('an answer to a save that left without the title typed since does not release the run', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  neverEchoed(client)
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers(), ...never })
  client.edit('d', { body: ['b2'] })
  void saver.save('d')
  client.parked = () => ({ title: 'New title' })
  let released = false
  void saver.stored('d')!.then(() => { released = true })
  asked[0]!.answer({ status: 'saved', rev: 8 })
  await settle()
  assert.equal(released, false)
})

test('Send between a save’s answer and its echo still waits for a title typed after that save left', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  neverEchoed(client)
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers(), ...never })
  client.edit('d', { body: ['b2'] })
  void saver.save('d')
  asked[0]!.answer({ status: 'saved', rev: 8 })
  await settle()
  assert.equal(saver.stored('d'), null)
  client.parked = () => ({ title: 'New title' })
  assert.notEqual(saver.stored('d'), null)
})

test('a save that carries the new title releases the run on its answer', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  neverEchoed(client)
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers(), ...never })
  client.edit('d', { body: ['b2'] })
  client.parked = () => ({ title: 'New title', updatedAt: '2026-12-22T10:00:00.000Z' })
  const wait = saver.stored('d')!
  assert.equal(asked[0]!.input.title, 'New title')
  asked[0]!.answer({ status: 'saved', rev: 8 })
  assert.equal((await within(wait, 200) as SaveAnswer).rev, 8)
})

test('a change the save cannot carry, like a template field or the project, lands before the run is released', async () => {
  for (const change of [{ fields: { client: 'Acme' } }, { project: 'p2' }, { issue: 'LEG-1' }, { template: 't1' }, { guidelines: ['g1'] }]) {
    for (const applied of [true, false]) {
      const client = fakeClient({ d: structuredClone(doc) })
      let land: (applied: boolean) => void = () => {}
      const landing = new Promise<boolean>(resolve => { land = resolve })
      client.parked = () => change
      client.landing = (_collection, _id, { parked = true } = {}) => (parked ? landing : null)
      const { asked, api } = heldAnswers()
      const saver = createSaver({ client, api, ...fakeTimers() })
      client.edit('d', { body: ['b2'] })
      let released = false
      const wait = saver.stored('d')!.then(() => { released = true })
      asked[0]!.answer({ status: 'saved', rev: 8 })
      await settle()
      assert.equal(released, false, Object.keys(change)[0])
      land(applied)
      if (applied) await wait
      else await assert.rejects(wait, /refused a change/)
    }
  }
})

test('a run waiting for a parked change hears that a later save of the document was refused', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  client.parked = () => ({ project: 'p2' })
  client.landing = (_collection, _id, { parked = true } = {}) => (parked ? new Promise(() => {}) : null)
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers() })
  client.edit('d', { body: ['b2'] })
  const wait = saver.stored('d')!
  asked[0]!.answer({ status: 'saved', rev: 8 })
  client.edit('d', { body: ['huge'] })
  await settle()
  void saver.save('d').catch(() => {})
  await settle()
  asked[1]!.refuse(Object.assign(new Error('This document is too large to save.'), { code: 'too_large', status: 413 }))
  await assert.rejects(wait, /too large/)
})

test('an older save that turns out to be a conflict stops the run that waited behind it', async () => {
  const client = fakeClient({ d: structuredClone(doc) })
  const { asked, api } = heldAnswers()
  const saver = createSaver({ client, api, ...fakeTimers() })
  client.edit('d', { body: ['b2'] })
  void saver.save('d')
  client.parked = () => ({ title: 'New title' })
  const wait = saver.stored('d')!
  asked[0]!.answer({ status: 'conflict', rev: 9, version: { n: 4 } })
  assert.deepEqual(await wait, { status: 'conflict', rev: 9, version: { n: 4 } })
})

const PLACES = 'legan.drafts.documents.a1'
const leftText = (requestId: string, text: string, at = 1) => ({ requestId, baseRev: 7, content: { body: [text] }, base: [{ body: ['b1'] }], at })
const locksWith = (...names: string[]) => ({ request: async (_name: string, _options: object, work: () => unknown) => work(), query: async () => ({ held: names.map(name => ({ name })) }) }) as unknown as TabLocks

async function openedOn(places: Record<string, object | string>, { locks = null, setItem }: { locks?: TabLocks | null; setItem?: (key: string, value: string, write: () => void) => void } = {}) {
  const storage = memoryStorage()
  for (const [tab, entries] of Object.entries(places)) storage.setItem(PLACES + tab, JSON.stringify(entries))
  const write = storage.setItem
  if (setItem) storage.setItem = (key, value) => void setItem(key, String(value), () => { write(key, value) })
  const sent: SaveInput[] = []
  const never = new Promise<void>(() => {})
  const client = fakeClient({ d: structuredClone(doc) })
  let bring: Promise<unknown> | undefined
  const watched: TabLocks | null = locks && { ...locks, request: (name, options, work) => (bring = locks.request(name, options, work)) }
  client.whenChecked = () => never
  client.restore = (_collection, id, fields) => (client.edit(id, fields), true)
  const saver = createSaver({ client, api: { documents: { save: async (_id, input) => (sent.push(input), never) } }, storage, account: 'a1', tab: 'mine', locks: watched, ...fakeTimers() })
  void saver.restore()
  assert.equal(!!bring, !!locks, 'the saver asks for the writer lock before it looks at other tabs')
  await bring
  await new Promise(resolve => globalThis.setImmediate(resolve))
  const places2 = () => Object.fromEntries(Array.from({ length: storage.length }, (_, i) => storage.key(i)!).map(key => [key.slice(PLACES.length), Object.keys(JSON.parse(storage.getItem(key)!)).sort()]))
  return { shown: client.held('documents', 'd')?.fields['body'], places: places2(), saver, textAt: (tab: string) => storage.getItem(PLACES + tab) }
}

test('a tab takes the text of a tab that is gone, and never that of a tab still open', async () => {
  assert.deepEqual((await openedOn({ '.gone': { d: leftText('r1', 'theirs') } }, { locks: locksWith('legan.place.a1.mine') })).shown, ['theirs'])
  const open = await openedOn({ '.open': { d: leftText('r1', 'theirs') } }, { locks: locksWith('legan.place.a1.mine', 'legan.place.a1.open') })
  assert.deepEqual([open.shown, open.places, open.saver.leftIds()], [undefined, { '.open': ['d'] }, ['d']])
})

test('text of the version before is found, but not while a tab of that version is open', async () => {
  const before = { '': { d: leftText('r1', 'before') } }
  assert.deepEqual((await openedOn(before, { locks: locksWith('legan.place.a1.mine') })).shown, ['before'])
  for (const name of ['legan.drafts.changes.a1.old', 'legan.new.split.a1.old', 'legan.new.one.a1.old']) assert.equal((await openedOn(before, { locks: locksWith(name) })).shown, undefined, name)
  assert.deepEqual((await openedOn(before, { locks: locksWith('legan.new.split.a1.other-app', 'legan.drafts.changes.a1.other-app', 'legan.visit.other-app') })).shown, ['before'])
})

test('a page the browser set aside for Back holds its lock until somebody asks, and its text is taken all the same', async () => {
  let asked = 0
  const locks = { request: async (_name: string, _options: object, work: () => unknown) => work(), query: async () => ({ held: (asked++ ? ['mine'] : ['mine', 'aside']).map(tab => ({ name: `legan.place.a1.${tab}` })) }) } as unknown as TabLocks
  assert.deepEqual((await openedOn({ '.aside': { d: leftText('r1', 'mine before') } }, { locks })).shown, ['mine before'])
})

test('a browser without locks takes every text it finds, as before', async () => {
  assert.deepEqual((await openedOn({ '.gone': { d: leftText('r1', 'theirs') } })).shown, ['theirs'])
})

test('documents this version cannot read stay where they are, and the others beside them still come', async () => {
  for (const locks of [null, locksWith('legan.place.a1.mine')]) for (const [name, later] of Object.entries({ 'a list': [leftText('r1', 'Later words')], 'one text': 'Later words' })) for (const tab of ['.later', '']) {
    const { shown, textAt } = await openedOn({ [tab]: later, '.gone': { d: leftText('r2', 'theirs') } }, { locks })
    assert.deepEqual([name, shown, textAt(tab), textAt('.gone')], [name, ['theirs'], JSON.stringify(later), null])
  }
})

test('two texts for one document from two closed tabs are both kept, the newest first', async () => {
  for (const [one, two] of [['.a', '.b'], ['.b', '.a']]) {
    const { shown, places } = await openedOn({ [one!]: { d: leftText('old', 'older', 1) }, [two!]: { d: leftText('new', 'newer', 2) } })
    assert.deepEqual([shown, places], [['newer'], { '.mine': ['d', 'd\nold'] }])
  }
})

test('on a full device the text of a closed tab still moves, and stays where it was when even that fails', async () => {
  const full = (most: number) => (key: string, _value: string, write: () => void) => {
    if (key.endsWith('.mine') && most-- <= 0) throw new DOMException('full', 'QuotaExceededError')
    write()
  }
  let first = true
  const once = (key: string, _value: string, write: () => void) => {
    if (key.endsWith('.mine') && first) {
      first = false
      throw new DOMException('full', 'QuotaExceededError')
    }
    write()
  }
  assert.deepEqual((await openedOn({ '.gone': { d: leftText('r1', 'theirs') } }, { setItem: once })).shown, ['theirs'])
  assert.deepEqual((await openedOn({ '.gone': { d: leftText('r1', 'theirs') } }, { setItem: full(0) })).places, { '.gone': ['d'] })
})
