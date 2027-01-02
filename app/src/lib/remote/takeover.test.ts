import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import type { saveDraft } from '../drafts.ts'
import { LEFT_MARK, TAKEN_PREFIX, keepDrafts, ownerOf, readDrafts, writeDraft } from './drafts.ts'
import { OWNERS, REST } from './owners.ts'
import { wipeText } from './device.ts'
import { forgetDrafts, sweepDrafts } from './leave.ts'
import { handover, joined, openKept, takeOver } from './takeover.ts'
import type { Ask, TakeoverOptions } from './takeover.ts'

const app = new URL('../..', import.meta.url)
const page = readFileSync(new URL('../site/src/kept.js', new URL('..', app)), 'utf8')
const { products } = JSON.parse(readFileSync(new URL('../server/src/platform/products.json', new URL('..', app)), 'utf8')) as { products: { key: string; open: boolean }[] }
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
const texts = (storage: Storage) => readDrafts(storage, ME).composerDrafts as Record<string, string>
const issues = (storage: Storage) => readDrafts(storage, ME).issueDrafts as Record<string, { title: string }>
const own = (storage: Storage) => Object.keys(storage).filter(key => key.startsWith(`legan.drafts.one.${ME}.`)).map(key => key.slice(`legan.drafts.one.${ME}.`.length)).sort()
const drafts = (composerDrafts: Saved, issueDrafts: Saved = {}) => ({ [KEY]: { composerDrafts, issueDrafts } })

type Request = <T>(name: string, work: () => Promise<T>) => Promise<T>

function locksOf(): { request: Request } {
  const last = new Map<string, Promise<unknown>>()
  return { request: (name, work) => {
    const turn = (last.get(name) ?? Promise.resolve()).then(work)
    last.set(name, turn.catch(() => {}))
    return turn
  } }
}

function seenLate(box: Storage, ms: number) {
  const views = new Set<{ view: Storage; own: number }>()
  const same = (view: Storage) => {
    for (const key of Object.keys(view)) if (box.getItem(key) === null) view.removeItem(key)
    for (const key of Object.keys(box)) view.setItem(key, box.getItem(key)!)
  }
  return () => {
    const page = { view: storageOf(), own: 0 }
    same(page.view)
    views.add(page)
    const told = (change: (to: Storage) => void) => {
      change(page.view)
      page.own++
      setTimeout(() => {
        change(box)
        page.own--
        for (const { view, own } of views) if (!own) same(view)
      }, ms)
    }
    return new Proxy(page.view, { get: (own, name) => (name === 'setItem' ? (key: string, text: string) => told(to => to.setItem(key, text)) : name === 'removeItem' ? (key: string) => told(to => to.removeItem(key)) : own[name as 'length']) })
  }
}

const PAGE_GLOBALS = ['window', 'globalThis', 'document', 'localStorage', 'location', 'setTimeout', 'navigator', 'indexedDB', 'parent', 'Date', 'addEventListener', 'fetch', 'AbortSignal', 'AbortController', 'BroadcastChannel']
const openPage = vm.compileFunction(page, PAGE_GLOBALS, { parsingContext: vm.createContext({}) })

function keptPage(storage: Storage, { held = [], from = NEW, at = OLD, locks = true, tags = {}, request, fetch }: { held?: string[]; from?: string; at?: string; locks?: boolean; tags?: Record<string, string>; request?: Request; fetch?: (url: string, init: RequestInit) => Promise<unknown> } = {}) {
  let hear: (event: unknown) => Promise<void> = async () => {}
  let wrote: (event: unknown) => void = () => {}
  let now = 0
  let later: (() => void)[] = []
  const said: { message: Saved; to: string }[] = []
  let cleared = 0
  const parent = { postMessage: (message: Saved, to: string) => said.push({ message, to }) }
  const url = new URL(at)
  const emptied = (work: Saved, before?: () => void) => globalThis.setImmediate(() => { before?.(); cleared++; (work['oncomplete'] as () => void)() })
  const db = { transaction: () => { const work: Saved = { objectStore: () => ({ clear: () => emptied(work), getAllKeys: () => { const all: Saved = { result: [] }; emptied(work, () => (all['onsuccess'] as () => void)()); return all } }) }; return work }, close() {} }
  const indexedDB = { open: () => { const asked: Saved = { result: db }; queueMicrotask(() => (asked['onsuccess'] as () => void)()); return asked } }
  const document = { querySelector: (selector: string) => { const content = tags[/name="([^"]+)"/.exec(selector)![1]!]; return content ? { content } : null } }
  const context = { document, fetch, AbortSignal, AbortController, BroadcastChannel: class { close() {} }, localStorage: storage, location: { host: url.host, protocol: url.protocol }, setTimeout: (fn: () => void, ms = 0) => { if (ms < 1000) setTimeout(fn, ms); else later.push(fn) }, navigator: locks ? { locks: { query: async () => ({ held: held.map(name => ({ name })) }), request } } : {}, indexedDB, parent, Date: { now: () => now }, addEventListener: (type: string, fn: typeof hear) => { if (type === 'storage') wrote = fn; else hear = fn } }
  openPage(...PAGE_GLOBALS.map(name => (name === 'window' || name === 'globalThis' ? context : context[name as keyof typeof context])))
  now = 1e6
  const pass = async (ms: number) => {
    now += ms
    for (const fn of later.splice(0)) fn()
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const send = async (data: unknown, { source = parent as unknown, origin = from } = {}) => {
    const before = said.length
    await hear({ data, source, origin })
    return said.slice(before).map(({ message }) => JSON.parse(JSON.stringify(message)))
  }
  let id = 0
  const ask: Ask = async question => {
    const mine = String(++id)
    return (await send({ ...question, id: mine })).find(message => message.id === mine)?.answer
  }
  return { ask, send, said, held, cleared: () => cleared, pass, wrote: (key: string | null) => wrote({ key }) }
}

const take = (here: Storage, kept: { ask: Ask }, more: Partial<TakeoverOptions> = {}) => takeOver({ account: ME, storage: here, ask: kept.ask, locks: null, pause: async () => {}, ...more }).then(async ({ came, settle }) => {
  await settle()
  return came
})

test('every kind of draft the app keeps is one the handover decides about', () => {
  const decided = ['legan.drafts.', 'legan.drafts.back', 'legan.drafts.changes.', 'legan.drafts.documents.', 'legan.drafts.one.', 'legan.drafts.sent']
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
  for (const key of Object.keys(saved).filter(key => key !== KEY)) assert.deepEqual(json(here, key.includes('.documents.') ? `${key}.r1` : key), saved[key as keyof typeof saved])
  assert.deepEqual(readDrafts(here, ME), { composerDrafts: { 'comment:ISS-1': 'Hello', 'start:s1': '{"input":{}}' }, issueDrafts: { eng: issue } })
  assert.deepEqual(Object.keys(old).sort(), ['legan.drafts.back', 'legan.split.a'])
  assert.equal(here.getItem(TAKEN_PREFIX + ME), null)
  assert.ok(kept.cleared() > 0)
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
  assert.deepEqual(readDrafts(here, ME), { composerDrafts: { 'comment:1': 'New\n\nOld', 'session:s:unsent': '{"text":"new"}' }, issueDrafts: { eng: issue('New') } })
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
  writeDraft(here, ME, 'composerDrafts', 'comment:1', undefined)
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
  assert.deepEqual([Object.keys(texts(here)).length, Object.keys(texts(old)).length], [61, 0])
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

test('an open old tab holds back only its own changes and documents, everything else is handed over, and the copies go once the tab is closed', async () => {
  const change = (id: string) => ({ id, turn: 0, at: 1, op: 'patch', collection: 'issues', record: id, data: { title: 'A' }, from: {} })
  const open = `legan.drafts.changes.${ME}.open`
  const left = `legan.drafts.changes.${ME}.closed`
  const documents = `legan.drafts.documents.${ME}`
  const old = storageOf({ ...drafts({ work: 'Hi' }), [open]: { format: 1, changes: [change('a')] }, [left]: { format: 1, changes: [change('b')] }, [documents]: { d: { requestId: 'r', baseRev: 1, content: { body: [] } } } })
  const here = storageOf()
  const before = old.getItem(KEY)
  const held = [open]
  const kept = keptPage(old, { held, tags: { 'legan-other-address': `${NEW} ${FACTORY}`, 'legan-places': PLACES } })
  await take(here, kept)
  await kept.pass(5000)
  assert.deepEqual([Object.keys(here).sort(), Object.keys(old).sort(), old.getItem(KEY), kept.cleared()], [[`legan.drafts.one.${ME}.composerDrafts.work`, left, ...[['drafts', 'composerDrafts', 'work'], ['changes', 'closed', 'b']].map(place => `${TAKEN_PREFIX}${ME}\n${JSON.stringify(place)}`)].sort(), [KEY, open, left, documents].sort(), before, 0])
  held.push(`legan.new.split.${ME}.open`, `legan.place.${ME}.open`)
  await kept.pass(1000)
  assert.deepEqual(Object.keys(old).sort(), [open, documents].sort(), 'a tab with today’s code waits its turn, so it stops nothing')
  assert.equal(await take(here, keptPage(old)), 2)
  assert.deepEqual([here.getItem(open) !== null, here.getItem(`${documents}.r`) !== null, old.length], [true, true, 0])
})

test('the workspace copy is emptied before the page answers, also when there was no text', async () => {
  const kept = keptPage(storageOf({ 'legan.split.a': '1' }))
  await take(storageOf(), kept)
  assert.equal(kept.cleared(), 1)
})

test('without locks to ask, text is handed over and its copy stays', async () => {
  const documents = { [`legan.drafts.documents.${ME}`]: { d: { requestId: 'r', baseRev: 1, content: { body: [] } } } }
  const old = storageOf({ ...drafts({ work: 'Hi' }), ...documents })
  const here = storageOf()
  await take(here, keptPage(old, { locks: false }))
  assert.deepEqual([texts(here)['work'], Object.keys(old)], ['Hi', [KEY, ...Object.keys(documents)]])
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
  const held = [`legan.drafts.changes.${ME}.open`]
  const kept = keptPage(old, { held })
  await take(here, { ask: question => (question.type === 'confirm' ? Promise.reject(new Error('cut off')) : kept.ask(question)) }).catch(() => {})
  writeDraft(here, ME, 'composerDrafts', 'comment:1', undefined)
  forgetDrafts(here, ME)
  here.removeItem(LEFT_MARK + ME)
  await take(here, kept)
  assert.deepEqual([texts(here), texts(old)], [{}, { 'comment:1': 'Hello' }])
  held.pop()
  await take(here, kept)
  assert.deepEqual([texts(here), texts(old)], [{}, {}])
})

test('/kept writes nothing while a tab may be writing there, whether it holds a lock or not, and catches up once it is quiet', async () => {
  const old = storageOf(drafts({ 'comment:1': 'Taken' }))
  const here = storageOf()
  const kept = keptPage(old)
  kept.wrote(KEY)
  await take(here, kept)
  for (let n = 0; n < 5; n++) {
    old.setItem(KEY, JSON.stringify({ composerDrafts: { 'comment:1': 'Taken', work: `typed ${n}` } }))
    kept.wrote(KEY)
    await kept.pass(1000)
    assert.deepEqual(texts(old), { 'comment:1': 'Taken', work: `typed ${n}` })
  }
  await kept.pass(1000)
  assert.deepEqual([texts(old), texts(here)], [{ work: 'typed 4' }, { 'comment:1': 'Taken' }])
})

for (const when of ['already deleted', 'not deleted yet'] as const) test(`a page from before the split does not delete text that came back to its app after it, ${when}`, async () => {
  const { boxes, textsAt, type, pageAt, start } = addresses()
  const text = { 'factory:comment:x': 'Back and forth' }
  type(FACTORY, 'factory:comment:x', text['factory:comment:x'])
  const held: string[] = []
  const before = pageAt(FACTORY, NEW, 'on', held)
  if (when === 'not deleted yet') before.wrote(KEY)
  const task = handover([{ at: new URL(FACTORY).host, ask: before.ask }])
  await (await task.bring({ account: ME, storage: boxes[NEW]!, pause: async () => {} })).settled
  assert.deepEqual([textsAt(NEW), textsAt(FACTORY)], [text, when === 'already deleted' ? {} : text])
  held.push(`legan.new.split.${ME}.f`, `legan.place.${ME}.f`)
  await start(FACTORY, 'split')
  assert.deepEqual([textsAt(NEW), textsAt(FACTORY)], [{}, text])
  for (let n = 0; n < 4; n++) await before.pass(1000)
  held.pop()
  for (let n = 0; n < 4; n++) await before.pass(1000)
  assert.deepEqual(textsAt(FACTORY), text)
})

test('a logout deletes under an open old tab too, but only what was listed, as it was listed', async () => {
  const issue = (title: string) => ({ title, description: '', links: [], subs: [] })
  const old = storageOf(drafts({ 'session:s:unsent': '{"text":"shown"}', 'session:t:unsent': '{"text":"shown"}' }, { eng: issue('Shown') }))
  const here = storageOf(drafts({ 'session:s:unsent': '{"text":"mine"}', 'session:t:unsent': '{"text":"mine"}' }, { eng: issue('Mine') }))
  const kept = keptPage(old, { held: [`legan.drafts.changes.${ME}.open`] })
  const there = handover([{ at: 'legan.app', ask: kept.ask }])
  await there.bring({ account: ME, storage: here })
  assert.equal(there.left().length, 3)
  old.setItem(KEY, JSON.stringify({ composerDrafts: { ...texts(old), 'session:t:unsent': '{"text":"shown, and more"}', work: 'New' }, issueDrafts: { eng: issue('Shown') } }))
  kept.wrote(KEY)
  await there.forget(ME, here)
  assert.deepEqual(texts(old), { 'session:t:unsent': '{"text":"shown, and more"}', work: 'New' })
  assert.deepEqual(issues(old), {})
})

test('another text at a place whose first text was handed over joins it, whether the first copy is still there or not', async () => {
  for (const waits of [false, true]) {
    const { boxes, textsAt, type, pageAt } = addresses()
    type(OLD, 'comment:1', 'Ask the roaster on Monday')
    const kept = pageAt(OLD, NEW, 'split')
    if (waits) kept.wrote(KEY)
    const bring = async () => (await handover([{ at: 'legan.app', ask: kept.ask }], 'task').bring({ account: ME, storage: boxes[NEW]!, pause: async () => {} })).settled
    await bring()
    assert.deepEqual([textsAt(NEW)['comment:1'], textsAt(OLD)['comment:1']], ['Ask the roaster on Monday', waits ? 'Ask the roaster on Monday' : undefined])
    if (waits) for (let n = 0; n < 4; n++) await kept.pass(1000)
    assert.deepEqual(textsAt(OLD), {})
    type(OLD, 'comment:1', 'And ask about decaf')
    await bring()
    assert.equal(textsAt(NEW)['comment:1'], 'Ask the roaster on Monday\n\nAnd ask about decaf', waits ? 'deleted later' : 'deleted at once')
  }
})

test('another new issue at a place whose first one was handed over waits, and replaces nothing', async () => {
  const issue = (title: string) => ({ title, description: '', links: [], subs: [] })
  const old = storageOf(drafts({}, { eng: issue('First') }))
  const here = storageOf()
  const kept = keptPage(old, { held: [`legan.drafts.changes.${ME}.old`] })
  await take(here, kept)
  old.setItem(KEY, JSON.stringify({ issueDrafts: { eng: issue('Second') } }))
  await take(here, kept)
  assert.deepEqual([issues(here)['eng']!.title, issues(old)['eng']!.title], ['First', 'Second'])
})

test('a text that goes on at the old address while its copy waits there takes the place of the shorter one', async () => {
  const { boxes, textsAt, type, pageAt } = addresses()
  type(OLD, 'comment:1', 'Ask the roaster')
  const kept = pageAt(OLD, NEW, 'split', [`legan.drafts.changes.${ME}.old`])
  const bring = async () => (await handover([{ at: 'legan.app', ask: kept.ask }], 'task').bring({ account: ME, storage: boxes[NEW]!, pause: async () => {} })).settled
  await bring()
  type(OLD, 'comment:1', 'Ask the roaster on Monday')
  await bring()
  assert.equal(textsAt(NEW)['comment:1'], 'Ask the roaster on Monday')
})

test('/kept deletes a copy once, and never what is written there again', async () => {
  const old = storageOf(drafts({ 'comment:1': 'Taken' }))
  const kept = keptPage(old)
  await take(storageOf(), kept)
  assert.deepEqual(texts(old), {})
  old.setItem(KEY, JSON.stringify({ composerDrafts: { 'comment:1': 'Taken' } }))
  for (let n = 0; n < 4; n++) await kept.pass(1000)
  assert.deepEqual(texts(old), { 'comment:1': 'Taken' })
})

test('a document with text at both addresses keeps both', async () => {
  const at = `legan.drafts.documents.${ME}`
  const entry = (requestId: string) => ({ requestId, baseRev: 1, content: { body: [requestId] }, base: [] })
  const old = storageOf({ [at]: { d: entry('old') } })
  const here = storageOf({ [at]: { d: entry('new') } })
  await take(here, keptPage(old))
  assert.deepEqual([json(here, at), json(here, `${at}.old`)], [{ d: entry('new') }, { d: entry('old') }])
  assert.equal(old.length, 0)
})

test('document text of every closed tab is handed over once and its place goes, the version before’s too', async () => {
  const at = `legan.drafts.documents.${ME}`
  const entry = (requestId: string) => ({ requestId, baseRev: 1, content: { body: [requestId] }, base: [] })
  const all = { [`${at}.1-2-3`]: { d: entry('one'), e: entry('two') }, [`${at}.4-5-6`]: { d: entry('three') }, [at]: { d: entry('before') } }
  const [old, here] = [storageOf(all), storageOf()]
  assert.equal(await take(here, keptPage(old)), 4)
  assert.deepEqual([Object.keys(here).filter(key => key.startsWith(at)).sort(), old.length], [['before', 'one', 'three', 'two'].map(id => `${at}.${id}`), 0])
  assert.deepEqual(json(here, `${at}.three`), { d: entry('three') })
  const again = storageOf(all)
  await take(here, keptPage(again))
  assert.deepEqual([Object.keys(here).filter(key => key.startsWith(at)).length, again.length], [4, 0])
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
  await kept.ask({ type: 'forget', account: ME, places: [] })
  assert.deepEqual([old.getItem(LEFT_MARK + ME), texts(old)], ['1', { 'comment:1': 'Hello' }])
})

const CHOICE = 'legan.choose.last.'
const LONGER = ME + '0'
const chosen = () => storageOf({ [CHOICE + ME]: { app: 'factory', slug: 'acme' }, [CHOICE + LONGER]: { app: 'task', slug: 'lark' } })
const stillChosen = (storage: Storage) => [ME, LONGER].filter(account => storage.getItem(CHOICE + account) !== null)

test('a logout forgets the product that account chose last, and no other account’s', async () => {
  const site = chosen()
  await keptPage(site).ask({ type: 'forget', account: ME, places: [] })
  assert.deepEqual(stillChosen(site), [LONGER])
})

test('a logout that was cut off forgets the chosen product when the next person starts', async () => {
  const site = chosen()
  site.setItem(LEFT_MARK + ME, '1')
  await keptPage(site).ask({ type: 'list', account: OTHER })
  assert.deepEqual(stillChosen(site), [LONGER])
})

test('where one address holds everything, wiping the text of an account takes its chosen product along', () => {
  const site = chosen()
  wipeText(site, ME)
  assert.deepEqual(stillChosen(site), [LONGER])
})

test('the page answers only the app at the other address, and names it in every answer', async () => {
  const kept = keptPage(storageOf(drafts({ work: 'Hi' })))
  const ask = { type: 'list', id: '1', account: ME }
  for (const origin of ['https://evil.example', OLD, 'http://task.legan.app', 'https://task.legan.app.evil.example', 'null']) assert.deepEqual(await kept.send(ask, { origin }), [], origin)
  assert.deepEqual(await kept.send(ask, { source: {} }), [])
  for (const data of [null, 'list', {}, { ...ask, type: 'toString' }, { ...ask, id: 1 }, { ...ask, account: 'a.b' }, { ...ask, account: undefined }, { ...ask, type: 'confirm' }, { ...ask, type: 'confirm', places: [1] }]) assert.deepEqual((await kept.send(data)).filter(said => said.answer), [], JSON.stringify(data))
  assert.equal((await kept.send(ask)).length, 1)
  assert.deepEqual([...new Set(kept.said.map(({ to, message }) => `${message['type']} ${to}`))], ['ready *', `answer ${NEW}`])
  assert.equal((await keptPage(storageOf(), { at: NEW, from: OLD }).send(ask)).length, 1)
})

test('the app hears only its own frame at the exact address', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const heard = new Set<(event: unknown) => void>()
  const sent: { data: { id: string }; to: string }[] = []
  const contentWindow = { postMessage: (data: { id: string }, to: string) => sent.push({ data, to }) }
  const frame = { contentWindow, remove() {} }
  const document = { createElement: () => frame, documentElement: { append() {} } } as unknown as Document
  const window = { addEventListener: (_: string, fn: (event: unknown) => void) => heard.add(fn), removeEventListener: (_: string, fn: (event: unknown) => void) => heard.delete(fn) } as unknown as Window
  const say = (data: unknown, origin = OLD, source: unknown = contentWindow) => { for (const fn of heard) fn({ data, origin, source }) }
  const kept = openKept(OLD, { asker: 'taking', document, window, limit: 40 })
  const answer = kept.ask({ type: 'list', account: ME })
  say({ type: 'ready' }, 'https://evil.example')
  say({ type: 'ready' }, OLD, {})
  await Promise.resolve()
  assert.equal(sent.length, 0)
  say({ type: 'ready' })
  await soon()
  assert.equal(sent[0]!.to, OLD)
  say({ type: 'answer', id: sent[0]!.data.id, answer: 'wrong' }, NEW)
  say({ type: 'answer', id: 'other', answer: 'wrong' })
  say({ type: 'answer', id: sent[0]!.data.id, answer: 'right' })
  assert.equal(await answer, 'right')
  const unanswered = assert.rejects(kept.ask({ type: 'list', account: ME }), /no answer/)
  t.mock.timers.tick(40)
  await unanswered
  kept.close()
  assert.equal(heard.size, 0)
})

type Shown = { said: { type: string; id: string; asker: string }[]; isGone: boolean; say(data: unknown): void }

function appPage() {
  const frames: Shown[] = []
  const heard = new Set<(event: unknown) => void>()
  const window = { addEventListener: (_: string, fn: (event: unknown) => void) => heard.add(fn), removeEventListener: (_: string, fn: (event: unknown) => void) => heard.delete(fn) } as unknown as Window
  const createElement = () => {
    const shown: Shown = { said: [], isGone: false, say: data => { for (const fn of heard) fn({ data, origin: OLD, source: contentWindow }) } }
    const contentWindow = { postMessage: (data: Shown['said'][number]) => shown.said.push(data) }
    return { shown, contentWindow, remove: () => { shown.isGone = true } }
  }
  const document = { createElement, documentElement: { append: (frame: { shown: Shown }) => frames.push(frame.shown) } } as unknown as Document
  const heardThere: unknown[] = []
  const open = (asker: 'taking' | 'leaving') => openKept(OLD, { asker, document, window, limit: 40, ...(asker === 'leaving' && { say: said => heardThere.push(said) }) })
  return { frames, heard, heardThere, open }
}

const APART = { type: 'ready', apart: true }
const soon = () => new Promise(resolve => globalThis.setImmediate(resolve))
const answered = (frame: Shown, i: number) => frame.say({ type: 'answer', id: frame.said[i]!.id, answer: frame.said[i]!.asker })

test('the handover and the logout ask one frame, each hears its own answers, and closing one leaves it to the other', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { frames, heard, heardThere, open } = appPage()
  const [taking, leaving] = [open('taking'), open('leaving')]
  const both = [taking.ask({ type: 'list' }), leaving.ask({ type: 'all' })]
  frames[0]!.say(APART)
  await soon()
  assert.deepEqual([frames.length, frames[0]!.said.map(({ type, asker }) => `${type} ${asker}`)], [1, ['list taking', 'all leaving']])
  frames[0]!.say({ type: 'heard' })
  answered(frames[0]!, 1)
  answered(frames[0]!, 0)
  assert.deepEqual([await Promise.all(both), heardThere], [['taking', 'leaving'], [{ type: 'heard' }]])
  leaving.mustAnswer()
  taking.close()
  assert.deepEqual([frames.length, frames[0]!.isGone], [1, false])
  const last = leaving.ask({ type: 'held' })
  await soon()
  answered(frames[0]!, 2)
  assert.equal(await last, 'leaving')
  leaving.close()
  assert.deepEqual([frames[0]!.isGone, heard.size], [true, 0])
  open('taking')
  assert.equal(frames.length, 2)
})

test('a page that does not say it keeps the two apart gets a frame for each', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [first, second] of [['taking', 'leaving'], ['leaving', 'taking']] as const) {
    const { frames, open } = appPage()
    const [one, two] = [open(first), open(second)]
    const asked = [one.ask({ type: 'list' }), two.ask({ type: 'list' })]
    frames[0]!.say({ type: 'ready' })
    await soon()
    assert.equal(frames.length, 2)
    frames[1]!.say({ type: 'ready' })
    await soon()
    assert.deepEqual(frames.map(({ said }) => said.map(({ asker }) => asker)), [[first], [second]])
    for (const frame of frames) answered(frame, 0)
    assert.deepEqual(await Promise.all(asked), [first, second])
    one.close()
    assert.deepEqual(frames.map(({ isGone }) => isGone), [true, false])
  }
})

test('a frame that never opened is loaded again for a logout, and the handover gets no answer from the new one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { frames, open } = appPage()
  const [taking, leaving] = [open('taking'), open('leaving')]
  const unanswered = assert.rejects(taking.ask({ type: 'confirm' }), /no answer/)
  leaving.mustAnswer()
  leaving.mustAnswer()
  const asked = leaving.ask({ type: 'all' })
  assert.equal(frames.length, 2)
  frames[1]!.say(APART)
  await soon()
  assert.deepEqual(frames.map(({ said, isGone }) => [said.map(({ asker }) => asker), isGone]), [[[], false], [['leaving'], false]])
  t.mock.timers.tick(39)
  answered(frames[1]!, 0)
  assert.equal(await asked, 'leaving')
  t.mock.timers.tick(1)
  await unanswered
  frames[0]!.say(APART)
  await soon()
  assert.deepEqual(frames[0]!.said, [])
})

test('a frame that is only slow serves the logout as soon as it opens, and the second one goes away', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { frames, open } = appPage()
  const [taking, leaving] = [open('taking'), open('leaving')]
  leaving.mustAnswer()
  const both = [taking.ask({ type: 'list' }), leaving.ask({ type: 'all' })]
  frames[0]!.say(APART)
  await soon()
  assert.deepEqual(frames.map(({ said, isGone }) => [said.length, isGone]), [[2, false], [0, true]])
  answered(frames[0]!, 0)
  answered(frames[0]!, 1)
  assert.deepEqual((await Promise.all(both)).sort(), ['leaving', 'taking'])
})

test('what one side was told never lets the other side delete it, and a question that names nobody has a memory of its own', async () => {
  const typedOn = async (asks: [string | undefined, string | undefined]) => {
    const storage = storageOf(drafts({ work: 'First' }))
    const kept = keptPage(storage)
    const question = (type: 'list' | 'confirm', asker: string | undefined, more: object = {}) => kept.ask({ type, account: ME, ...(asker !== undefined && { asker }), ...more })
    const { drafts: [first], look } = await question('list', asks[0]) as { drafts: { place: string }[]; look: number }
    storage.setItem(KEY, JSON.stringify({ composerDrafts: { work: 'Typed on' } }))
    await question('list', asks[1])
    await question('confirm', asks[0], { places: [first!.place], ...(asks[0] !== undefined && { look }) })
    return texts(storage)?.['work']
  }
  assert.equal(await typedOn(['taking', 'leaving']), 'Typed on')
  assert.equal(await typedOn(['leaving', 'taking']), 'Typed on')
  assert.equal(await typedOn([undefined, 'leaving']), 'Typed on')
  assert.equal(await typedOn(['taking', undefined]), 'Typed on')
  assert.equal(await typedOn(['taking', 'taking']), 'Typed on')
  assert.equal(await typedOn([undefined, undefined]), undefined)
  const kept = keptPage(storageOf(drafts({ work: 'Hi' })))
  assert.deepEqual(kept.said[0]!.message['apart'], true)
  for (const look of ['1', null, 1.5, {}]) assert.deepEqual(await kept.send({ type: 'confirm', id: '1', account: ME, places: [], look }), [])
  for (const asker of [1, null, 'A b', {}]) assert.deepEqual(await kept.send({ type: 'list', id: '1', account: ME, asker }), [])
})

test('each confirm deletes only what its own list handed out, in any order, and one whose list is forgotten deletes nothing', async () => {
  type List = { drafts: { place: string }[]; look: number }
  const run = async (order: (looks: List[]) => number[], lists: string[]) => {
    const storage = storageOf()
    const kept = keptPage(storage, { held: [`legan.drafts.changes.${ME}.open`] })
    const looks: List[] = []
    for (const work of lists) {
      storage.setItem(KEY, JSON.stringify({ composerDrafts: { work } }))
      looks.push(await kept.ask({ type: 'list', account: ME }) as List)
    }
    for (const look of order(looks)) await kept.ask({ type: 'confirm', account: ME, places: [looks[0]!.drafts[0]!.place], look })
    kept.held.length = 0
    for (let i = 0; i < 4; i++) await kept.pass(3000)
    return texts(storage)?.['work']
  }
  const TWO = ['First', 'First and more']
  assert.equal(await run(([one]) => [one!.look], TWO), 'First and more')
  assert.equal(await run(([, two]) => [two!.look], TWO), undefined)
  assert.equal(await run(([one, two]) => [one!.look, two!.look], TWO), undefined)
  assert.equal(await run(([one, two]) => [two!.look, one!.look], TWO), undefined)
  const same = Array.from({ length: 12 }, () => 'First')
  assert.equal(await run(([one]) => [one!.look], same), 'First')
  assert.equal(await run(all => [all.at(-1)!.look], same), undefined)
  assert.equal(await run(() => [999], ['First']), 'First')
})

test('what an open old tab holds back is counted before logging out, without its text, and stays where it is', async () => {
  const own = `legan.drafts.changes.${ME}.open`
  const change = { id: 'm1', turn: 0, at: 1, op: 'patch', collection: 'issues', record: 'ISS-1', data: { title: 'Secret' }, from: {} }
  const saved = { [own]: { format: 1, changes: [change, { ...change, id: 'm2' }] }, [`legan.drafts.changes.${ME}.idle`]: { format: 1, changes: [] }, [`legan.drafts.documents.${ME}`]: { d1: { content: { body: ['Secret'] } }, 'd1\nr0': { content: { body: ['Secret'] } }, d2: { content: { body: [] } } } }
  const old = storageOf(saved)
  const here = storageOf()
  const kept = keptPage(old, { held: [own, `legan.drafts.changes.${ME}.idle`] })
  const there = handover([{ at: 'legan.app', ask: kept.ask }])
  await there.bring({ account: ME, storage: here })
  assert.equal(there.left().length, 3)
  assert.ok(there.left().every(({ stuck }) => stuck))
  assert.ok(!JSON.stringify(kept.said).includes('Secret'))
  assert.deepEqual([here.length, Object.keys(old)], [0, Object.keys(saved)])
  kept.held.length = 0
  await there.bring({ account: ME, storage: here })
  assert.ok(there.left().every(({ id }) => !id.startsWith('held')))
})

test('logging out at an app address empties the workspace copy once the lock of a closing tab there is free', async () => {
  const held = [`legan.drafts.changes.${ME}.closing`]
  const kept = keptPage(storageOf(), { held, at: FACTORY, from: OLD, tags: { 'legan-other-address': `${OLD} ${FACTORY}`, 'legan-places': PLACES } })
  const answer = kept.ask({ type: 'forget', account: ME, places: [] })
  await new Promise(resolve => setTimeout(resolve, 250))
  assert.equal(kept.cleared(), 0)
  held.length = 0
  await answer
  assert.equal(kept.cleared(), 1)
})

test('logging out deletes what was listed and the workspace copy, also under an open old tab', async () => {
  const old = storageOf({ ...drafts({ 'session:s:unsent': '{"text":"old"}' }), [`legan.drafts.changes.${ME}.open`]: { format: 1, changes: [] } })
  const here = storageOf(drafts({ 'session:s:unsent': '{"text":"new"}' }))
  const kept = keptPage(old, { held: [`legan.drafts.changes.${ME}.open`] })
  const there = handover([{ at: 'legan.app', ask: kept.ask }])
  await there.bring({ account: ME, storage: here })
  assert.deepEqual(there.left().map(({ id }) => id), ['["drafts","composerDrafts","session:s:unsent"]'])
  const prints = `${TAKEN_PREFIX}${ME}@legan.app`
  here.setItem(prints, JSON.stringify({ '["drafts","composerDrafts","session:s:unsent"]': 'x', other: 'y' }))
  await there.forget(ME, here)
  assert.deepEqual([old.getItem(KEY), kept.cleared(), here.getItem(`${prints}\n["drafts","composerDrafts","session:s:unsent"]`)], [null, 1, 'null'])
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

const FACTORY = 'https://factory.legan.app'
const ALL = [OLD, NEW, FACTORY]
const PLACES = `factory=${FACTORY} task=${NEW}`
const edit = (title: string) => JSON.stringify({ mine: { title }, base: { title: 'As saved' } })
type Mode = 'on' | 'split' | 'back'
const APPS: Record<Mode, Record<string, { app: string; others: string[] }>> = {
  on: { [NEW]: { app: '', others: [OLD, FACTORY] } },
  back: { [OLD]: { app: '', others: [NEW, FACTORY] } },
  split: { [NEW]: { app: 'task', others: [OLD] }, [FACTORY]: { app: 'factory', others: [OLD, NEW] } },
}

function addresses() {
  const boxes: Record<string, Storage> = Object.fromEntries(ALL.map(origin => [origin, storageOf()]))
  const textsAt = (origin: string): Record<string, string> => texts(boxes[origin]!)
  const typeInOldTab = (origin: string, key: string, text: string) => boxes[origin]!.setItem(KEY, JSON.stringify({ ...json(boxes[origin]!, KEY), composerDrafts: { ...json(boxes[origin]!, KEY)?.composerDrafts, [key]: text } }))
  const type = (origin: string, key: string, text: string) => void writeDraft(boxes[origin]!, ME, 'composerDrafts', key, text)
  const clear = (origin: string, key: string) => void writeDraft(boxes[origin]!, ME, 'composerDrafts', key, undefined)
  const pageAt = (at: string, from: string, mode: Mode, held: string[] = []) => keptPage(boxes[at]!, { at, from, held, tags: { 'legan-other-address': ALL.filter(origin => origin !== at).join(' '), ...(mode === 'split' && { 'legan-places': PLACES }) } })
  function there(origin: string, mode: Mode, next: () => void = () => {}, held: string[] = []) {
    const { app, others } = APPS[mode][origin]!
    const both = handover(others.map(at => {
      const kept = pageAt(at, origin, mode, held)
      return { at: new URL(at).host, ask: async (question: Parameters<Ask>[0]) => { next(); const answer = await kept.ask(question); next(); return answer } }
    }), app)
    const bring: typeof both.bring = async options => {
      const brought = await both.bring({ pause: async () => {}, ...options })
      await brought.settled
      return brought
    }
    return { ...both, bring }
  }
  async function start(origin: string, mode: Mode, cut = Infinity) {
    let step = 0
    const next = () => { if (step++ >= cut) throw new Error('the page closed') }
    const closing = new Proxy(boxes[origin]!, { get: (box, name) => (name === 'setItem' || name === 'removeItem' ? (...args: [string, string]) => { next(); (box[name] as (...args: string[]) => void)(...args) } : box[name as 'length']) })
    await there(origin, mode, next).bring({ account: ME, storage: closing })
    return step > cut
  }
  const everywhere = () => ALL.flatMap(origin => Object.keys(boxes[origin]!).filter(key => key.startsWith('legan.drafts.')).map(key => boxes[origin]!.getItem(key)!)).join('\n')
  return { boxes, textsAt, type, typeInOldTab, clear, there, start, everywhere, pageAt }
}

const OF_THE_FACTORY = { 'factory:edit:requirements:REQ-1': edit('Mine'), 'factory:new:work:p': '{"title":"New"}', 'factory:comment:requirement:REQ-1': 'A comment', 'factory:reply:c-1': 'A reply', 'factory:review:a-1': '{"text":"x"}', 'factory:result:run:case': '{"note":"x"}', 'attempt:a-1:answer': 'Yes', 'factory:p': 'Ask', 'factory:p:sources': 'd-1', 'factory:p:files:unsent': '[]', 'factory:p:extras:unsent': '{"quote":null}', 'factory-chat:p': 'To the agents' }
const OF_TASK = { 'activity:update:initiative:i': '{"version":2,"by":null,"author":null,"lines":["First"],"links":[],"health":"On track"}', 'activity:comment:project:p': 'First', work: 'A message', bot: 'Hi', 'bot:msg-1': '{"text":"x"}', 'session:s-1': 'A reply', 'comment:ENG-1': 'Hello', 'reply:c-2': 'Me too', 'start:s-2': '{}', 'something:new': 'Nobody knows this key' }

test('the frame and the app agree on which keys are the Factory’s', () => {
  assert.ok(page.includes(`  const REST = '${REST}'\n  const OWNERS = ${JSON.stringify(OWNERS)}\n`))
  for (const key of Object.keys(OF_THE_FACTORY)) assert.equal(ownerOf(key), 'factory', key)
  for (const key of ['factory', 'factory-chat', 'attempt']) assert.equal(ownerOf(key), 'factory', key)
  for (const key of [...Object.keys(OF_TASK), 'attempts:a', 'my-factory:x']) assert.equal(ownerOf(key), 'task', key)
})

test('once Bot is open its text is its own, the message being written and the ones waiting, in the app and in the frame', () => {
  const rule = /^  const ownerOf = .*$/m.exec(page)![0]
  const owners = [...OWNERS, ['bot', ['bot']]] as unknown as typeof OWNERS
  const inFrame = vm.runInNewContext(`const REST = '${REST}'\nconst OWNERS = ${JSON.stringify(owners)}\n${rule}\nkey => ownerOf(['drafts', 'composerDrafts', key])`) as (key: string) => string
  for (const [key, owner] of Object.entries({ bot: 'bot', 'bot:msg-1': 'bot', 'bot:files:unsent': 'bot', 'bots:x': 'task', work: 'task', 'factory:p': 'factory', factory: 'factory' })) assert.deepEqual([ownerOf(key, owners), inFrame(key)], [owner, owner], key)
})

type First<K> = K extends `${infer P}:${string}` ? P : K
const WORDS: Record<First<Parameters<typeof saveDraft>[0]>, 'factory' | 'task'> = { activity: 'task', factory: 'factory', 'factory-chat': 'factory', attempt: 'factory', work: 'task', bot: 'task', session: 'task', start: 'task', comment: 'task', reply: 'task', issue: 'task' }

test('every draft key the type of saveDraft allows has an owner, and the app and the frame agree', () => {
  for (const [first, owner] of Object.entries(WORDS)) assert.equal(ownerOf(`${first}:x`), owner, first)
  for (const [, words] of OWNERS) for (const word of words) assert.ok(Object.hasOwn(WORDS, word), `the list gives ${word} to a product, and no draft starts with it`)
  const owned: readonly (readonly [string, readonly string[]])[] = OWNERS
  for (const { key, open } of products) if (open && key !== REST && Object.hasOwn(WORDS, key)) assert.ok(owned.find(([app]) => app === key)?.[1].includes(key), `${key} is open and drafts start with ${key}: add it to its drafts in the product list`)
})

test('drafts are written through saveDraft alone, whose type refuses a key without an owner', () => {
  const files = readdirSync(app, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !/\.(test|stories)\.tsx?$/.test(name))
  const writes = files.filter(name => /composerDrafts: (?!drafts \})/.test(readFileSync(new URL(name, app), 'utf8'))).sort()
  assert.deepEqual(writes, ['lib/remote/stored.ts', 'lib/store.ts', 'pages/issue/data.ts'], 'write drafts with saveDraft or useDraft from lib/drafts.ts')
})

test('after the split each app takes only its own text, and a key nobody knows is Task’s', async () => {
  const { textsAt, type, start } = addresses()
  for (const origin of [OLD, NEW]) for (const [key, text] of Object.entries({ ...OF_THE_FACTORY, ...OF_TASK })) type(origin, key, text)
  await start(FACTORY, 'split')
  await start(NEW, 'split')
  assert.deepEqual([textsAt(FACTORY), textsAt(NEW), textsAt(OLD)], [OF_THE_FACTORY, OF_TASK, {}])
})

test('text waits where it is until its own app is opened, whichever is opened first and however late', async () => {
  const { textsAt, type, start } = addresses()
  type(NEW, 'factory:comment:x', 'For the Factory')
  type(OLD, 'attempt:a:answer', 'Also for the Factory')
  type(OLD, 'comment:ENG-1', 'For Task')
  for (let day = 0; day < 3; day++) await start(NEW, 'split')
  assert.deepEqual([textsAt(NEW), textsAt(OLD)], [{ 'factory:comment:x': 'For the Factory', 'comment:ENG-1': 'For Task' }, { 'attempt:a:answer': 'Also for the Factory' }])
  await start(FACTORY, 'split')
  assert.deepEqual([textsAt(FACTORY), textsAt(NEW), textsAt(OLD)], [{ 'factory:comment:x': 'For the Factory', 'attempt:a:answer': 'Also for the Factory' }, { 'comment:ENG-1': 'For Task' }, {}])
})

test('after the split nothing typed at an app address ever moves: chats, documents and waiting changes stay', async () => {
  const { boxes, textsAt, type, start } = addresses()
  const change = { format: 1, changes: [{ id: 'm', turn: 0, at: 1, op: 'patch', collection: 'documents', record: 'd', data: { title: 'A' }, from: {} }] }
  for (const origin of [NEW, FACTORY]) {
    type(origin, 'session:s-1', `A reply at ${origin}`)
    boxes[origin]!.setItem(`legan.drafts.documents.${ME}`, JSON.stringify({ d: { requestId: origin, baseRev: 1, content: { body: [origin] } } }))
    boxes[origin]!.setItem(`legan.drafts.changes.${ME}.t`, JSON.stringify(change))
  }
  const before = JSON.stringify(ALL.map(origin => ({ ...boxes[origin] })))
  for (const origin of [NEW, FACTORY, NEW, FACTORY]) await start(origin, 'split')
  assert.equal(JSON.stringify(ALL.map(origin => ({ ...boxes[origin] }))), before)
  assert.equal(textsAt(FACTORY)['session:s-1'], `A reply at ${FACTORY}`)
})

test('split off and on again, with text typed in each state', async () => {
  const { textsAt, type, start } = addresses()
  type(FACTORY, 'factory:edit:requirements:REQ-1', edit('In the split'))
  type(FACTORY, 'session:s-1', 'A chat in the Factory')
  await start(NEW, 'on')
  assert.deepEqual([textsAt(NEW), textsAt(FACTORY)], [{ 'factory:edit:requirements:REQ-1': edit('In the split'), 'session:s-1': 'A chat in the Factory' }, {}])
  type(NEW, 'factory:comment:x', 'With the split off')
  await start(FACTORY, 'split')
  await start(NEW, 'split')
  assert.deepEqual([textsAt(FACTORY), textsAt(NEW)], [{ 'factory:edit:requirements:REQ-1': edit('In the split'), 'factory:comment:x': 'With the split off' }, { 'session:s-1': 'A chat in the Factory' }])
  await start(OLD, 'back')
  assert.deepEqual([Object.keys(textsAt(OLD)).sort(), textsAt(FACTORY), textsAt(NEW)], [['factory:comment:x', 'factory:edit:requirements:REQ-1', 'session:s-1'], {}, {}])
})

test('a page that closes at any step of the handover leaves every text at one address at least, and the next start finishes', async () => {
  const texts = ['Text one', 'Text two', 'Text three', 'Text four']
  for (const [origin, mode] of [[FACTORY, 'split'], [NEW, 'on'], [OLD, 'back']] as const) {
    let steps = 0
    for (let cut = true; cut; steps++) {
      const { textsAt, type, start, everywhere } = addresses()
      type(NEW, 'factory:edit:requirements:REQ-1', edit(texts[0]!))
      type(NEW, 'factory:comment:x', texts[1]!)
      type(OLD, 'factory:comment:y', texts[2]!)
      type(FACTORY, 'factory:comment:z', texts[3]!)
      cut = await start(origin, mode, steps)
      for (const text of texts) assert.ok(everywhere().includes(text), `${origin} ${mode}, closed at step ${steps}: ${text}`)
      await start(origin, mode)
      const all = Object.values(textsAt(origin)).join('\n')
      for (const text of texts) assert.equal(all.split(text).length, 2, `${origin} ${mode}, closed at step ${steps}, then opened: ${text}`)
    }
    assert.ok(steps > 12, `only ${steps} steps for ${origin} ${mode}`)
  }
})

test('a lost answer to the delete never costs the text when it goes back and comes again', async () => {
  for (let step = 0, cut = true; cut; step++) {
    const { textsAt, type, start } = addresses()
    type(FACTORY, 'factory:comment:x', 'Hello')
    cut = await start(NEW, 'on', step)
    await start(FACTORY, 'split')
    assert.equal(textsAt(FACTORY)['factory:comment:x'], 'Hello', `closed at step ${step}`)
    await start(NEW, 'on')
    assert.equal(textsAt(NEW)['factory:comment:x'], 'Hello', `closed at step ${step}`)
  }
})

function running(boxes: Record<string, Storage>, origin: string, composerDrafts: Record<string, unknown> = {}) {
  let state: { composerDrafts: Record<string, unknown>; issueDrafts: Record<string, unknown> } = { composerDrafts, issueDrafts: {} }
  const listeners = new Set<() => void>()
  const store = { getState: () => state, update: (next: object) => { state = { ...state, ...next }; for (const fn of listeners) fn() }, subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) } }
  const heard = new Map<string, (event: Event) => void>()
  const stop = keepDrafts({ store, storage: boxes[origin]!, account: ME, page: { document: { visibilityState: 'hidden' }, addEventListener: (type, fn) => { heard.set(type, fn) }, removeEventListener() {} }, timers: { set: fn => fn(), clear: () => {} } })
  return { store, stop, hide: () => { for (const fn of heard.values()) fn(new Event('pagehide')) } }
}

test('two different edits of one Factory record are both kept, and the second comes once the first is done', async () => {
  const { boxes, textsAt, type, there } = addresses()
  const key = 'factory:edit:requirements:REQ-1'
  type(NEW, key, edit('At task'))
  const { store, stop } = running(boxes, FACTORY, { [key]: edit('At the Factory') })
  const other = there(FACTORY, 'split')
  const bring = () => other.bring({ account: ME, storage: boxes[FACTORY]!, running: () => store })
  await bring()
  assert.deepEqual([store.getState().composerDrafts[key], textsAt(NEW)[key]], [edit('At the Factory'), edit('At task')])
  assert.equal(other.freed(store.getState()), false)
  store.update({ composerDrafts: {} })
  assert.equal(other.freed(store.getState()), true)
  await bring()
  stop()
  assert.deepEqual([store.getState().composerDrafts[key], textsAt(NEW)[key], other.freed({ composerDrafts: {} })], [edit('At task'), undefined, false])
})

test('a Task tab that still holds a Factory draft in memory never writes it back, and no second copy comes over', async () => {
  const { boxes, textsAt, type, start } = addresses()
  const key = 'factory:edit:requirements:REQ-1'
  type(NEW, key, edit('Typed before the split'))
  type(NEW, 'comment:ENG-1', 'Hello')
  const tab = running(boxes, NEW)
  assert.equal(tab.store.getState().composerDrafts[key], edit('Typed before the split'))
  await start(FACTORY, 'split')
  assert.equal(textsAt(NEW)[key], undefined)
  tab.store.update({ composerDrafts: { ...tab.store.getState().composerDrafts, 'comment:ENG-1': 'Hello there', work: 'One more' } })
  tab.hide()
  tab.stop()
  assert.deepEqual(textsAt(NEW), { 'comment:ENG-1': 'Hello there', work: 'One more' })
  const { [key]: _saved, ...rest } = textsAt(FACTORY)
  assert.deepEqual(rest, {})
  writeDraft(boxes[FACTORY]!, ME, 'composerDrafts', key, undefined)
  await start(FACTORY, 'split')
  assert.equal(textsAt(FACTORY)[key], undefined)
})

test('after the split no frame sets the mark, the one at an app address leaves the workspace copy alone, and one at legan.app clears it', async () => {
  for (const at of [NEW, OLD]) {
    const { boxes, textsAt, type, pageAt } = addresses()
    type(at, 'factory:comment:x', 'Unsent')
    type(at, 'comment:1', 'Not the Factory’s')
    const kept = pageAt(at, FACTORY, 'split')
    const other = handover([{ at: new URL(at).host, ask: kept.ask }], 'factory')
    await (await other.bring({ account: ME, storage: boxes[FACTORY]!, pause: async () => {} })).settled
    assert.equal(kept.cleared(), at === OLD ? 1 : 0)
    await other.forget(ME, boxes[FACTORY]!)
    assert.deepEqual([boxes[at]!.getItem(LEFT_MARK + ME), textsAt(at)], [null, { 'comment:1': 'Not the Factory’s' }])
  }
})

test('text at an app address whose account logged out there is not handed over', async () => {
  const { boxes, textsAt, type, start } = addresses()
  type(NEW, 'factory:comment:x', 'Agreed to lose')
  boxes[NEW]!.setItem(LEFT_MARK + ME, String(Date.now()))
  await start(FACTORY, 'split')
  assert.deepEqual([textsAt(FACTORY), boxes[NEW]!.getItem(LEFT_MARK + ME) !== null], [{}, true])
})

test('an address where nothing was ever stored answers with nothing', async () => {
  const { pageAt } = addresses()
  for (const mode of ['on', 'back', 'split'] as const) for (const at of ALL) for (const from of ALL.filter(origin => origin !== at)) {
    assert.deepEqual(JSON.parse(JSON.stringify(await pageAt(at, from, mode).ask({ type: 'list', account: ME }))), { drafts: [], held: [], look: 1 })
  }
})

test('logging out deletes the copy of a text that came over and still waits to be deleted, but not what was typed there since', async () => {
  for (const since of [null, 'Typed since']) {
    const { boxes, textsAt, type, pageAt } = addresses()
    type(OLD, 'comment:1', 'Agreed to lose')
    const kept = pageAt(OLD, NEW, 'split')
    kept.wrote(KEY)
    const other = handover([{ at: 'legan.app', ask: kept.ask }], 'task')
    await (await other.bring({ account: ME, storage: boxes[NEW]!, pause: async () => {} })).settled
    assert.deepEqual([other.left(), textsAt(OLD)], [[], { 'comment:1': 'Agreed to lose' }])
    if (since) type(OLD, 'comment:1', since)
    await other.forget(ME, boxes[NEW]!)
    assert.deepEqual(textsAt(OLD), since ? { 'comment:1': since } : {})
  }
})

test('the start waits for no confirmation, and text the app already had goes at a logout before it', async () => {
  const { boxes, textsAt, type, pageAt } = addresses()
  type(OLD, 'comment:1', 'Sent before')
  const kept = pageAt(OLD, NEW, 'split')
  const list = await kept.ask({ type: 'list', account: ME }) as { drafts: { place: string; value: string }[] }
  const print = createHash('sha256').update(list.drafts[0]!.value).digest('hex')
  boxes[NEW]!.setItem(`${TAKEN_PREFIX}${ME}@legan.app`, JSON.stringify({ [list.drafts[0]!.place]: print }))
  const other = handover([{ at: 'legan.app', ask: question => (question.type === 'confirm' ? new Promise(() => {}) : kept.ask(question)) }], 'task')
  await other.bring({ account: ME, storage: boxes[NEW]!, locks: null })
  assert.deepEqual([textsAt(NEW), other.left(), textsAt(OLD)], [{}, [], { 'comment:1': 'Sent before' }])
  await other.forget(ME, boxes[NEW]!)
  assert.deepEqual(textsAt(OLD), {})
})

test('text that one tab sends while another tab of the app still starts does not come back as a draft', async () => {
  const { boxes, textsAt, type, there } = addresses()
  type(OLD, 'comment:1', 'Sent at once')
  const locks = locksOf()
  const bring = (send = () => {}) => there(NEW, 'split').bring({ account: ME, storage: boxes[NEW]!, locks, pause: async ms => { if (ms >= 400) send() } }).then(({ settled }) => settled)
  const first = bring()
  await bring(() => writeDraft(boxes[NEW]!, ME, 'composerDrafts', 'comment:1', undefined))
  await first
  assert.deepEqual([textsAt(NEW), textsAt(OLD)], [{}, {}])
  await bring()
  assert.deepEqual(textsAt(NEW), {})
})

test('/kept reads old and new text by the same rule as the app: what was sent is not handed over, what an old tab typed since is', async () => {
  const old = storageOf(drafts({ 'comment:1': 'Sent', 'comment:2': 'Went on ü 😀', 'comment:3': 'Untouched' }))
  writeDraft(old, ME, 'composerDrafts', 'comment:1', undefined)
  writeDraft(old, ME, 'composerDrafts', 'comment:2', 'Went on ü 😀, here')
  const list = async () => Object.fromEntries((await keptPage(old).ask({ type: 'list', account: ME }) as { drafts: { place: string; value: string }[] }).drafts.map(({ place, value }) => [JSON.parse(place)[2], JSON.parse(value)]))
  assert.deepEqual(await list(), { 'comment:2': 'Went on ü 😀, here', 'comment:3': 'Untouched' })
  assert.deepEqual(await list(), texts(old))
  old.setItem(KEY, JSON.stringify({ composerDrafts: { 'comment:1': 'Typed in the old tab', 'comment:2': 'Went on ü 😀' } }))
  assert.deepEqual(await list(), { 'comment:1': 'Typed in the old tab', 'comment:2': 'Went on ü 😀, here' })
  const here = storageOf()
  await take(here, keptPage(old))
  assert.deepEqual([texts(here), old.length], [{ 'comment:1': 'Typed in the old tab', 'comment:2': 'Went on ü 😀, here' }, 0])
})

test('/kept changes the shared old value only when no tab from before is open, also one of the same kind of start', async () => {
  const tab = [`legan.new.split.${ME}.t`, `legan.drafts.changes.${ME}.t`]
  for (const [held, gone] of [[tab, false], [[...tab, `legan.place.${ME}.t`], true]] as const) {
    const old = storageOf(drafts({ 'factory:comment:x': 'For the Factory' }))
    const kept = keptPage(old, { held: [...held], at: NEW, from: FACTORY, tags: { 'legan-other-address': `${OLD} ${FACTORY}`, 'legan-places': PLACES } })
    await take(storageOf(), kept)
    assert.equal(old.getItem(KEY) === null, gone)
  }
})

test('/kept deletes only while it alone writes', async () => {
  const { request } = locksOf()
  const old = storageOf(drafts({ work: 'Hi' }))
  const kept = keptPage(old, { request })
  const list = await kept.ask({ type: 'list', account: ME }) as { drafts: { place: string }[] }
  let free = () => {}
  void request('legan.text', () => new Promise<void>(resolve => { free = resolve }))
  const gone = kept.ask({ type: 'confirm', account: ME, places: list.drafts.map(({ place }) => place) })
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.deepEqual(texts(old), { work: 'Hi' })
  free()
  await gone
  assert.deepEqual(texts(old), {})
})

for (const [how, late, oldTabs] of [['late', 0, []], ['later than the lock waits', 4, []], ['late, while old tabs without the lock keep typing at two addresses', 1, [OLD, NEW]]] as const) test(`both apps opened at the same moment never block each other and lose no text, though each sees the other’s writes ${how}`, async () => {
  const tags = (at: string) => ({ 'legan-other-address': ALL.filter(origin => origin !== at).join(' '), 'legan-places': PLACES })
  for (let round = 0; round < 60; round++) {
    const boxes = Object.fromEntries(ALL.map(origin => [origin, storageOf()]))
    const put = (origin: string, more: Record<string, string>) => boxes[origin]!.setItem(KEY, JSON.stringify({ composerDrafts: more }))
    put(OLD, { 'factory:reply:c2': 'OF', 'comment:E-1': 'O1', 'comment:E-2': 'O2' })
    put(NEW, { 'factory:reply:c1': 'NF', 'factory:p': 'NP', 'attempt:a:answer': 'NA', work: 'NW' })
    put(FACTORY, { 'comment:E-3': 'F3' })
    const view = Object.fromEntries(ALL.map(origin => [origin, seenLate(boxes[origin]!, late)]))
    const locks = Object.fromEntries(ALL.map(origin => [origin, locksOf()]))
    const open = async (origin: string, app: string) => {
      const others = ALL.filter(at => at !== origin).map(at => ({ at: new URL(at).host, ask: keptPage(view[at]!(), { at, from: origin, tags: tags(at), request: locks[at]!.request }).ask }))
      const here = handover(others, app)
      const { settled } = await here.bring({ account: ME, storage: view[origin]!(), locks: locks[origin]!, pause: ms => new Promise(resolve => setTimeout(resolve, ms < 400 ? ms : 15)) })
      await settled
    }
    const stuck = new Promise((_, reject) => setTimeout(() => reject(new Error(`round ${round}: the two apps wait for each other`)), 5000).unref())
    const typing = oldTabs.map(at => {
      const old = view[at]!()
      let n = 0
      return setInterval(() => old.setItem(KEY, JSON.stringify({ ...json(old, KEY), composerDrafts: { ...json(old, KEY)?.composerDrafts, 'session:s': `typed ${++n}` } })), 5)
    })
    await Promise.race([Promise.all([open(NEW, 'task'), open(FACTORY, 'factory')]), stuck])
    for (const timer of typing) clearInterval(timer)
    await new Promise(resolve => setTimeout(resolve, 15))
    const at = (origin: string) => Object.values(texts(boxes[origin]!)).filter(text => !String(text).startsWith('typed')).sort()
    const [task, factory] = [['F3', 'NW', 'O1', 'O2'], ['NA', 'NF', 'NP', 'OF']]
    if (how === 'late') assert.deepEqual([at(OLD), at(NEW), at(FACTORY)], [[], task, factory], `round ${round}`)
    else assert.deepEqual([task.filter(text => !at(NEW).includes(text)), factory.filter(text => !at(FACTORY).includes(text))], [[], []], `round ${round}`)
  }
})

test('random typing, sending, closing and switching between the states never loses a text', async () => {
  let seed = 7
  const below = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n }
  const keys = ['factory:edit:requirements:REQ-1', 'factory:comment:x', 'factory:new:work:p', 'work', 'session:s-1', 'comment:ENG-1', 'attempt:a:answer']
  for (let round = 0; round < 400; round++) {
    const { type, typeInOldTab, clear, start, textsAt, everywhere } = addresses()
    let mode: Mode = 'on'
    const live = new Set<string>()
    for (let step = 0, n = 0; step < 16; step++) {
      const doing = below(12)
      const apps = Object.keys(APPS[mode])
      const origin = apps[below(apps.length)]!
      if (doing < 6) {
        const mine = keys.filter(key => mode !== 'split' || origin === FACTORY || ownerOf(key) === 'task')
        const key = mine[below(mine.length)]!
        const before = textsAt(origin)[key] ?? ''
        for (const known of live) if (before.includes(known)) live.delete(known)
        if (doing === 5) {
          clear(origin, key)
          continue
        }
        const text = `text ${++n}.`
        live.add(text)
        const put = below(2) ? type : typeInOldTab
        put(origin, key, /:(edit|new):/.test(key) ? JSON.stringify({ mine: { title: text }, base: {} }) : text)
      } else if (doing < 10) await start(origin, mode, below(3) ? Infinity : below(14))
      else mode = (['on', 'split', 'back'] as const)[below(3)]!
      for (const text of live) assert.ok(everywhere().includes(text), `round ${round}, step ${step}: ${text} is at no address`)
    }
  }
})

test('logging out of one app never costs the other app’s text at legan.app, whoever comes next', async () => {
  const other = 'acc-9'
  for (const [mine, left] of [['task', 'factory:comment:x'], ['factory', 'comment:ENG-1']] as const) {
    const { boxes, textsAt, type, there } = addresses()
    const origin = mine === 'task' ? NEW : FACTORY
    type(OLD, 'factory:comment:x', 'For the Factory')
    type(OLD, 'comment:ENG-1', 'For Task')
    if (left === 'comment:ENG-1') boxes[OLD]!.setItem(`legan.drafts.documents.${ME}`, JSON.stringify({ d: { requestId: 'r', baseRev: 1, content: { body: ['For Task'] } } }))
    const leaving = there(origin, 'split')
    await leaving.bring({ account: ME, storage: boxes[origin]! })
    await leaving.forget(ME, boxes[origin]!)
    for (const next of [NEW, FACTORY]) await there(next, 'split').bring({ account: other, storage: boxes[next]! })
    assert.deepEqual(Object.keys(textsAt(OLD)), [left], `${mine} logged out`)
    if (left === 'comment:ENG-1') assert.notEqual(boxes[OLD]!.getItem(`legan.drafts.documents.${ME}`), null)
  }
})

test('text a page reads only when it opens never comes into a running app, where the page would write over it', async () => {
  const { boxes, textsAt, type, there, start } = addresses()
  const once = { 'factory:new:requirement:p': '{"title":"B"}' }
  const live = { 'factory:new:feedback:p': 'Read live', 'factory-chat:p': 'To the agents' }
  for (const [key, text] of Object.entries({ ...once, ...live })) type(NEW, key, text)
  boxes[OLD]!.setItem(KEY, JSON.stringify({ issueDrafts: { eng: { title: 'B', description: '', links: [], subs: [] } } }))
  const update = { 'activity:update:project:p': '{"version":2,"by":null,"author":null,"lines":["Half"],"links":[]}' }
  const comment = { 'activity:comment:project:p': 'Half' }
  for (const [key, text] of Object.entries({ ...update, ...comment })) type(OLD, key, text)
  for (const origin of [FACTORY, NEW]) {
    const { store, stop } = running(boxes, origin)
    const other = there(origin, 'split')
    const bring = () => other.bring({ account: ME, storage: boxes[origin]!, running: () => store })
    await bring()
    assert.equal(other.freed(store.getState()), false)
    await bring()
    stop()
    assert.deepEqual(store.getState().issueDrafts, {})
  }
  assert.deepEqual([textsAt(FACTORY), textsAt(NEW), textsAt(OLD)], [live, { ...once, ...comment }, update])
  await start(FACTORY, 'split')
  await start(NEW, 'split')
  assert.deepEqual([textsAt(FACTORY), textsAt(NEW), issues(boxes[NEW]!)['eng']!.title], [{ ...live, ...once }, { ...comment, ...update }, 'B'])
})

test('logging out deletes at another address only what the question could name', async () => {
  const { boxes, textsAt, type, there } = addresses()
  type(OLD, 'factory:edit:requirements:REQ-1', edit('Named'))
  type(FACTORY, 'factory:edit:requirements:REQ-1', edit('Here'))
  let answers = 0
  const slow = there(FACTORY, 'split', () => { if (++answers > 1) throw new Error('not in time') })
  await slow.bring({ account: ME, storage: boxes[FACTORY]! })
  assert.deepEqual(slow.left(), [])
  answers = -99
  await slow.forget(ME, boxes[FACTORY]!)
  assert.equal(textsAt(OLD)['factory:edit:requirements:REQ-1'], edit('Named'))
  const { store, stop } = running(boxes, FACTORY)
  const other = there(FACTORY, 'split')
  await other.bring({ account: ME, storage: boxes[FACTORY]!, running: () => store })
  assert.equal(other.left().length, 1)
  await other.forget(ME, boxes[FACTORY]!)
  stop()
  assert.deepEqual(textsAt(OLD), {})
})

test('a draft that only another tab stored does not make this one ask again at every change', async () => {
  const { boxes, type, there } = addresses()
  const { store, stop } = running(boxes, FACTORY)
  type(FACTORY, 'factory:edit:requirements:REQ-1', edit('From another tab'))
  type(NEW, 'factory:edit:requirements:REQ-1', edit('Waits at task'))
  const other = there(FACTORY, 'split')
  await other.bring({ account: ME, storage: boxes[FACTORY]!, running: () => store })
  stop()
  assert.equal(other.freed(store.getState()), false)
})

const LATER: Record<string, string> = { [`legan.drafts.sheets.${ME}.7`]: 'Words of a later version', [`legan.drafts.sheets.${OTHER}.7`]: 'Words of someone else' }

test('the frame tells our own page which text cannot be read by its key and a fingerprint, never its words, for the account asked about only', async () => {
  const kept = keptPage(storageOf(LATER), { held: ['legan.drafts.changes.acc-1.open'] })
  const answer = await kept.ask({ type: 'list', account: ME }) as { unread: boolean; unreadable: { place: string; print: string }[] }
  assert.deepEqual([answer.unread, answer.unreadable.map(({ place }) => place)], [true, [JSON.stringify(['unread', `legan.drafts.sheets.${ME}.7`])]])
  assert.match(answer.unreadable[0]!.print, /^[\d.]+$/)
  assert.doesNotMatch(JSON.stringify(kept.said), /Words of|acc-10/)
})

test('a page outside our addresses gets neither the key nor the fingerprint', async () => {
  const kept = keptPage(storageOf(LATER))
  const before = kept.said.length
  await kept.send({ type: 'list', account: ME, id: 'x' }, { origin: 'https://elsewhere.test' })
  await kept.send({ type: 'forget', account: ME, id: 'x' }, { source: {} })
  assert.equal(kept.said.length, before)
})

test('text that cannot be read goes only when the page names it: not for a page from before, not after it changed, not for another account', async () => {
  const [mine, theirs] = Object.keys(LATER) as [string, string]
  const place = JSON.stringify(['unread', mine])
  const box = storageOf(LATER)
  const kept = keptPage(box)
  await kept.ask({ type: 'forget', account: ME, places: [place] })
  assert.notEqual(box.getItem(mine), null, 'never handed over')
  await kept.ask({ type: 'list', account: ME })
  await kept.ask({ type: 'forget', account: ME })
  await kept.ask({ type: 'forget', account: ME, places: [] })
  await kept.ask({ type: 'forget', account: ME, places: [JSON.stringify(['unread', theirs])] })
  assert.deepEqual([box.getItem(mine), box.getItem(theirs)], Object.values(LATER))
  box.setItem(mine, 'Words that came after')
  assert.deepEqual(await kept.ask({ type: 'forget', account: ME, places: [place] }), { gone: [], left: true })
  await kept.ask({ type: 'list', account: ME })
  assert.deepEqual(await kept.ask({ type: 'forget', account: ME, places: [place] }), { gone: [place], left: false })
  assert.deepEqual([box.getItem(mine), box.getItem(theirs)], [null, LATER[theirs]])
})

test('a draft of the version before goes without the text under its own key that cannot be read', async () => {
  const own = `legan.drafts.one.${ME}.composerDrafts.work`
  const text = JSON.stringify({ composerDrafts: { work: 'Later words' }, sheet: 'x' })
  const box = storageOf({ [`legan.drafts.${ME}`]: JSON.stringify({ composerDrafts: { work: 'Words' } }), [own]: text })
  const kept = keptPage(box)
  const { drafts, unreadable } = await kept.ask({ type: 'list', account: ME }) as { drafts: { place: string; value: string }[]; unreadable: { place: string }[] }
  assert.deepEqual([drafts, unreadable.map(({ place }) => place)], [[{ place: JSON.stringify(['drafts', 'composerDrafts', 'work']), value: '"Words"' }], [JSON.stringify(['unread', own])]])
  await kept.ask({ type: 'forget', account: ME, places: [drafts[0]!.place] })
  assert.deepEqual([box.getItem(`legan.drafts.${ME}`), box.getItem(own)], [null, text])
})

test('a change from another address is never written over changes of a later version under the same key', async () => {
  const key = `legan.drafts.changes.${ME}.closed`
  const change = { id: 'a', turn: 0, at: 1, op: 'patch', collection: 'issues', record: 'ENG-1', data: { title: 'New' }, from: {} }
  const later = JSON.stringify({ format: 2, changes: [{ words: 'Later words' }] })
  const here = storageOf({ [key]: later })
  const old = storageOf({ [key]: JSON.stringify({ format: 1, changes: [change] }) })
  await take(here, keptPage(old))
  assert.deepEqual([here.getItem(key), old.getItem(key) !== null], [later, true])
})

const ROUTER = 'https://router.legan.test'
const LEFT_AT = '1800000000000'
const signedIn = (id: string, status = 200) => async () => ({ status, json: async () => ({ account: { id } }) })
const ROUTER_LIVES: Record<string, string> = { 'legan-places': `task=${NEW} router=${ROUTER}`, 'legan-other-address': NEW }

async function cameBack({ mark = LEFT_AT, tags = ROUTER_LIVES, meanwhile = () => {}, answer = signedIn(ME), ...page }: { mark?: string; tags?: Record<string, string>; meanwhile?: (box: Storage, held: string[]) => void; answer?: () => Promise<unknown>; held?: string[]; locks?: boolean; from?: string } = {}) {
  const box = storageOf({ [`legan.left.${ME}`]: mark, 'legan.left.acct_other': LEFT_AT, [`legan.drafts.${ME}`]: '{"composerDrafts":{"work":"Typed"}}' })
  const before = JSON.stringify(Object.entries(box).filter(([key]) => key !== `legan.left.${ME}`))
  const held = page.held ?? []
  const asked: unknown[][] = []
  const fetch = async (url: string, { signal, ...init }: RequestInit) => {
    asked.push([url, init, signal instanceof AbortSignal])
    meanwhile(box, held)
    return answer()
  }
  const kept = keptPage(box, { at: ROUTER, tags, fetch, ...page, held })
  const said = await kept.send({ type: 'came-back', account: ME, id: '1', asker: 'leaving' })
  assert.equal(JSON.stringify(Object.entries(box).filter(([key]) => key !== `legan.left.${ME}`)), before, 'nothing else there changes')
  return { mark: box.getItem(`legan.left.${ME}`), asked, said }
}

test('/kept takes the mark of a logout away only after its own address says that this account is signed in there, and asks that one question without a word about it', async () => {
  const { mark, asked, said } = await cameBack()
  assert.equal(mark, null)
  assert.deepEqual(asked, [['/api/auth/session', { credentials: 'same-origin', cache: 'no-store' }, true]])
  assert.deepEqual(said, [{ type: 'answer', id: '1', answer: {} }], 'the page that asked learns nothing about the session')
})

for (const [name, how] of Object.entries({
  'another account is signed in there': { answer: signedIn('acct_other') },
  'the session has ended there': { answer: signedIn(ME, 401) },
  'the server is down': { answer: signedIn(ME, 503) },
  'the server does not answer': { answer: async () => { throw new TypeError('Failed to fetch') } },
  'the answer names nobody': { answer: async () => ({ status: 200, json: async () => null }) },
  'the answer is no text of ours': { answer: async () => ({ status: 200, json: async () => { throw new SyntaxError('<') } }) },
  'a logout begins while it asks': { meanwhile: (_: Storage, held: string[]) => void held.push(`legan.leaving.${ME}`) },
  'another logout marks it while it asks': { meanwhile: (box: Storage) => box.setItem(`legan.left.${ME}`, '1800000009999') },
} satisfies Record<string, Parameters<typeof cameBack>[0]>)) test(`/kept leaves the mark of a logout alone when ${name}`, async () => {
  const { mark, asked } = await cameBack(how)
  assert.deepEqual([mark !== null, asked.length], [true, 1])
})

for (const [name, how] of Object.entries({
  'a logout is running in a tab': { held: [`legan.leaving.${ME}`] },
  'the browser cannot say whether one is running': { locks: false },
  'no app lives there': { tags: { ...ROUTER_LIVES, 'legan-places': `task=${NEW}` } },
  'the mark says the text is gone already': { mark: 'done' },
  'the mark is the one of an address without apps': { mark: '1' },
  'a page that is not ours asks': { from: 'https://evil.example' },
} satisfies Record<string, Parameters<typeof cameBack>[0]>)) test(`/kept asks nobody and leaves the mark of a logout alone when ${name}`, async () => {
  const { mark, asked } = await cameBack(how)
  assert.deepEqual([mark !== null, asked], [true, []])
})

test('a logout uses only the draft values in the chosen list', async () => {
  const site = storageOf(drafts({ work: 'First', 'comment:1': 'Same' }))
  const { ask } = keptPage(site)
  const first = await ask({ type: 'list', account: ME }) as { look: number }
  site.setItem(KEY, JSON.stringify({ composerDrafts: { work: 'Second', 'comment:1': 'Same', 'comment:2': 'New' } }))
  await ask({ type: 'list', account: ME })
  await ask({ type: 'forget', account: ME, look: first.look })
  assert.deepEqual(texts(site), { work: 'Second', 'comment:2': 'New' })
})

test('an expired list keeps the drafts and workspace', async () => {
  const site = storageOf(drafts({ work: 'First' }))
  const kept = keptPage(site)
  const first = await kept.ask({ type: 'list', account: ME }) as { look: number }
  for (let i = 0; i < 10; i++) await kept.ask({ type: 'list', account: ME })
  assert.deepEqual(await kept.ask({ type: 'forget', account: ME, look: first.look }), { gone: [], left: true })
  assert.deepEqual([texts(site), kept.cleared()], [{ work: 'First' }, 0])
})

test('an earlier page keeps the draft when its two lists disagree', async () => {
  const site = storageOf(drafts({ work: 'First' }))
  const kept = keptPage(site)
  await kept.ask({ type: 'list', account: ME })
  site.setItem(KEY, JSON.stringify({ composerDrafts: { work: 'Second' } }))
  await kept.ask({ type: 'list', account: ME })
  assert.deepEqual(await kept.ask({ type: 'forget', account: ME }), { gone: [], left: true })
  assert.deepEqual(texts(site), { work: 'Second' })
})

test('a logout leaves the workspace with the tab that holds it', async () => {
  const site = storageOf(drafts({ work: 'First' }))
  const kept = keptPage(site, { held: [`legan.drafts.changes.${ME}.open`] })
  const first = await kept.ask({ type: 'list', account: ME }) as { look: number }
  await kept.ask({ type: 'forget', account: ME, look: first.look })
  assert.deepEqual([texts(site), kept.cleared()], [{}, 0])
})

test('an edit kept at logout stays with its account', async () => {
  const site = storageOf(drafts({ work: 'First', 'comment:1': 'Same' }))
  const { ask } = keptPage(site)
  const first = await ask({ type: 'list', account: ME }) as { look: number }
  site.setItem(KEY, JSON.stringify({ composerDrafts: { work: 'Second', 'comment:1': 'Same' } }))
  await ask({ type: 'forget', account: ME, look: first.look })
  await ask({ type: 'list', account: OTHER })
  assert.deepEqual(texts(site), { work: 'Second' })
})

test('taking back a logout mark needs no list that matches', async () => {
  const site = storageOf(drafts({ work: 'First' }))
  const kept = keptPage(site, { tags: { 'legan-places': `task=${OLD}` }, request: () => new Promise(() => {}) })
  const ask = kept.ask as (question: Saved) => Promise<unknown>
  assert.ok(await ask({ type: 'visit', account: ME, tab: '1-2' }))
  await ask({ type: 'all', account: ME })
  site.setItem(KEY, JSON.stringify({ composerDrafts: { work: 'Second' } }))
  await ask({ type: 'all', account: ME })
  assert.deepEqual(await ask({ type: 'mark', account: ME, on: true, places: [] }), { left: true })
  assert.equal(site.getItem(LEFT_MARK + ME), null)
  site.setItem(LEFT_MARK + ME, '1')
  assert.deepEqual(await ask({ type: 'mark', account: ME, on: false, places: [] }), { left: true })
  assert.deepEqual([site.getItem(LEFT_MARK + ME), texts(site)], [null, { work: 'Second' }])
})

const placeOf = (id: string) => JSON.stringify(['drafts', 'composerDrafts', id])
async function listedThen(steps: Saved[], places: string[], asker = 'taking') {
  const site = storageOf()
  const kept = keptPage(site)
  const ask = kept.ask as (question: Saved) => Promise<unknown>
  for (const saved of steps) {
    for (const key of Object.keys(site)) site.removeItem(key)
    for (const [key, value] of Object.entries(saved)) site.setItem(key, JSON.stringify(value))
    await ask({ type: 'list', account: ME, asker })
  }
  return { site, ask, answer: await ask({ type: 'forget', account: ME, asker, places }) }
}
const DOCUMENTS = `legan.drafts.documents.${ME}`
const version = (body: string) => ({ content: { body }, requestId: body, baseRev: 1 })

test('a logout deletes a named draft that only the later list holds, and marks the account', async () => {
  const { site, answer } = await listedThen([drafts({ 'comment:1': 'First' }), drafts({ work: 'Later' })], [placeOf('work')])
  assert.deepEqual([answer, texts(site), site.getItem(LEFT_MARK + ME)], [{ gone: [placeOf('work')], left: false }, {}, '1'])
})

test('a logout deletes a named draft that was away in one list and has the same words', async () => {
  const { answer } = await listedThen([drafts({ work: 'Words' }), drafts({}), drafts({ work: 'Words' })], [placeOf('work')])
  assert.deepEqual(answer, { gone: [placeOf('work')], left: false })
})

for (const [when, words] of Object.entries({ 'differ between the lists': ['First', 'Second'], 'changed and changed back between the lists': ['First', 'Second', 'First'] })) test(`a logout keeps a named draft whose words ${when}`, async () => {
  const { site, answer } = await listedThen(words.map(work => drafts({ work, 'comment:1': 'Same' })), ['work', 'comment:1'].map(placeOf))
  assert.deepEqual([answer, texts(site), site.getItem(LEFT_MARK + ME)], [{ gone: [placeOf('comment:1')], left: true }, { work: words.at(-1) }, null])
})

test('a logout keeps a second version of a document that only the later list holds', async () => {
  const [first, second, other] = [['documents', 'doc_1'], ['documents', 'doc_1', 'tab'], ['documents', 'doc_2']].map(parts => JSON.stringify(parts)) as [string, string, string]
  const { site, answer } = await listedThen([{ [DOCUMENTS]: { doc_1: version('One') } }, { [DOCUMENTS]: { doc_1: version('One'), doc_2: version('Other') }, [`${DOCUMENTS}.tab`]: { doc_1: version('Two') } }], [first, second, other])
  assert.deepEqual([answer, json(site, DOCUMENTS), json(site, `${DOCUMENTS}.tab`), site.getItem(LEFT_MARK + ME)], [{ gone: [first, other], left: true }, null, { doc_1: version('Two') }, null])
})

test('a logout keeps a second change to a record that only the later list holds', async () => {
  const change = (id: string, record: string) => ({ id, turn: 0, at: 1, op: 'patch', collection: 'issues', record, data: { title: id }, from: {} })
  const key = `legan.drafts.changes.${ME}.closed`
  const { site, answer } = await listedThen([{ [key]: { format: 1, changes: [change('a', 'ENG-1')] } }, { [key]: { format: 1, changes: [change('a', 'ENG-1'), change('b', 'ENG-1'), change('c', 'ENG-2')] } }], ['a', 'b', 'c'].map(id => JSON.stringify(['changes', 'closed', id])))
  assert.deepEqual([answer, json(site, key).changes.map(({ id }: { id: string }) => id)], [{ gone: ['a', 'c'].map(id => JSON.stringify(['changes', 'closed', id])), left: true }, ['b']])
})

test('a page that asks for the logout question keeps every draft when its lists differ', async () => {
  const { site, answer } = await listedThen([drafts({ 'comment:1': 'Same' }), drafts({ 'comment:1': 'Same', work: 'Later' })], ['work', 'comment:1'].map(placeOf), 'leaving')
  assert.deepEqual([answer, texts(site)], [{ gone: [], left: true }, { 'comment:1': 'Same', work: 'Later' }])
})

test('text that stays after a logout is still there when another account signs in', async () => {
  const { site, ask } = await listedThen([drafts({ work: 'First' }), drafts({ work: 'Second' })], [placeOf('work')])
  await ask({ type: 'list', account: OTHER, asker: 'taking' })
  assert.deepEqual([texts(site), site.getItem(LEFT_MARK + ME)], [{ work: 'Second' }, null])
})

const PAIR = `${ME}~acct-2`
const JOINED: Saved = {
  [`legan.drafts.one.${PAIR}.composerDrafts.comment:ISS-1`]: { composerDrafts: { 'comment:ISS-1': 'Joined comment' } },
  [`legan.drafts.${PAIR}`]: { composerDrafts: { work: 'Joined message' }, issueDrafts: {} },
  [`legan.drafts.changes.${PAIR}.7-7`]: { format: 1, changes: [{ id: 'm1', words: 'Joined change' }] },
  [`legan.drafts.documents.${PAIR}`]: { d1: { content: { body: ['Joined document'] } } },
}
const NOTHING: Saved = { [`legan.drafts.changes.${PAIR}.8-8`]: { format: 1, changes: [] }, [`legan.drafts.one.${PAIR}.composerDrafts.work`]: { composerDrafts: {}, over: '1.2.3' } }
const PERSONAL: Saved = { [`legan.workspace.last.${ME}`]: 'acct-2', [`legan.choose.last.${ME}`]: 'task', [`legan.unsent.${ME}.1`]: 'Recovered words' }
const STRANGERS: Saved = Object.fromEntries(Object.entries({ ...JOINED, ...PERSONAL }).map(([key, value]) => [key.replace(ME, OTHER), value]))
const stored = (saved: Saved) => Object.keys(saved).sort()

test('an address counts the text of every workspace of the person, without its words, and a logout takes all of it along', async () => {
  const box = storageOf({ ...JOINED, ...NOTHING, ...PERSONAL, ...STRANGERS })
  const kept = keptPage(box, { at: NEW, from: FACTORY, tags: { 'legan-places': PLACES, 'legan-other-address': FACTORY } })
  const answer = await kept.ask({ type: 'list', account: ME }) as { drafts: unknown[]; unread: boolean; unreadable: { place: string }[] }
  assert.deepEqual([answer.drafts, answer.unread, answer.unreadable.map(({ place }) => (JSON.parse(place) as string[])[1]).sort()], [[], true, stored(JOINED)])
  assert.doesNotMatch(JSON.stringify(kept.said), /Joined|Recovered|acc-10/)
  assert.deepEqual(await kept.ask({ type: 'forget', account: ME, places: answer.unreadable.map(({ place }) => place) }), { gone: answer.unreadable.map(({ place }) => place), left: false })
  assert.deepEqual(Object.keys(box).filter(key => !key.startsWith(LEFT_MARK)).sort(), stored(STRANGERS))
})

test('a logout keeps text of a joined workspace that changed after it was counted, and says so', async () => {
  const [name] = Object.keys(JOINED) as [string]
  const box = storageOf({ [name]: JOINED[name] })
  const kept = keptPage(box)
  await kept.ask({ type: 'list', account: ME })
  const later = JSON.stringify({ composerDrafts: { 'comment:ISS-1': 'Typed since' } })
  box.setItem(name, later)
  assert.deepEqual(await kept.ask({ type: 'forget', account: ME, places: [JSON.stringify(['unread', name])] }), { gone: [], left: true })
  assert.equal(box.getItem(name), later)
})

test('the text of every workspace of a person who logged out is swept at the next sign-in of anyone else, unless one of their tabs is open', async () => {
  for (const held of [[], [`legan.drafts.changes.${PAIR}.7-7`]]) {
    const box = storageOf({ ...JOINED, ...PERSONAL, ...STRANGERS, [LEFT_MARK + ME]: '1' })
    await keptPage(box, { held }).ask({ type: 'list', account: 'acc-3' })
    assert.deepEqual(Object.keys(box).filter(key => !key.startsWith(LEFT_MARK)).sort(), stored({ ...(held.length && { ...JOINED, ...PERSONAL }), ...STRANGERS }))
  }
})

for (const [name, list, gone] of [
  ['names this person', { status: 200, data: { person: ME, workspaces: [] } }, true],
  ['names another person', { status: 200, data: { person: 'acct_other', workspaces: [] } }, false],
  ['names nobody', { status: 200, data: { workspaces: [] } }, false],
  ['is not known to an older server', { status: 404, data: null }, false],
] as const) test(`/kept asks for the list when a workspace must be named, and ${gone ? 'takes the mark of a logout away' : 'leaves the mark alone'} when it ${name}`, async () => {
  const box = storageOf({ [LEFT_MARK + ME]: LEFT_AT })
  const asked: string[] = []
  const fetch = async (url: string) => {
    asked.push(url)
    return url.endsWith('/auth/workspaces') ? { status: list.status, json: async () => list.data } : { status: 409, json: async () => ({ error: { code: 'workspace_needed' } }) }
  }
  await keptPage(box, { at: ROUTER, tags: ROUTER_LIVES, fetch }).ask({ type: 'came-back', account: ME } as never)
  assert.deepEqual([box.getItem(LEFT_MARK + ME) === null, asked], [gone, ['/api/auth/session', '/api/auth/workspaces']])
})
