import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { LEFT_MARK, TAKEN_PREFIX, keepDrafts } from './drafts.ts'
import { forgetDrafts, sweepDrafts } from './leave.ts'
import { handover, joined, openKept, takeOver } from './takeover.ts'
import type { Ask, TakeoverOptions } from './takeover.ts'

const app = new URL('../..', import.meta.url)
const page = readFileSync(new URL('../site/src/kept.js', new URL('..', app)), 'utf8')
const OLD = 'https://legan.app'
const NEW = 'https://task.legan.app'
const ME = 'acc-1'
const OTHER = 'acc-10'
const KEY = `legan.drafts.${ME}`

type Saved = Record<string, unknown>

function storageOf(saved: Saved = {}, limit = Infinity) {
  const box: Record<string, string> = Object.fromEntries(Object.entries(saved).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]))
  const methods = {
    getItem: (key: string) => (Object.hasOwn(box, key) ? box[key]! : null),
    setItem: (key: string, text: string) => {
      if (Object.entries(box).reduce((sum, [k, v]) => sum + (k === key ? 0 : v.length), String(text).length) > limit) throw new Error('QuotaExceededError')
      box[key] = String(text)
    },
    removeItem: (key: string) => { delete box[key] },
    key: (i: number) => Object.keys(box)[i] ?? null,
  }
  return new Proxy(box, { get: (_, name) => (name === 'length' ? Object.keys(box).length : (methods as Record<string | symbol, unknown>)[name] ?? box[name as string]) }) as unknown as Storage
}

const json = (storage: Storage, key: string) => JSON.parse(storage.getItem(key) ?? 'null')
const texts = (storage: Storage) => json(storage, KEY)?.composerDrafts ?? {}
const drafts = (composerDrafts: Saved, issueDrafts: Saved = {}) => ({ [KEY]: { composerDrafts, issueDrafts } })

function keptPage(storage: Storage, { held = [], from = NEW, at = OLD, locks = true }: { held?: string[]; from?: string; at?: string; locks?: boolean } = {}) {
  let hear: (event: unknown) => Promise<void> = async () => {}
  const said: { message: Saved; to: string }[] = []
  let cleared = 0
  const parent = { postMessage: (message: Saved, to: string) => said.push({ message, to }) }
  const url = new URL(at)
  const db = { transaction: () => { const work: Saved = { objectStore: () => ({ clear: () => setTimeout(() => { cleared++; (work['oncomplete'] as () => void)() }) }) }; return work }, close() {} }
  const indexedDB = { open: () => { const asked: Saved = { result: db }; queueMicrotask(() => (asked['onsuccess'] as () => void)()); return asked } }
  const context = { localStorage: storage, location: { host: url.host, protocol: url.protocol }, navigator: locks ? { locks: { query: async () => ({ held: held.map(name => ({ name })) }) } } : {}, indexedDB, parent, addEventListener: (_: string, fn: typeof hear) => { hear = fn } }
  vm.runInNewContext(`var window = globalThis;${page}`, context)
  const send = async (data: unknown, { source = parent as unknown, origin = from } = {}) => {
    const before = said.length
    await hear({ data, source, origin })
    return said.slice(before).map(({ message }) => JSON.parse(JSON.stringify(message)))
  }
  let id = 0
  const ask: Ask = async question => (await send({ ...question, id: String(++id) }))[0]?.answer
  return { ask, send, said, held, cleared: () => cleared }
}

const take = (here: Storage, kept: { ask: Ask }, more: Partial<TakeoverOptions> = {}) => takeOver({ account: ME, storage: here, ask: kept.ask, locks: null, pause: async () => {}, ...more }).then(({ came }) => came)

test('every kind of draft the app keeps is one the handover decides about', () => {
  const decided = ['legan.drafts.', 'legan.drafts.back', 'legan.drafts.changes.', 'legan.drafts.documents.', 'legan.drafts.sent']
  const files = readdirSync(app, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !/\.(test|stories)\.tsx?$/.test(name))
  const found = new Set(files.flatMap(name => readFileSync(new URL(name, app), 'utf8').match(/legan\.drafts[\w.-]*/g) ?? []))
  assert.deepEqual([...found].sort(), decided, 'decide in site/src/kept.js and takeover.ts whether the new kind comes along, then list it here')
})

test('all text of the account comes along and leaves the old address', async () => {
  const issue = { title: 'New', description: '', links: [], subs: [] }
  const change = { id: 'm1', turn: 0, at: 1, op: 'patch', collection: 'issues', record: 'ISS-1', data: { title: 'A' }, from: { title: 'B' } }
  const document = { requestId: 'r1', baseRev: 3, content: { body: [{ id: 'b', text: 'x' }] }, base: [], at: 1 }
  const saved = { ...drafts({ 'comment:ISS-1': 'Hello', 'start:s1': '{"input":{}}' }, { eng: issue }), [`legan.drafts.changes.${ME}.1-2-3`]: { format: 1, changes: [change] }, [`legan.drafts.documents.${ME}`]: { d1: document } }
  const old = storageOf({ ...saved, 'legan.drafts.back': ['x'], 'legan.split.a': '300' })
  const here = storageOf()
  const kept = keptPage(old)
  assert.equal(await take(here, kept), 5)
  for (const key of Object.keys(saved)) assert.deepEqual(json(here, key), saved[key as keyof typeof saved])
  assert.deepEqual(Object.keys(old).sort(), ['legan.drafts.back', 'legan.split.a'])
  assert.equal(here.getItem(TAKEN_PREFIX + ME), null)
  assert.equal(kept.cleared(), 1)
})

test('text of another account is neither handed over nor deleted, also when its id starts the same', async () => {
  const others = { [`legan.drafts.${OTHER}`]: { composerDrafts: { work: 'Theirs' } }, [`legan.drafts.changes.${OTHER}.1`]: { format: 1, changes: [{ id: 'm' }] }, [`legan.drafts.documents.${OTHER}`]: { d: {} } }
  const old = storageOf(others)
  const here = storageOf()
  assert.equal(await take(here, keptPage(old)), 0)
  assert.equal(here.length, 0)
  assert.deepEqual(Object.keys(old), Object.keys(others))
})

test('two texts in the same place become one draft', () => {
  assert.equal(joined('Mine', 'Theirs'), 'Mine\n\nTheirs')
  assert.equal(joined('Same', 'Same'), 'Same')
  assert.equal(joined('One\n\nTwo', 'Two'), 'One\n\nTwo')
  assert.equal(joined('Two', 'One\n\nTwo'), 'One\n\nTwo')
  assert.equal(joined('No', 'Nothing yet'), 'No\n\nNothing yet')
  assert.equal(joined('Please check', 'Please check the total'), 'Please check the total')
  assert.equal(joined('Please check the total', 'Please check'), 'Please check the total')
})

test('a clash of plain text joins, and a clash that is not plain text stays at the old address', async () => {
  const issue = (title: string) => ({ title, description: '', links: [], subs: [] })
  const old = storageOf(drafts({ 'comment:1': 'Old', 'session:s:unsent': '{"text":"old"}' }, { eng: issue('Old') }))
  const here = storageOf(drafts({ 'comment:1': 'New', 'session:s:unsent': '{"text":"new"}' }, { eng: issue('New') }))
  await take(here, keptPage(old))
  assert.deepEqual(json(here, KEY), { composerDrafts: { 'comment:1': 'New\n\nOld', 'session:s:unsent': '{"text":"new"}' }, issueDrafts: { eng: issue('New') } })
  assert.deepEqual(json(old, KEY), { composerDrafts: { 'session:s:unsent': '{"text":"old"}' }, issueDrafts: { eng: issue('Old') } })
})

test('a handover cut off before the delete brings nothing twice', async () => {
  const old = storageOf(drafts({ 'comment:1': 'Hello' }))
  const here = storageOf()
  const kept = keptPage(old)
  const cut: Ask = question => (question.type === 'confirm' ? Promise.reject(new Error('gone')) : kept.ask(question))
  await assert.rejects(take(here, { ask: cut }))
  assert.equal(texts(here)['comment:1'], 'Hello')
  assert.equal(texts(old)['comment:1'], 'Hello')
  here.removeItem(KEY)
  assert.equal(await take(here, keptPage(old)), 0)
  assert.deepEqual([here.length, old.length], [0, 0])
})

test('full storage leaves the text at the old address', async () => {
  const old = storageOf(drafts({ 'comment:1': 'x'.repeat(400), 'comment:2': 'short' }))
  const here = storageOf({}, 300)
  await take(here, keptPage(old))
  assert.deepEqual([Object.keys(texts(here)), Object.keys(texts(old))], [['comment:2'], ['comment:1']])
})

test('text that comes along never pushes out what is here', async () => {
  const many = (name: string, count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`comment:${name}${i}`, 'text']))
  const old = storageOf(drafts({ ...many('old', 30), 'start:s': '{}' }))
  const here = storageOf(drafts(many('new', 30)))
  await take(here, keptPage(old))
  assert.deepEqual([Object.keys(texts(here)).length, Object.keys(texts(old)).length], [51, 10])
})

test('text typed after it was handed over stays, and replaces what came first at the next start', async () => {
  const old = storageOf(drafts({ 'comment:1': 'Hel' }))
  const here = storageOf()
  const kept = keptPage(old)
  const typing: Ask = async question => {
    if (question.type === 'confirm') old.setItem(KEY, JSON.stringify({ composerDrafts: { 'comment:1': 'Hello' } }))
    return kept.ask(question)
  }
  await take(here, { ask: typing })
  assert.deepEqual([texts(here)['comment:1'], texts(old)['comment:1']], ['Hel', 'Hello'])
  await take(here, keptPage(old))
  assert.deepEqual([texts(here)['comment:1'], old.length], ['Hello', 0])
})

test('an open old tab holds back only its own changes and documents, and everything else moves', async () => {
  const change = (id: string) => ({ id, turn: 0, at: 1, op: 'patch', collection: 'issues', record: id, data: { title: 'A' }, from: {} })
  const own = `legan.drafts.changes.${ME}.open`
  const left = `legan.drafts.changes.${ME}.closed`
  const documents = `legan.drafts.documents.${ME}`
  const old = storageOf({ ...drafts({ work: 'Hi' }), [own]: { format: 1, changes: [change('a')] }, [left]: { format: 1, changes: [change('b')] }, [documents]: { d: { requestId: 'r', baseRev: 1, content: { body: [] } } } })
  const here = storageOf()
  const kept = keptPage(old, { held: [own] })
  await take(here, kept)
  assert.deepEqual([Object.keys(here).sort(), Object.keys(old).sort(), kept.cleared()], [[KEY, left].sort(), [own, documents].sort(), 0])
  assert.equal(await take(here, keptPage(old)), 2)
  assert.deepEqual([here.getItem(own) !== null, here.getItem(documents) !== null, old.length], [true, true, 0])
})

test('the workspace copy is emptied before the page answers, also when there was no text', async () => {
  const kept = keptPage(storageOf({ 'legan.split.a': '1' }))
  await take(storageOf(), kept)
  assert.equal(kept.cleared(), 1)
})

test('without locks to ask, what a tab may own stays, and text moves', async () => {
  const documents = { [`legan.drafts.documents.${ME}`]: { d: { requestId: 'r', baseRev: 1, content: { body: [] } } } }
  const old = storageOf({ ...drafts({ work: 'Hi' }), ...documents })
  const here = storageOf()
  await take(here, keptPage(old, { locks: false }))
  assert.deepEqual([texts(here)['work'], Object.keys(old)], ['Hi', Object.keys(documents)])
})

test('on, back and on again never deletes a draft at both addresses, wherever the handover is cut off', async () => {
  for (const deletes of [false, true]) for (const cuts of [[], [0], [1], [2], [0, 1], [0, 1, 2]]) {
    const sides = [storageOf(drafts({ 'comment:1': 'Hello' })), storageOf()]
    for (const [turn, [from, to]] of [[0, 1], [1, 0], [0, 1], [1, 0]].entries()) {
      const kept = keptPage(sides[from!]!, from ? { at: NEW, from: OLD } : {})
      const ask: Ask = async question => {
        const cut = question.type === 'confirm' && cuts.includes(turn)
        const answer = cut && !deletes ? null : await kept.ask(question)
        if (cut) throw new Error('cut off')
        return answer
      }
      await take(sides[to!]!, { ask }).catch(() => {})
      assert.equal(texts(sides[to!]!)['comment:1'], 'Hello', `cut at ${cuts.join()}, turn ${turn}`)
    }
  }
})

test('text that was sent or cleared never comes back from the other address, also after logging out and in', async () => {
  const old = storageOf(drafts({ 'comment:1': 'Hello' }))
  const here = storageOf()
  const kept = keptPage(old, { held: [`legan.drafts.changes.${ME}.open`] })
  await take(here, { ask: question => (question.type === 'confirm' ? Promise.reject(new Error('cut off')) : kept.ask(question)) }).catch(() => {})
  here.removeItem(KEY)
  forgetDrafts(here, ME)
  here.removeItem(LEFT_MARK + ME)
  await take(here, kept)
  assert.deepEqual([texts(here), texts(old)], [{}, {}])
})

test('a document with text at both addresses keeps both', async () => {
  const at = `legan.drafts.documents.${ME}`
  const entry = (requestId: string) => ({ requestId, baseRev: 1, content: { body: [requestId] }, base: [] })
  const old = storageOf({ [at]: { d: entry('old') } })
  const here = storageOf({ [at]: { d: entry('new') } })
  await take(here, keptPage(old))
  assert.deepEqual(json(here, at), { d: entry('new'), 'd\nold': entry('old') })
  assert.equal(old.length, 0)
})

test('a broken value stays, and never blocks the good ones', async () => {
  const good = { id: 'good', turn: 0, at: 1, op: 'put', collection: 'issues', record: 'i', data: {}, from: {} }
  const broken = { [`legan.drafts.changes.${ME}.b`]: { format: 2, changes: [good] }, [`legan.drafts.documents.${ME}`]: { d: { content: 5 } } }
  const old = storageOf({ ...broken, [`legan.drafts.changes.${ME}.a`]: { format: 1, changes: [{ ...good, id: 'bad', follow: 5 }, good] }, [KEY]: { composerDrafts: { work: 5, 'comment:1': 'Hi' }, poems: { a: 1 }, toString: { a: 1 } } })
  const here = storageOf()
  assert.equal(await take(here, keptPage(old)), 2)
  assert.deepEqual(json(here, `legan.drafts.changes.${ME}.a`).changes.map((one: { id: string }) => one.id), ['good'])
  assert.deepEqual(json(old, `legan.drafts.changes.${ME}.a`).changes.map((one: { id: string }) => one.id), ['bad'])
  assert.deepEqual(json(old, KEY), { composerDrafts: { work: 5 }, poems: { a: 1 }, toString: { a: 1 } })
  for (const key of Object.keys(broken)) assert.deepEqual(json(old, key), broken[key as keyof typeof broken])
})

test('a late answer fills only places that are empty in the running app', async () => {
  const change = { id: 'm', turn: 0, at: 1, op: 'put', collection: 'issues', record: 'i', data: {}, from: {} }
  const old = storageOf({ ...drafts({ 'comment:1': 'Old', 'comment:2': 'Old too' }), [`legan.drafts.changes.${ME}.a`]: { format: 1, changes: [change] } })
  const here = storageOf()
  let state: { composerDrafts: Record<string, unknown>; issueDrafts: Record<string, unknown> } = { composerDrafts: { 'comment:1': 'typing' }, issueDrafts: {} }
  const listeners = new Set<() => void>()
  const store = { getState: () => state, update: (next: object) => { state = { ...state, ...next }; for (const fn of listeners) fn() }, subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) } }
  const stop = keepDrafts({ store, storage: here, account: ME, page: {}, timers: { set: fn => fn(), clear: () => {} } })
  await take(here, keptPage(old), { running: () => store })
  stop()
  assert.deepEqual(state.composerDrafts, { 'comment:1': 'typing', 'comment:2': 'Old too' })
  assert.equal(texts(here)['comment:2'], 'Old too')
  assert.deepEqual([Object.keys(texts(old)), old.length], [['comment:1'], 2])
})

test('after logging out, a handover that was waiting brings nothing back', async () => {
  const old = storageOf(drafts({ work: 'Hi' }))
  const here = storageOf()
  const kept = keptPage(old)
  const late: Ask = async question => {
    const answer = await kept.ask(question)
    here.setItem(LEFT_MARK + ME, '1')
    return answer
  }
  assert.equal(await take(here, { ask: late }), 0)
  assert.deepEqual([Object.keys(here), texts(old)['work']], [[LEFT_MARK + ME], 'Hi'])
})

test('forgetting deletes only what was listed and has not changed, and leaves a mark', async () => {
  const old = storageOf({ ...drafts({ work: 'Hi', 'comment:1': 'Hel' }), [`legan.drafts.${OTHER}`]: { composerDrafts: { work: 'Theirs' } } })
  const kept = keptPage(old)
  await kept.ask({ type: 'list', account: ME })
  old.setItem(KEY, JSON.stringify({ composerDrafts: { work: 'Hi', 'comment:1': 'Hello' } }))
  await kept.ask({ type: 'forget', account: ME })
  assert.deepEqual(texts(old), { 'comment:1': 'Hello' })
  assert.equal(old.getItem(LEFT_MARK + ME), '1')
  assert.notEqual(old.getItem(`legan.drafts.${OTHER}`), null)
  await kept.ask({ type: 'list', account: ME })
  assert.equal(old.getItem(LEFT_MARK + ME), null)
})

test('the page answers only the app at the other address, and names it in every answer', async () => {
  const kept = keptPage(storageOf(drafts({ work: 'Hi' })))
  const ask = { type: 'list', id: '1', account: ME }
  for (const origin of ['https://evil.example', OLD, 'http://task.legan.app', 'https://task.legan.app.evil.example', 'null']) assert.deepEqual(await kept.send(ask, { origin }), [], origin)
  assert.deepEqual(await kept.send(ask, { source: {} }), [])
  for (const data of [null, 'list', {}, { ...ask, type: 'toString' }, { ...ask, id: 1 }, { ...ask, account: 'a.b' }, { ...ask, account: undefined }, { ...ask, type: 'confirm' }, { ...ask, type: 'confirm', places: [1] }]) assert.deepEqual((await kept.send(data)).filter(said => said.answer), [], JSON.stringify(data))
  assert.equal((await kept.send(ask)).length, 1)
  assert.deepEqual([...new Set(kept.said.map(({ to }) => to))], [NEW])
  assert.equal((await keptPage(storageOf(), { at: NEW, from: OLD }).send(ask)).length, 1)
})

test('the app hears only its own frame at the exact address', async () => {
  const heard = new Set<(event: unknown) => void>()
  const sent: { data: { id: string }; to: string }[] = []
  const contentWindow = { postMessage: (data: { id: string }, to: string) => sent.push({ data, to }) }
  const frame = { contentWindow, remove() {} }
  const document = { createElement: () => frame, documentElement: { append() {} } } as unknown as Document
  const window = { addEventListener: (_: string, fn: (event: unknown) => void) => heard.add(fn), removeEventListener: (_: string, fn: (event: unknown) => void) => heard.delete(fn) } as unknown as Window
  const say = (data: unknown, origin = OLD, source: unknown = contentWindow) => { for (const fn of heard) fn({ data, origin, source }) }
  const kept = openKept(OLD, { document, window, limit: 40 })
  const answer = kept.ask({ type: 'list', account: ME })
  say({ type: 'ready' }, 'https://evil.example')
  say({ type: 'ready' }, OLD, {})
  await Promise.resolve()
  assert.equal(sent.length, 0)
  say({ type: 'ready' })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(sent[0]!.to, OLD)
  say({ type: 'answer', id: sent[0]!.data.id, answer: 'wrong' }, NEW)
  say({ type: 'answer', id: 'other', answer: 'wrong' })
  say({ type: 'answer', id: sent[0]!.data.id, answer: 'right' })
  assert.equal(await answer, 'right')
  await assert.rejects(kept.ask({ type: 'list', account: ME }))
  kept.close()
  assert.equal(heard.size, 0)
})

test('what an open old tab holds back is counted before logging out, without its text, and stays where it is', async () => {
  const own = `legan.drafts.changes.${ME}.open`
  const change = { id: 'm1', turn: 0, at: 1, op: 'patch', collection: 'issues', record: 'ISS-1', data: { title: 'Secret' }, from: {} }
  const saved = { [own]: { format: 1, changes: [change, { ...change, id: 'm2' }] }, [`legan.drafts.changes.${ME}.idle`]: { format: 1, changes: [] }, [`legan.drafts.documents.${ME}`]: { d1: { content: { body: ['Secret'] } }, 'd1\nr0': { content: { body: ['Secret'] } }, d2: { content: { body: [] } } } }
  const old = storageOf(saved)
  const here = storageOf()
  const kept = keptPage(old, { held: [own, `legan.drafts.changes.${ME}.idle`] })
  const there = handover(kept.ask)
  await there.bring({ account: ME, storage: here })
  assert.equal(there.left().length, 3)
  assert.ok(there.left().every(({ stuck }) => stuck))
  assert.ok(!JSON.stringify(kept.said).includes('Secret'))
  assert.deepEqual([here.length, Object.keys(old)], [0, Object.keys(saved)])
  kept.held.length = 0
  await there.bring({ account: ME, storage: here })
  assert.ok(there.left().every(({ id }) => !id.startsWith('held')))
})

test('logging out deletes what was listed and the workspace copy, also under an open old tab', async () => {
  const old = storageOf({ ...drafts({ work: 'Hi' }), [`legan.drafts.changes.${ME}.open`]: { format: 1, changes: [] } })
  const here = storageOf()
  const kept = keptPage(old, { held: [`legan.drafts.changes.${ME}.open`] })
  const there = handover(kept.ask)
  await kept.ask({ type: 'list', account: ME })
  here.setItem(TAKEN_PREFIX + ME, JSON.stringify({ '["drafts","composerDrafts","work"]': 'x', other: 'y' }))
  await there.forget(ME, here)
  assert.deepEqual([old.getItem(KEY), kept.cleared(), json(here, TAKEN_PREFIX + ME)], [null, 1, { other: 'y' }])
})

test('text of an account that logged out is swept at the next sign-in of anyone else, unless its tab is open', async () => {
  const text = { [`legan.drafts.${OTHER}`]: '{}', [`legan.drafts.documents.${OTHER}`]: '{}', [`legan.drafts.changes.${OTHER}.t`]: '{}' }
  const stranger = { 'legan.drafts.acc-3': '{}' }
  for (const [marked, held, stays] of [[true, [], false], [false, [], true], [true, [`legan.drafts.changes.${OTHER}.t`], true]] as const) {
    const saved = { ...text, ...stranger, ...(marked && { [LEFT_MARK + OTHER]: '1' }) }
    const there = storageOf(saved)
    await take(storageOf(), keptPage(there, { held: [...held] }))
    const here = storageOf(saved)
    await sweepDrafts(here, ME, { query: async () => ({ held: held.map(name => ({ name })) }) })
    for (const side of [there, here]) assert.deepEqual(Object.keys(side).filter(name => name.startsWith('legan.drafts.')).sort(), Object.keys({ ...(stays && text), ...stranger }).sort())
  }
})
