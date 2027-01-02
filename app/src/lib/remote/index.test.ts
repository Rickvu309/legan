import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { Project } from '../../../../shared/index.ts'
import type { StreamSourceClass, SyncResponse } from './client.ts'
import { choosePlace, naming, placesOf, rememberPlace } from './workspaces.ts'
import type { TabLocks } from './tabs.ts'

interface FakeUpload {
  headers: Record<string, string>
  upload: object
  url: string
  status: number
  responseText: string
  onload: () => void
}

globalThis.location ??= { pathname: '/linh-law', search: '', hash: '' } as Location
globalThis.history ??= { state: null, replaceState() {} } as unknown as History
const uploads: FakeUpload[] = []
globalThis.XMLHttpRequest ??= class implements Partial<FakeUpload> {
  headers: Record<string, string>
  upload: object
  declare url: string
  declare status: number
  declare responseText: string
  declare onload: () => void
  constructor() {
    this.headers = {}
    this.upload = {}
    uploads.push(this as FakeUpload)
  }
  open(_method: string, url: string) {
    this.url = url
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  send() {
    this.status = 201
    this.responseText = '{}'
    this.onload()
  }
} as unknown as typeof XMLHttpRequest

const { getState, startStore, update } = await import('../store.ts')
const { LOGIN } = await import('../address.ts')
const LOGOUT = '/logout'
const withoutMark = (path: string) => path.replace(/^\/logout\?by=[\w-]{36}$/, LOGOUT)
const { api, currentWorkspace, flushDocument, onDocumentSave, saveWorkspace, signOut, startRemote } = await import('./index.ts')

const response = (status: number, body: unknown = {}): SyncResponse => ({ status, ok: status >= 200 && status < 300, json: async () => body })

const LINH = { slug: 'linh-law', name: 'Linh Law' }

type Answer = number | Error
type Patch = (body: Record<string, string>) => SyncResponse

interface BackendOptions {
  session?: Answer | Answer[]
  snapshot?: Answer | Answer[]
  signOut?: Answer
  workspace?: { slug: string, name: string } | null
  patch?: Patch
  mutations?: number
  records?: unknown[]
}

interface Call {
  url: string
  method: string
  account: string | null
  mark: string | null
  body?: unknown
}

interface SentMutation {
  mutationId: string
  collection: string
  id: string
  data: unknown
}

interface FakeSource {
  url: string
  closed: boolean
  addEventListener(): void
  close(): void
}

type StartAnswer = Awaited<ReturnType<typeof startRemote>>

const clientOf = (result: StartAnswer) => (result as Extract<StartAnswer, { state: 'signed-in' }>).client


function backend({ session = 200, snapshot = 200, signOut: signOutStatus = 204, workspace = LINH, patch, mutations: mutationsStatus = 200, records = [] }: BackendOptions = {}) {
  const next = (answers: Answer | Answer[]): Answer | undefined => (Array.isArray(answers) ? (answers.length > 1 ? answers.shift() : answers[0]) : answers)
  const calls: Call[] = []
  const sources: FakeSource[] = []
  async function fetch(url: string, init: RequestInit = {}): Promise<SyncResponse> {
    calls.push({ url, method: init.method || 'GET', account: new Headers(init.headers).get('x-legan-account'), mark: new Headers(init.headers).get('x-legan-leaving') })
    if (url.endsWith('/auth/workspaces')) return response(200, { person: 'acct_1', workspaces: [{ ...LINH, id: 'acct_1', role: 'Owner', own: true, oldSlugs: ['old-name'] }] })
    if (url.endsWith('/auth/session')) {
      const answer = next(session)
      if (answer instanceof Error) throw answer
      return response(answer as number, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace, alone: true })
    }
    if (url.endsWith('/auth/workspace')) {
      const sent = calls[calls.length - 1]
      if (sent) sent.body = JSON.parse(String(init.body))
      return (patch as Patch)(JSON.parse(String(init.body)))
    }
    if (url.endsWith('/auth/sign-out')) {
      if (signOutStatus instanceof Error) throw signOutStatus
      return response(signOutStatus)
    }
    if (url.endsWith('/sync/snapshot')) {
      const answer = next(snapshot)
      if (answer instanceof Error) throw answer
      return response(answer as number, { seq: 0, records })
    }
    if (url.endsWith('/sync/mutations')) {
      if (mutationsStatus !== 200) return response(mutationsStatus)
      const { mutations } = JSON.parse(String(init.body)) as { mutations: SentMutation[] }
      return response(200, { results: mutations.map((m, i) => ({ mutationId: m.mutationId, status: 'applied', seq: i + 1, record: { collection: m.collection, id: m.id, data: m.data ?? null, rev: 1, deleted: m.data === undefined } })) })
    }
    throw new Error(`unexpected ${url}`)
  }
  class EventSource implements FakeSource {
    url: string
    closed: boolean
    onerror = null
    constructor(url: string) {
      this.url = url
      this.closed = false
      sources.push(this)
    }
    addEventListener() {}
    close() {
      this.closed = true
    }
  }
  return { fetch, EventSource: EventSource as unknown as StreamSourceClass, calls, sources }
}

function fresh() {
  startStore([])
  return getState()
}

const namesIn = (storage: { length: number; key(i: number): string | null }) => Array.from({ length: storage.length }, (_, i) => storage.key(i)).sort()

async function becomes(look: () => unknown, expected: unknown, { within = 10_000, stays = 200 } = {}) {
  const pause = () => new Promise(resolve => setTimeout(resolve, 5))
  for (const end = Date.now() + within; Date.now() < end && !isDeepStrictEqual(look(), expected);) await pause()
  assert.deepEqual(look(), expected)
  for (const end = Date.now() + stays; Date.now() < end;) {
    await pause()
    assert.deepEqual(look(), expected, 'it was right, and then more happened')
  }
}

test('a signed-out visitor goes to the sign-in page and the store is never filled', async () => {
  const before = fresh()
  const server = backend({ session: 401 })
  const left: string[] = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path) })
  assert.deepEqual(result, { state: 'signed-out' })
  assert.deepEqual(left, ['/login?next=%2Flinh-law'])
  assert.equal(getState(), before)
  assert.deepEqual(server.calls.map(c => c.url), ['/api/auth/session', '/api/sync/snapshot'])
})

test('the snapshot is asked for while the session is still answering, and only once', async () => {
  fresh()
  const server = backend()
  const slow = async (url: string, init: RequestInit) => {
    if (url.endsWith('/auth/session')) await new Promise(resolve => setTimeout(resolve, 5))
    return server.fetch(url, init)
  }
  const pending = startRemote({ fetch: slow, EventSource: server.EventSource, leave: () => {} })
  await Promise.resolve()
  assert.deepEqual(server.calls.map(c => c.url), ['/api/sync/snapshot'])
  const result = await pending
  assert.equal(result.state, 'signed-in')
  assert.equal(server.calls.filter(c => c.url === '/api/sync/snapshot').length, 1)
  clientOf(result).stop()
})

test('a backend that answers 503 or cannot be reached is unavailable, with no redirect', async () => {
  for (const session of [503, 500, new TypeError('Failed to fetch')]) {
    fresh()
    const server = backend({ session })
    const left: string[] = []
    const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path), pause: async () => {} })
    assert.equal(result.state, 'unavailable')
    assert.equal(result.status, session instanceof Error ? 0 : session)
    assert.deepEqual(left, [])
    assert.equal(getState().session.signedIn, false)
  }
})

test('the only person in a workspace is known once the server has answered', async () => {
  fresh()
  const known = backend()
  const pending = startRemote({ fetch: known.fetch, EventSource: known.EventSource, leave: () => {} })
  assert.equal(getState().session.alone, false)
  const result = await pending
  assert.equal(getState().session.alone, true)
  clientOf(result).stop()
  for (const session of [401, 503, new TypeError('Failed to fetch')]) {
    fresh()
    const server = backend({ session })
    await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, pause: async () => {} })
    assert.equal(getState().session.alone, false)
  }
})

test('a server error at start is retried quietly twice before Legan says it is unavailable', async () => {
  for (const [session, snapshot] of [[[503, 502, 200], 200], [200, [500, 500, 200]], [[new TypeError('Failed to fetch'), 200], 200]]) {
    fresh()
    const server = backend({ session, snapshot })
    const waits: number[] = []
    const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, pause: async ms => void waits.push(ms) })
    assert.equal(result.state, 'signed-in', JSON.stringify([String(session), snapshot]))
    assert.ok(waits.length >= 1 && waits.length <= 2)
    clientOf(result).stop()
  }
})

test('a snapshot the server keeps refusing reports its own status, so the page can tell a server problem from no network', async () => {
  fresh()
  const server = backend({ snapshot: 503 })
  const waits: number[] = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, pause: async ms => void waits.push(ms) })
  assert.deepEqual(result, { state: 'unavailable', status: 503 })
  assert.equal(waits.length, 2)
  assert.equal(server.calls.filter(c => c.url.endsWith('/sync/snapshot')).length, 3)
})

test('a signed-in account starts from its own empty workspace, never the demo data', async () => {
  startStore([{ data: { projects: [{ id: 'demo-project', name: 'Demo' }] as ReturnType<typeof getState>['projects'] } }])
  assert.equal(getState().projects.length, 1)
  const server = backend()
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {} })
  assert.equal(result.state, 'signed-in')
  const state = getState()
  assert.equal(state.session.signedIn, true)
  assert.deepEqual(state.projects, [])
  assert.deepEqual(state.issues, [])
  assert.equal(state.people.length, 1)
  assert.equal(state.people[0]!.email, 'linh@example.com')
  clientOf(result).stop()
})

test('Log out in the app ends the server session, then goes to the sign-in page', async () => {
  fresh()
  const server = backend()
  const left: string[] = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path) })
  update(s => ({ session: { ...s.session, signedIn: false } }))
  assert.equal(getState().session.signedIn, true, 'the demo sign-in screen never draws')
  for (let i = 0; i < 200 && !left.length; i++) await new Promise(resolve => setTimeout(resolve, 20))
  const [asked, ...more] = server.calls.filter(c => c.url === '/api/auth/sign-out' && c.method === 'POST')
  assert.match(asked?.mark ?? '', /^[\w-]{36}$/)
  assert.deepEqual([asked?.account, more, left], ['acct_1', [], [`${LOGOUT}?by=${asked?.mark}`]])
  assert.equal(clientOf(result).status, 'stopped')
  assert.ok(server.sources.every(s => s.closed))
})

test('a failed sign-out keeps the person in the app and says so', async () => {
  fresh()
  const server = backend({ signOut: 503 })
  const left: string[] = []
  let told = 0
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path), onSignOutFailed: () => told++ })
  assert.equal(await signOut(), false)
  assert.equal(told, 1)
  assert.deepEqual(left, [])
  assert.equal(getState().session.signedIn, true)
  clientOf(result).stop()
})

function memoryStorage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries))
  return {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => (map.has(k) ? map.get(k) ?? null : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)) },
    removeItem: (k: string) => { map.delete(k) },
  }
}

const TEXT = { 'legan.drafts.acct_1': JSON.stringify({ composerDrafts: { work: 'typed' } }), 'legan.drafts.acct_2': JSON.stringify({ composerDrafts: { work: 'theirs' } }) }

test('a 401 at start keeps unsent text, and deletes that of an account that logged out here', async () => {
  const storage = memoryStorage({ ...TEXT, 'legan.drafts.changes.acct_1.t': '{}', 'legan.drafts.changes.acct_10.t': '{}' })
  const start = () => {
    fresh()
    const server = backend({ session: 401 })
    return startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, storage })
  }
  await start()
  assert.equal(storage.length, 4)
  storage.setItem('legan.left.acct_1', '1')
  await start()
  assert.deepEqual(namesIn(storage), ['legan.drafts.acct_2', 'legan.drafts.changes.acct_10.t', 'legan.left.acct_1'])
})

const { readDrafts } = await import('./drafts.ts')
type DraftStorage = Parameters<typeof readDrafts>[0]
const textKeys = (storage: Parameters<typeof namesIn>[0]) => namesIn(storage).flatMap(name => (name?.startsWith('legan.drafts.') ? [name] : []))
const mineIn = (storage: DraftStorage) => readDrafts(storage, 'acct_1').composerDrafts
const { handover: handoverFrom } = await import('./takeover.ts')
function otherAddress(drafts: { place: string; value: string }[], { silent = false } = {}) {
  const asked: { type: string; places?: string[] | undefined }[] = []
  const ask = (question: { type: string; places?: string[] }) => {
    asked.push(question)
    if (silent) return new Promise((_, reject) => setTimeout(() => reject(new Error('no answer')), 2000))
    return Promise.resolve(question.type === 'list' ? { drafts, blank: false } : { gone: question.places ?? [] })
  }
  return { asked, handover: Promise.resolve(handoverFrom([{ at: 'legan.app', ask }])) }
}
const draftAt = (key: string, text: string) => ({ place: JSON.stringify(['drafts', 'composerDrafts', key]), value: JSON.stringify(text) })

test('text from the other address is in the app before it draws, and signing in clears the logout mark', async t => {
  fresh()
  const server = backend()
  const storage = memoryStorage({ 'legan.left.acct_1': '1' })
  const { handover, asked } = otherAddress([draftAt('comment:ENG-1', 'typed there')])
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, storage, handover })
  t.after(() => clientOf(started).stop())
  assert.deepEqual(getState().composerDrafts, { 'comment:ENG-1': 'typed there' })
  assert.deepEqual(asked.map(({ type }) => type), ['list'])
  await becomes(() => [asked.map(({ type }) => type), storage.getItem('legan.left.acct_1')], [['list', 'confirm'], null], { stays: 500 })
})

test('an address that never answers holds up neither the start nor logging out', async t => {
  fresh()
  const server = backend()
  const storage = memoryStorage({ ...TEXT })
  const left: string[] = []
  const { handover, asked } = otherAddress([], { silent: true })
  const began = Date.now()
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(withoutMark(path)), storage, handover })
  t.after(() => clientOf(started).stop())
  assert.ok(Date.now() - began < 2500)
  const done = signOut()
  await new Promise(resolve => setTimeout(resolve, 1700))
  void signOut('lose')
  assert.equal(await done, true)
  assert.ok(Date.now() - began < 7000)
  assert.deepEqual([left, asked.at(-1)?.type, textKeys(storage)], [[LOGOUT], 'forget', ['legan.drafts.acct_2']])
  assert.notEqual(storage.getItem('legan.drafts.acct_2'), null)
})

test('text still at the other address counts in the question before logging out', async t => {
  fresh()
  const server = backend()
  const { handover, asked } = otherAddress([draftAt('session:s:unsent', '{}')])
  const storage = memoryStorage({ 'legan.drafts.acct_1': JSON.stringify({ composerDrafts: { 'session:s:unsent': '{"requestId":"r","text":"here"}' } }) })
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, storage, handover })
  t.after(() => clientOf(started).stop())
  const done = signOut()
  await becomes(() => getState().leaving?.left.map(({ collection }) => collection).sort(), ['messages', 'other-address'])
  assert.ok(!asked.some(({ type }) => type === 'forget'))
  void signOut('stay')
  assert.equal(await done, false)
})

for (const key of ['factory:edit:requirements:r-1']) test(`a second text for the same place comes over as soon as the first is saved, ${key}`, async t => {
  fresh()
  const server = backend()
  const { handover } = otherAddress([draftAt(key, '{"title":"second"}')])
  const storage = memoryStorage({ 'legan.drafts.acct_1': JSON.stringify({ composerDrafts: { [key]: '{"title":"first"}' } }) })
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, storage, handover })
  t.after(() => clientOf(started).stop())
  assert.deepEqual(getState().composerDrafts, { [key]: '{"title":"first"}' })
  update({ composerDrafts: {} })
  await becomes(() => getState().composerDrafts, { [key]: '{"title":"second"}' }, { stays: 400 })
})

test('drafts typed before a reload come back for the same account, and Log out removes them', async t => {
  fresh()
  const storage = memoryStorage({ 'legan.drafts.acct_1': JSON.stringify({ composerDrafts: { 'comment:ENG-1': 'Ship it' } }) })
  const server = backend()
  const left: string[] = []
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(withoutMark(path)), storage })
  t.after(endPage)
  t.after(() => clientOf(started).stop())
  assert.deepEqual(getState().composerDrafts, { 'comment:ENG-1': 'Ship it' })
  update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch' } }))
  await becomes(() => mineIn(storage), { 'comment:ENG-1': 'Ship it', work: 'Plan the launch' })
  update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch, typed late' } }))
  const done = signOut()
  await becomes(() => [getState().leaving?.state, left], ['asking', []])
  void signOut('lose')
  assert.equal(await done, true)
  const texts = () => textKeys(storage)
  assert.deepEqual(texts(), [])
  await new Promise(resolve => setTimeout(resolve, 350))
  assert.deepEqual(texts(), [])
  assert.deepEqual(left, [LOGOUT])
})

test('text put aside by a version that could not read what was typed over is back in its box, joined, when the page starts', async t => {
  fresh()
  const one = 'legan.drafts.one.acct_1.'
  const storage = memoryStorage({ [`${one}composerDrafts.work`]: JSON.stringify({ composerDrafts: { work: 'Second' } }), [`${one}aside.1.2.3.composerDrafts.work`]: JSON.stringify({ composerDrafts: { work: 'First' } }) })
  const server = backend()
  const alone: TabLocks = { request: async (_name, _options, work) => work(), query: async () => ({ held: [] }) }
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, storage, locks: alone })
  t.after(() => clientOf(started).stop())
  assert.deepEqual([getState().composerDrafts['work'], textKeys(storage)], ['First\n\nSecond', [`${one}composerDrafts.work`]])
})

test('on a full device a draft on a deleted record makes room first, and only then is it said that new text isn’t kept', async t => {
  fresh()
  const storage = memoryStorage(Object.fromEntries(Object.entries({ 'comment:GONE-1': 'x'.repeat(100), work: 'y'.repeat(100) }).map(([key, text]) => [`legan.drafts.one.acct_1.composerDrafts.${key}`, JSON.stringify({ composerDrafts: { [key]: text } })])))
  const set = storage.setItem.bind(storage)
  storage.setItem = (key: string, value: string) => {
    const texts = textKeys(storage).filter(name => name !== key).reduce((sum, name) => sum + storage.getItem(name)!.length, value.length)
    if (texts > 400) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
    return set(key, value)
  }
  const server = backend()
  let told = 0
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, storage, onStorageFull: () => { told++ } })
  t.after(() => clientOf(started).stop())
  const type = async (key: string, text: string, expected: [string[], number]) => {
    update(s => ({ composerDrafts: { ...s.composerDrafts, [key]: text } }))
    await becomes(() => [Object.keys(mineIn(storage)).sort(), told], expected)
  }
  await type('reply:c', 'z'.repeat(100), [['reply:c', 'work'], 0])
  await type('attempt:a:answer', 'z'.repeat(100), [['reply:c', 'work'], 1])
})

function at(path: string) {
  const url = new URL(path, 'https://legan.app')
  const where = { pathname: url.pathname, search: url.search, hash: url.hash }
  const moves: string[] = []
  const replaceAddress = (next: string) => {
    moves.push(next)
    const moved = new URL(next, 'https://legan.app')
    Object.assign(where, { pathname: moved.pathname, search: moved.search, hash: moved.hash })
  }
  return { here: () => where, replaceAddress, moves }
}

test('a signed-out visitor comes back to the same page after sign-in, query included, and what stands after # stays out of the address', async () => {
  for (const [path, next] of [
    ['/linh-law/projects?tab=a#/projects/launch', '/login?next=%2Flinh-law%2Fprojects%3Ftab%3Da'],
    ['/linh-law#token=abc', '/login?next=%2Flinh-law'],
    ['/', '/login'],
  ] as const) {
    fresh()
    const server = backend({ session: 401 })
    const left: string[] = []
    await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: p => left.push(p), ...at(path) })
    assert.deepEqual(left, [next])
  }
})

test('a signed-in account with no workspace yet goes to the sign-in page, which asks for one', async () => {
  const before = fresh()
  const server = backend({ workspace: null })
  const left: string[] = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: p => left.push(p), ...at('/someone/projects') })
  assert.deepEqual(result, { state: 'signed-out' })
  assert.deepEqual(left, ['/login?next=%2Fsomeone%2Fprojects'])
  assert.equal(getState(), before)
})

test('only an own old slug or /app keeps the linked path when moving to the current address', async () => {
  for (const [path, expected] of [
    ['/someone-else/projects/launch?tab=issues#/projects/launch', '/linh-law'],
    ['/old-name#/inbox', '/linh-law#/inbox'],
    ['/app/#/projects', '/linh-law#/projects'],
    ['/app/projects/launch-plan', '/linh-law/projects/launch-plan'],
  ] as const) {
    fresh()
    const server = backend()
    const browser = at(path)
    const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => assert.fail('left the app'), ...browser })
    assert.deepEqual(browser.moves, [expected], path)
    clientOf(result).stop()
  }
  fresh()
  const server = backend()
  const browser = at('/linh-law#/projects')
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, ...browser })
  assert.deepEqual(browser.moves, [], 'the right address is left alone')
  clientOf(result).stop()
})

test('a workspace saved with the old orange loses it, and one with a colour of its own keeps it', async () => {
  for (const [saved, shown] of [['#E0785A', undefined], ['#407087', '#407087']]) {
    const server = backend({ records: [{ collection: 'storeValues', id: 'workspace', data: { value: { id: 'w', name: LINH.name, slug: LINH.slug, initials: 'LL', color: saved, description: 'Kept' } }, rev: 1, deleted: false }] })
    const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, ...at('/linh-law/projects') })
    assert.equal(getState().workspace.color, shown)
    assert.equal(getState().workspace.description, 'Kept')
    clientOf(result).stop()
  }
})

test('the store shows the server workspace name and slug, and a browser write to them is put back', async () => {
  fresh()
  const server = backend()
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, ...at('/linh-law') })
  assert.equal(getState().workspace.name, 'Linh Law')
  assert.equal(getState().workspace.slug, 'linh-law')
  assert.deepEqual(currentWorkspace(), LINH)
  update(s => ({ workspace: { ...s.workspace, slug: 'squatted', name: 'Elsewhere' } }))
  assert.equal(getState().workspace.slug, 'linh-law')
  assert.equal(getState().workspace.name, 'Linh Law')
  update(s => ({ workspace: { ...s.workspace, description: 'Family law' } }))
  assert.equal(getState().workspace.description, 'Family law', 'other workspace fields stay editable')
  clientOf(result).stop()
})

test('saveWorkspace changes the slug on the server, then the store and the address follow', async () => {
  fresh()
  let answer = (body: Record<string, string>) => response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: { slug: body['slug'] ?? 'linh-law', name: body['name'] ?? 'Linh Law' } })
  const server = backend({ patch: body => answer(body) })
  const browser = at('/linh-law/projects#/projects')
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, ...browser })
  assert.deepEqual(await saveWorkspace({ slug: 'linh-family-law', name: 'Linh Family Law' }), { ok: true, workspace: { slug: 'linh-family-law', name: 'Linh Family Law' } })
  assert.equal(getState().workspace.slug, 'linh-family-law')
  assert.equal(getState().workspace.name, 'Linh Family Law')
  assert.equal(getState().workspace.initials, 'LL')
  assert.deepEqual(browser.moves, ['/linh-family-law/projects#/projects'])
  assert.deepEqual(server.calls.find(c => c.url === '/api/auth/workspace')?.body, { slug: 'linh-family-law', name: 'Linh Family Law' })

  answer = () => response(409, { error: { code: 'slug_taken', message: 'legan.app/acme is taken. Try legan.app/acme2.', suggestion: 'acme2' } })
  assert.deepEqual(await saveWorkspace({ slug: 'acme' }), { ok: false, code: 'slug_taken', message: 'legan.app/acme is taken. Try legan.app/acme2.', suggestion: 'acme2' })
  assert.equal(getState().workspace.slug, 'linh-family-law')
  assert.equal(browser.moves.length, 1)
  clientOf(result).stop()
})

test('saveWorkspace keeps the server’s check of a request to itself, so Settings says it in its own words', async () => {
  fresh()
  let answer = response(400, { error: { code: 'invalid_request', message: 'name: Too big: expected string to have <=64 characters' } })
  const server = backend({ patch: () => answer })
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, ...at('/linh-law') })
  assert.deepEqual(await saveWorkspace({ name: 'Linh Law' }), { ok: false, code: 'invalid_request', message: '', suggestion: null })
  answer = response(400, { error: { code: 'invalid_json', message: 'The request body is not valid JSON.' } })
  assert.deepEqual(await saveWorkspace({ name: 'Linh Law' }), { ok: false, code: 'invalid_json', message: '', suggestion: null })
  answer = response(503, { error: { code: 'database_busy', message: 'Legan is taking too long to answer. Try again in a minute.' } })
  assert.deepEqual(await saveWorkspace({ name: 'Linh Law' }), { ok: false, code: 'database_busy', message: 'Legan is taking too long to answer. Try again in a minute.', suggestion: null })
  clientOf(result).stop()
})

test('after start, every request the page makes names the account it was opened for, the stream address included', async () => {
  fresh()
  const server = backend({ patch: body => response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: { ...LINH, ...body } }) })
  const before = clientOf(await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {} }))
  const opened = server.calls.length
  update(s => ({ projects: [...s.projects, { id: 'p-named', name: 'Named' } as Project] }))
  await becomes(() => server.calls.slice(opened).some(c => c.url === '/api/sync/mutations'), true)
  await saveWorkspace({ name: 'Linh Law' })
  const later = server.calls.slice(opened)
  assert.ok(later.some(c => c.url === '/api/auth/workspace'))
  assert.deepEqual(later.filter(c => c.account !== 'acct_1'), [])
  assert.deepEqual(server.sources.map(source => new URL(source.url, 'https://legan.app').searchParams.get('account')), ['acct_1'])

  const shared: { url: unknown, account: string | null }[] = []
  const browserFetch = globalThis.fetch
  globalThis.fetch = async (url: RequestInfo | URL, init: RequestInit = {}) => {
    shared.push({ url, account: new Headers(init.headers).get('x-legan-account') })
    return { status: 200, ok: true, json: async () => ({ computers: [], run: {} }), headers: new Headers() } as unknown as Response
  }
  try {
    await api().machines.list()
    await api().documents.save('d-1', { requestId: 'req-1', content: {} })
    await api().files.upload(new Blob(['x']), { name: 'x.txt' })
  } finally {
    globalThis.fetch = browserFetch
  }
  assert.deepEqual(shared.map(c => [c.url, c.account]), [['/api/machines', 'acct_1'], ['/api/documents/d-1/save', 'acct_1']])
  assert.deepEqual(uploads.map(xhr => [xhr.url, xhr.headers['x-legan-account']]), [['/api/files', 'acct_1']])
  before.stop()
})

test('from the first request on, the page tells the server which agents it knows, with uploads and on the live stream too', async () => {
  fresh()
  const server = backend()
  const heard: [string, string | null][] = []
  const hears = (send: (url: string, init: RequestInit) => Promise<SyncResponse>) => (url: string, init: RequestInit = {}) => {
    heard.push([url, new Headers(init.headers).get('x-legan-agents')])
    return send(url, init)
  }
  const page = clientOf(await startRemote({ fetch: hears(server.fetch), EventSource: server.EventSource, leave: () => {} }))
  update(s => ({ projects: [...s.projects, { id: 'p-agents', name: 'Agents' } as Project] }))
  await becomes(() => heard.some(([url]) => url === '/api/sync/mutations'), true)
  const browserFetch = globalThis.fetch
  globalThis.fetch = hears(async () => response(200, { computers: [] })) as unknown as typeof globalThis.fetch
  const before = uploads.length
  try {
    await api().machines.list()
    await api().files.upload(new Blob(['x']), { name: 'x.txt' })
  } finally {
    globalThis.fetch = browserFetch
    page.stop()
  }
  assert.deepEqual([...new Set(heard.map(([url]) => url))].sort(), ['/api/auth/session', '/api/machines', '/api/sync/mutations', '/api/sync/snapshot'])
  assert.deepEqual([...new Set(heard.map(([, agents]) => agents))], ['claude,codex,grok'])
  assert.deepEqual(uploads.slice(before).map(xhr => xhr.headers['x-legan-agents']), ['claude,codex,grok'])
  assert.match(server.sources[0]!.url, /^\/api\/sync\/stream\?after=0&closed=&agents=claude%2Ccodex%2Cgrok&account=acct_1$/)
})

const COPY = { seq: 7, records: [], numbers: {} }

test('an expired session at startup clears the workspace copy and keeps unsent text', async () => {
  fresh()
  const server = backend({ session: 401 })
  const storage = memoryStorage(TEXT)
  const rows = new Map<string, unknown>([['acct_1', COPY], ['\u0000last', { seq: COPY.seq }]])
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, storage, indexedDB: memoryDatabase(rows) })
  assert.equal(result.state, 'signed-out')
  assert.equal(rows.size, 0)
  assert.deepEqual(mineIn(storage), { work: 'typed' })
})

async function opensWith(kept: object, rows: Stored = new Map<string, unknown>([['\u0000last', { seq: 7, ...kept }], ['acct_1', { ...COPY, ...kept }]]), { fails = 0, seq = 7, closed = [], meanwhile }: { fails?: number; seq?: number; closed?: string[]; meanwhile?: () => void } = {}) {
  fresh()
  const server = backend()
  const listeners: [string, (event: { data: string }) => void][] = []
  const serves = { closed }
  const written = Promise.withResolvers<void>()
  if (!meanwhile) written.resolve()
  class Live extends server.EventSource! {
    override addEventListener(name: string, listener: (event: { data: string }) => void) {
      listeners.push([name, listener])
    }
  }
  const asked: (string | null)[][] = []
  const named: (string | null)[] = []
  const seen: { live: number; projects: string[] }[] = []
  const page = clientOf(await startRemote({
    fetch: async (url: string, init: RequestInit = {}) => {
      if (url.endsWith('/auth/session')) await written.promise
      if (!url.endsWith('/sync/snapshot')) return server.fetch(url, init)
      const headers = new Headers(init.headers)
      const same = headers.get('if-none-match') === `W/"${seq}"` && headers.get('x-legan-copy-agents') === headers.get('x-legan-agents') && (headers.get('x-legan-copy-closed') ?? '') === serves.closed.join()
      named.push(headers.get('x-legan-copy-closed'))
      asked.push([headers.get('if-none-match'), headers.get('x-legan-copy-agents')])
      seen.push({ live: server.sources.length, projects: getState().projects.map(({ id }) => id).filter(id => id === 'p-old-copy') })
      if (asked.length <= fails) throw new Error('offline')
      meanwhile?.()
      written.resolve()
      return same ? response(304) : response(200, { ...COPY, seq, ...(serves.closed.length && { closed: serves.closed }) })
    },
    EventSource: Live, indexedDB: memoryDatabase(rows), leave: () => {},
  }))
  const says = (event: string, data: object = {}) => { for (const [name, listener] of [...listeners]) if (name === event) listener({ data: JSON.stringify(data) }) }
  const changes = (change: object) => says('change', change)
  const streams = () => server.sources.map(({ url }) => new URL(url, 'https://legan.test').searchParams.get('closed'))
  return { asked, named, seen, rows, server, serves, page, changes, says, streams }
}

test('a normal start asks with the number of its copy and the agents it was made with, and loads nothing again', async () => {
  const { asked, server, page } = await opensWith({ agents: 'claude,codex,grok' })
  await becomes(() => server.sources.length, 1)
  page.stop()
  assert.deepEqual(asked, [['W/"7"', 'claude,codex,grok']])
})

test('a copy made with another list of agents, or with none, costs one full load, and the next start is a normal one', async () => {
  for (const kept of [{ agents: 'claude' }, { agents: 'claude,codex' }, { agents: 'claude,codex,grok,quill' }, {}]) {
    const { asked, rows, server, page } = await opensWith(kept)
    await becomes(() => server.sources.length, 1)
    assert.deepEqual(asked, [[null, null]])
    await becomes(() => (rows.get('acct_1') as { agents?: string }).agents, 'claude,codex,grok')
    page.stop()
    const next = await opensWith({}, rows)
    await becomes(() => next.server.sources.length, 1)
    next.page.stop()
    assert.deepEqual(next.asked, [['W/"7"', 'claude,codex,grok']])
  }
})

test('a copy that moved on with live changes is asked for by its new number, and the next start loads nothing again', async () => {
  const { rows, server, page, changes } = await opensWith({ agents: 'claude,codex,grok' })
  await becomes(() => server.sources.length, 1)
  changes({ seq: 8, collection: 'projects', id: 'p-live', op: 'put', data: { id: 'p-live', name: 'Live' }, rev: 1, deleted: false })
  await becomes(() => rows.get('\u0000last'), { seq: 8, agents: 'claude,codex,grok' })
  page.stop()
  const next = await opensWith({}, rows, { seq: 8 })
  await becomes(() => next.server.sources.length, 1)
  next.page.stop()
  assert.deepEqual(next.asked, [['W/"8"', 'claude,codex,grok']])
  assert.ok(getState().projects.some(({ id }) => id === 'p-live'))
})

test('a tab from before the update that writes its copy while a new page starts costs that page one full load', async () => {
  const rows: Stored = new Map<string, unknown>([['\u0000last', { seq: 7, agents: 'claude,codex,grok' }], ['acct_1', { ...COPY, agents: 'claude,codex,grok' }]])
  const { asked, server, page } = await opensWith({}, rows, { meanwhile: () => {
    if (rows.get('acct_1') === COPY) return
    rows.set('\u0000last', { seq: 7 })
    rows.set('acct_1', COPY)
  } })
  await becomes(() => server.sources.length, 1)
  await becomes(() => (rows.get('acct_1') as { agents?: string }).agents, 'claude,codex,grok')
  page.stop()
  assert.deepEqual(asked, [['W/"7"', 'claude,codex,grok'], [null, null]])
})

const closedIn = (rows: Stored) => ['\u0000last', 'acct_1'].map(key => (rows.get(key) as { closed?: string[] } | undefined)?.closed)

test('a copy with no closed agents, or from a page that kept no such list, names none and starts normally', async () => {
  for (const kept of [{ agents: 'claude,codex,grok' }, { agents: 'claude,codex,grok', closed: [] }]) {
    const { asked, named, page, streams } = await opensWith(kept)
    await becomes(streams, [''])
    page.stop()
    assert.deepEqual([asked, named], [[['W/"7"', 'claude,codex,grok']], [null]])
  }
})

test('the closed agents an answer names are kept with the copy, and the next start names them and loads nothing again', async () => {
  const { rows, page, streams, changes } = await opensWith({}, undefined, { closed: ['claude', 'codex'] })
  await becomes(streams, ['claude,codex'])
  await becomes(() => closedIn(rows), [['claude', 'codex'], ['claude', 'codex']])
  changes({ seq: 8, collection: 'projects', id: 'p-live', op: 'put', data: { id: 'p-live', name: 'Live' }, rev: 1, deleted: false })
  await becomes(() => (rows.get('\u0000last') as { seq: number }).seq, 8)
  assert.deepEqual(closedIn(rows), [['claude', 'codex'], ['claude', 'codex']])
  page.stop()
  const next = await opensWith({}, rows, { seq: 8, closed: ['claude', 'codex'] })
  await becomes(next.streams, ['claude,codex'])
  next.page.stop()
  assert.deepEqual([next.asked, next.named], [[['W/"8"', 'claude,codex,grok']], ['claude,codex']])
})

test('an answer with other closed agents replaces the list together with the copy', async () => {
  for (const [before, now] of [[['codex'], []], [[], ['codex']], [['claude'], ['codex']]] as [string[], string[]][]) {
    const { rows, named, page, streams } = await opensWith({ agents: 'claude,codex,grok', closed: before, records: [{ collection: 'projects', id: 'p-old-copy', data: { id: 'p-old-copy', name: 'Old copy' }, rev: 1, deleted: false }] }, undefined, { closed: now })
    await becomes(streams, [now.join()])
    await becomes(() => (rows.get('acct_1') as { records: { id: string }[] }).records.some(({ id }) => id === 'p-old-copy'), false)
    page.stop()
    assert.deepEqual(named, [before.join() || null])
    assert.deepEqual(closedIn(rows).map(list => list ?? []), [now, now])
  }
})

test('when the live stream asks for a new load, the list and the copy are replaced together', async () => {
  const { asked, named, rows, page, serves, says, streams } = await opensWith({ agents: 'claude,codex,grok', closed: ['codex'] }, undefined, { closed: ['codex'] })
  await becomes(streams, ['codex'])
  serves.closed = []
  says('resync')
  await becomes(streams, ['codex', ''])
  await becomes(() => closedIn(rows).map(list => list ?? []), [[], []])
  await becomes(() => [asked, named, streams()], [[['W/"7"', 'claude,codex,grok'], [null, null]], ['codex', null], ['codex', '']], { stays: 1000 })
  page.stop()
})

test('an early answer that nothing changed counts only for a copy with the same closed agents', async () => {
  const rows: Stored = new Map<string, unknown>([['\u0000last', { seq: 7, agents: 'claude,codex,grok' }], ['acct_1', { ...COPY, agents: 'claude,codex,grok', closed: ['codex'] }]])
  const { named, page, streams } = await opensWith({}, rows)
  await becomes(streams, [''])
  await becomes(() => closedIn(rows).map(list => list ?? []), [[], []])
  page.stop()
  assert.deepEqual(named, [null, 'codex'])
})

test('when the first load fails, a copy made with another list of agents is neither shown nor followed live', async () => {
  const project = { collection: 'projects', id: 'p-old-copy', data: { id: 'p-old-copy', name: 'Old copy' }, rev: 1, deleted: false }
  const opens = async (agents: string) => {
    const { asked, seen, server, page } = await opensWith({ agents, records: [project] }, undefined, { fails: 2 })
    await becomes(() => server.sources.length, 1)
    page.stop()
    return { asked, seen }
  }
  const other = await opens('claude,codex')
  assert.deepEqual(other.asked, [[null, null], [null, null], [null, null]])
  assert.deepEqual(other.seen, other.asked.map(() => ({ live: 0, projects: [] })))
  assert.ok((await opens('claude,codex,grok')).seen.some(({ projects }) => projects.length === 1))
})

test('a write the server answers 401 for, as it does when the browser session belongs to another account, leaves for the sign-in page', async () => {
  fresh()
  const server = backend({ mutations: 401 })
  const left: string[] = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path) })
  update(s => ({ projects: [...s.projects, { id: 'p-stale', name: 'Stale' } as Project] }))
  await becomes(() => left, ['/login?next=%2Flinh-law'], { stays: 600 })
  assert.equal(clientOf(result).status, 'stopped')
})

for (const loggedOut of [false, true]) test(`a page that notices that its session ${loggedOut ? 'was logged out leaves for the plain sign-in page, so the next person is not led to it' : 'ended leads back to where it was after signing in'}`, async () => {
  fresh()
  const server = backend({ mutations: 401 })
  const left: string[] = []
  const storage = memoryStorage()
  const fetch: typeof server.fetch = (url, init) => {
    if (loggedOut && String(url).endsWith('/sync/mutations')) storage.setItem('legan.left.acct_1', '1')
    return server.fetch(url, init)
  }
  await startRemote({ fetch, EventSource: server.EventSource, leave: path => left.push(path), storage, here: at('/linh-law/issue/ENG-1?tab=a').here })
  update(s => ({ projects: [...s.projects, { id: 'p-stale', name: 'Stale' } as Project] }))
  await becomes(() => left, [loggedOut ? LOGIN : '/login?next=%2Flinh-law%2Fissue%2FENG-1%3Ftab%3Da'], { stays: 600 })
})

const TYPED = ['typed before the reload']
const BASE = ['as saved']

async function seen(what: string, there: () => boolean) {
  const until = performance.now() + 20_000
  while (!there()) {
    assert.ok(performance.now() < until, `not seen in time: ${what}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

async function endPage() {
  const gone = signOut()
  void signOut('lose')
  await gone
}

async function reloadedWithEdit(t: TestContext, onServer: string[], { status = 200, leave = () => {} }: { status?: number; leave?: (path: string) => void } = {}) {
  fresh()
  const saves: Record<string, unknown>[] = []
  const conflict = onServer !== BASE
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.match(url, /\/documents\/d\/save$/)
    saves.push(JSON.parse(String(init.body)))
    if (status !== 200) return response(status)
    if (conflict) await new Promise(resolve => setTimeout(resolve, 1300))
    return response(200, conflict ? { status: 'conflict', rev: 5, version: { n: 3 } } : { status: 'saved', rev: 6, version: { n: 2 } })
  })
  const page = { readyState: 'complete', visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }
  const had = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true })
  t.after(() => { if (had) Object.defineProperty(globalThis, 'document', had); else Reflect.deleteProperty(globalThis, 'document') })
  const kept = { d: { requestId: 'save-before', baseRev: 4, content: { body: TYPED }, base: [{ body: BASE }], at: '2026-12-22T09:00:00.000Z' } }
  const storage = memoryStorage({ 'legan.drafts.documents.acct_1': JSON.stringify(kept) })
  const server = backend({ records: [{ collection: 'documents', id: 'd', data: { id: 'd', title: 'Lease', body: onServer }, rev: conflict ? 5 : 4, deleted: false }] })
  const events: string[] = []
  t.after(onDocumentSave(event => events.push(String(event.status))))
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, storage, leave })
  t.after(endPage)
  t.after(() => clientOf(started).stop())
  const shown = () => (getState().documents.find(d => d.id === 'd') as unknown as { body: unknown } | undefined)?.body
  return { saves, events, shown, storage }
}

test('Log out and lose them leaves no text on the device and sends none later, also when the page is hidden on its way to the sign-in page', async t => {
  const hides: (() => void)[] = []
  const had = Object.getOwnPropertyDescriptor(globalThis, 'addEventListener')
  Object.defineProperty(globalThis, 'addEventListener', { value: (type: string, fn: () => void) => { if (type === 'pagehide') hides.push(fn) }, configurable: true })
  t.after(() => { if (had) Object.defineProperty(globalThis, 'addEventListener', had); else Reflect.deleteProperty(globalThis, 'addEventListener') })
  let savesAtLeaving = -1
  const { saves, storage } = await reloadedWithEdit(t, BASE, { status: 503, leave: () => { savesAtLeaving = saves.length; for (const hide of hides) hide() } })
  const done = signOut()
  await becomes(() => ({ aSaveWasSent: saves.length > 0, askedAbout: getState().leaving?.left[0]?.id }), { aSaveWasSent: true, askedAbout: 'd' })
  void signOut('lose')
  assert.equal(await done, true)
  await new Promise(resolve => setTimeout(resolve, 1300))
  assert.ok(hides.length > 0 && savesAtLeaving > 0)
  assert.equal(storage.getItem('legan.drafts.documents.acct_1'), null)
  assert.deepEqual(namesIn(storage), ['legan.left.acct_1', 'legan.person'])
  assert.equal(saves.length, savesAtLeaving)
})

test('Log out and lose them before any save was sent leaves no text on the device either, and none is sent later', async t => {
  let savesAtLeaving = -1
  const { saves, storage } = await reloadedWithEdit(t, BASE, { status: 503, leave: () => { savesAtLeaving = saves.length } })
  assert.match(String(storage.getItem('legan.drafts.documents.acct_1')), /typed before the reload/)
  const done = signOut()
  void signOut('lose')
  assert.equal(await done, true)
  assert.equal(savesAtLeaving, 0)
  await becomes(() => [saves.length, namesIn(storage)], [0, ['legan.left.acct_1', 'legan.person']], { stays: 1500 })
})

test('text in a field that is still open is kept when the page closes, not when its tab is hidden, and once', async t => {
  const heard: Record<string, (() => void)[]> = {}
  const listen = (type: string, fn: () => void) => { (heard[type] ??= []).push(fn) }
  class Field { blur() {} dispatchEvent() { return true } }
  const body = new Field()
  const page = { body, activeElement: body, visibilityState: 'visible', readyState: 'complete', addEventListener: listen, removeEventListener() {} }
  for (const [name, value] of Object.entries({ document: page, addEventListener: listen, HTMLElement: Field, FocusEvent: class {} })) {
    const had = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => { if (had) Object.defineProperty(globalThis, name, had); else Reflect.deleteProperty(globalThis, name) })
  }
  fresh()
  const storage = memoryStorage()
  const server = backend({ records: [{ collection: 'issues', id: 'ISS-1', data: { id: 'ISS-1', title: 'T', description: '' }, rev: 1, deleted: false }] })
  const sent: string[] = []
  const started = await startRemote({ fetch: (url: string, init?: RequestInit) => { sent.push(String(init?.body)); return server.fetch(url, init) }, EventSource: server.EventSource, storage, leave: () => {} })
  t.after(endPage)
  t.after(() => clientOf(started).stop())
  await new Promise(resolve => setTimeout(resolve, 100))
  let left = 0
  const field = new Field()
  field.blur = () => {
    left++
    page.activeElement = body
    update(s => ({ issues: s.issues.map(issue => ({ ...issue, description: 'Typed so far' })) }))
  }
  page.activeElement = field
  const kept = () => namesIn(storage).filter(name => String(storage.getItem(String(name))).includes('Typed so far')).length
  page.visibilityState = 'hidden'
  for (const fn of heard['visibilitychange'] ?? []) fn()
  assert.deepEqual([left, page.activeElement === field, kept()], [0, true, 0])
  for (const fn of heard['pagehide'] ?? []) fn()
  assert.deepEqual([left, kept()], [1, 1])
  for (const fn of heard['pagehide'] ?? []) fn()
  const typed = () => new Set(sent.filter(text => text.includes('Typed so far'))).size
  await seen('the text on its way to the server', () => typed() > 0)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual([left, typed()], [1, 1])
})

test('a document flushed right after a reload sends the text typed before it, and the restore that follows does nothing more', async t => {
  const { saves, events, shown } = await reloadedWithEdit(t, BASE)
  assert.deepEqual([shown(), saves.length], [BASE, 0])
  assert.equal((await flushDocument('d', { until: 'stored' }))?.status, 'saved')
  assert.deepEqual(shown(), TYPED)
  assert.deepEqual(saves.map(s => s['body']), [TYPED])
  await new Promise(resolve => setTimeout(resolve, 1200))
  assert.equal(saves.length, 1)
  assert.equal(events.filter(status => status === 'restored').length, 1)
})

test('text typed before a reload comes back by itself a second later, then saves by itself, when nothing asks for it sooner', async t => {
  const { saves, events, shown } = await reloadedWithEdit(t, BASE)
  await new Promise(resolve => setTimeout(resolve, 700))
  assert.deepEqual([shown(), saves.length, events], [BASE, 0, []])
  await becomes(() => [shown(), events], [TYPED, ['restored']], { stays: 300 })
  await becomes(() => saves.map(save => save['body']), [TYPED], { stays: 500 })
})

test('a document flushed right after a reload keeps newer text on the server and puts the typed text aside as a version', async t => {
  const newer = ['written meanwhile on another computer']
  const { saves, shown } = await reloadedWithEdit(t, newer)
  const answer = await flushDocument('d', { until: 'stored' })
  assert.deepEqual([answer?.status, answer?.version?.n], ['conflict', 3])
  await new Promise(resolve => setTimeout(resolve, 1500))
  assert.deepEqual(saves.map(s => s['body']), [TYPED])
  assert.deepEqual(shown(), newer)
})

test('a stop still on its way is answered before Log out ends the session, and one the server refuses for now is asked about', async t => {
  fresh()
  const answers: ((status: number) => void)[] = []
  t.mock.method(globalThis, 'fetch', (url: string) => {
    assert.match(url, /\/runs\/run-1\/stop$/)
    return new Promise(resolve => answers.push(status => resolve(response(status, { run: {} }))))
  })
  const server = backend()
  const ended = () => server.calls.some(c => c.url === '/api/auth/sign-out')
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {} })
  t.after(() => clientOf(result).stop())
  const refused = api().runs.stop('run-1').catch(() => {})
  const first = signOut()
  await becomes(() => [ended(), getState().leaving?.left], [false, [{ collection: 'stops', id: 'run-1', stuck: false }]])
  answers.shift()!(503)
  await refused
  await becomes(() => [ended(), getState().leaving?.state], [false, 'asking'])
  void signOut('stay')
  assert.equal(await first, false)
  const stopping = api().runs.stop('run-1')
  const second = signOut()
  await wait(200)
  assert.equal(ended(), false)
  answers.shift()!(200)
  await stopping
  assert.equal(await second, true)
  assert.equal(ended(), true)
})

test('a stop from before the app started again is not in its question, however late it is answered', async t => {
  fresh()
  let answer = (_status: number) => {}
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { answer = status => resolve(response(status, { run: {} })) }))
  const start = async () => {
    const server = backend()
    const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {} })
    t.after(() => clientOf(started).stop())
  }
  await start()
  const late = api().runs.stop('run-1').catch(() => {})
  await start()
  const done = signOut()
  await new Promise(resolve => setTimeout(resolve, 200))
  const asked = getState().leaving?.left ?? []
  answer(503)
  await late
  if (asked.length) void signOut('lose')
  assert.deepEqual([asked, await done], [[], true])
})

type Stored = Map<string, unknown>

function memoryDatabase(rows: Stored) {
  const answered = <T>(result: T, after?: () => void) => {
    const req: { result: T; onsuccess?: () => void } = { result }
    setTimeout(() => { req.onsuccess?.(); after?.() }, 0)
    return req
  }
  const store = {
    getAllKeys: () => answered([...rows.keys()]),
    get: (key: string) => ({ result: rows.get(key) }),
    delete: (key: string) => ({ result: rows.delete(key) }),
    put: (value: unknown, key: string) => { rows.set(key, value); return { result: key } },
    clear: () => { rows.clear(); return { result: undefined } },
  }
  const db = {
    close() {},
    transaction: () => {
      const tx: { objectStore(): typeof store; oncomplete?: () => void } = { objectStore: () => store }
      setTimeout(() => tx.oncomplete?.(), 0)
      return tx
    },
  }
  return { open: () => answered(db) } as unknown as IDBFactory
}

const DOCS = ['d', 'e'].map(id => ({ collection: 'documents', id, data: { id, title: id, body: ['as saved'] }, rev: 4, deleted: false }))

async function openPage(t: TestContext, answer: (url: string, init: RequestInit) => Promise<SyncResponse>, { entries = {}, over = () => false, cut = () => false, signOut: out }: { entries?: Record<string, string>; over?: () => boolean; cut?: () => boolean; signOut?: () => Promise<SyncResponse> } = {}) {
  fresh()
  t.mock.method(globalThis, 'fetch', answer)
  const server = backend({ records: DOCS })
  const rows: Stored = new Map()
  const storage = memoryStorage(entries)
  const left: string[] = []
  const signOuts: string[] = []
  let told = 0
  let closing = false
  const started = await startRemote({
    fetch: async (url: string, init?: RequestInit) => {
      if (closing) return response(204)
      if (over()) return response(401)
      if (cut() && url.endsWith('/sync/mutations')) throw new TypeError('Failed to fetch')
      if (!url.endsWith('/auth/sign-out')) return server.fetch(url, init)
      signOuts.push(url)
      return out ? out() : server.fetch(url, init)
    },
    EventSource: server.EventSource,
    storage,
    indexedDB: memoryDatabase(rows),
    leave: path => left.push(withoutMark(path)),
    onSignOutFailed: () => { told++ },
  })
  t.after(async () => {
    if (clientOf(started).status === 'stopped') return
    closing = true
    const closed = signOut()
    void signOut('lose')
    await closed
    clientOf(started).stop()
  })
  const write = (id: string, text: string) => update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, body: [text] } as unknown as typeof d : d)) }))
  const names = () => getState().leaving?.left.map(x => `${x.collection}/${x.id}${x.stuck ? ' stuck' : ''}`)
  return { write, names, rows, storage, left, signOuts, started, told: () => told }
}

const soon = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms))

test('stopping a workspace ends a pending document save without another request', async t => {
  let attempts = 0
  const page = await openPage(t, async () => {
    attempts++
    return response(503)
  })
  page.write('d', 'typed')
  const finished = flushDocument('d').then(() => false, () => true)
  await becomes(() => attempts, 1, { stays: 0 })
  clientOf(page.started).stop()
  assert.equal(await Promise.race([finished, soon(500)]), true)
  assert.equal(attempts, 1)
})

test('when only document saves cannot get through, losing the text still logs out', async t => {
  const page = await openPage(t, async () => { throw new TypeError('Failed to fetch') })
  page.write('d', 'typed')
  const done = signOut()
  await becomes(() => [getState().leaving?.state, getState().leaving?.reachable, page.names()], ['saving', false, ['documents/d']])
  void signOut('lose')
  assert.equal(await done, true)
  assert.deepEqual([page.left, namesIn(page.storage)], [[LOGOUT], ['legan.left.acct_1', 'legan.person']])
})

test('when the sign-out itself cannot reach the server, the person stays with everything, and saving goes on', async t => {
  let through = false
  const page = await openPage(t, async () => {
    if (!through) throw new TypeError('Failed to fetch')
    return response(200, { status: 'saved', rev: 5, version: { n: 2 } })
  }, { signOut: async () => { if (!through) throw new TypeError('Failed to fetch'); return response(204) } })
  page.write('d', 'typed')
  const done = signOut()
  await soon(300)
  void signOut('lose')
  await becomes(() => [getState().leaving?.state, page.left, page.told()], ['offline', [], 0])
  void signOut('stay')
  assert.equal(await done, false)
  assert.deepEqual((getState().documents.find(d => d.id === 'd') as unknown as { body: unknown }).body, ['typed'])
  through = true
  assert.equal((await flushDocument('d', { until: 'stored' }))?.status, 'saved')
})

test('without a connection the logout says whether everything that waits is kept on the device', async t => {
  let through = true
  const down = async () => { if (!through) throw new TypeError('Failed to fetch'); return response(204) }
  const page = await openPage(t, async () => response(200, { status: 'saved', rev: 5, version: { n: 2 } }), { cut: () => !through, signOut: down })
  const said = (text: string) => update(s => ({ activity: { ...s.activity, 'ENG-1': [{ id: 'c1', kind: 'comment', who: 'me', text, time: '' }] } }))
  const press = async () => {
    const done = signOut()
    await soon(300)
    void signOut('lose')
    await becomes(() => getState().leaving?.state, 'offline')
    const ends = getState().leaving?.endsWithPage ?? false
    void signOut('stay')
    assert.equal(await done, false)
    return ends
  }
  await becomes(() => clientOf(page.started).pendingCount(), 0)
  through = false
  said('written')
  assert.equal(await press(), false)
  said('edited')
  assert.equal(await press(), false)
  update(s => ({ documents: s.documents.filter(({ id }) => id !== 'e') }))
  assert.equal(await press(), true)
  assert.deepEqual(page.left, [])
  through = true
})

test('a save refused as signed out while Log out is still being answered wipes no less', async t => {
  const saves: ((answer: SyncResponse) => void)[] = []
  const answers: ((answer: SyncResponse) => void)[] = []
  const page = await openPage(t, () => new Promise(resolve => saves.push(resolve)), { signOut: () => new Promise(resolve => answers.push(resolve)) })
  await soon(700)
  page.rows.set('acct_1', { seq: 1, records: DOCS })
  page.write('d', 'typed')
  const done = signOut()
  await soon(300)
  assert.equal(saves.length, 1)
  void signOut('lose')
  await soon()
  assert.equal(page.signOuts.length, 1)
  page.write('e', 'typed late')
  saves[0]!(response(401))
  await soon(300)
  answers[0]?.(response(204))
  assert.equal(await done, true)
  await soon(700)
  assert.deepEqual([page.left, namesIn(page.storage), page.rows.size, saves.length], [[LOGOUT], ['legan.left.acct_1', 'legan.person'], 0, 1])
})

test('a document edited while Log out is waiting joins the list and is saved', async t => {
  const saves: string[] = []
  let through = false
  const page = await openPage(t, async (url, init) => {
    if (!through) return response(503)
    saves.push(`${url.split('/').at(-2)} ${String(JSON.parse(String(init.body)).body)}`)
    return response(200, { status: 'saved', rev: 5, version: { n: 2 } })
  })
  page.write('d', 'typed')
  const done = signOut()
  await soon(300)
  assert.doesNotThrow(() => page.write('e', 'typed while it waits'))
  await becomes(() => page.names()?.sort(), ['documents/d', 'documents/e'])
  through = true
  for (let i = 0; i < 200 && saves.length < 2; i++) await soon(20)
  void signOut('stay')
  assert.equal(await done, false)
  assert.deepEqual(saves.sort(), ['d typed', 'e typed while it waits'])
})

test('text on a deck slide counts until the server has it, and one it could not take is asked about', async t => {
  const answers: ((answer: SyncResponse) => void)[] = []
  const page = await openPage(t, () => new Promise(resolve => answers.push(resolve)))
  const edit = { kind: 'text', node: 'n', was: 'a', text: 'b' } as const
  const saving = api().documents.editSlide('d', edit, { requestId: 'slide-1' }).catch(() => {})
  const done = signOut()
  await becomes(() => [page.signOuts.length, page.names()], [0, ['documents/d']])
  answers[0]!(response(503))
  await saving
  await becomes(() => [page.signOuts.length, getState().leaving?.state, page.names()], [0, 'asking', ['documents/d stuck']])
  void signOut('stay')
  assert.equal(await done, false)
})

test('text and messages that another tab left on the device are asked about, and what the server already has is not', async t => {
  const page = await openPage(t, async () => response(503))
  assert.deepEqual(namesIn(page.storage), ['legan.person'])
  void flushDocument('d')
  const entry = (text: string) => ({ requestId: `save-${text}`, baseRev: 4, content: { body: [text] }, base: [{ body: ['as saved'] }], at: 1 })
  await soon(300)
  page.storage.setItem('legan.drafts.documents.acct_1', JSON.stringify({ d: entry('from the other tab'), e: entry('as saved') }))
  page.storage.setItem('legan.drafts.acct_1', JSON.stringify({ composerDrafts: { work: 'typed in the other tab' } }))
  const done = signOut()
  await becomes(() => [page.signOuts.length, getState().leaving?.state, page.names()?.sort()], [0, 'asking', ['documents/d stuck', 'unsent/work stuck']])
  void signOut('stay')
  assert.equal(await done, false)
})

test('Log out sends typed text at the press, before anything it waits for', async t => {
  const saves: string[] = []
  const page = await openPage(t, async (_url, init) => {
    saves.push(String(JSON.parse(String(init.body)).body))
    return response(200, { status: 'saved', rev: 5, version: { n: 2 } })
  })
  void signOut('stay')
  await soon()
  page.write('d', 'typed')
  const done = signOut()
  for (let i = 0; i < 20; i++) await Promise.resolve()
  assert.deepEqual(saves, ['typed'])
  void signOut('stay')
  assert.equal(await done, false)
})

test('when the answer to the sign-out is lost, hearing later that the session is over still wipes, until the person says OK', async t => {
  for (const ok of [false, true]) await t.test(ok ? 'after OK' : 'with the dialog open', async pageTest => {
    let over = false
    const save = Promise.withResolvers<SyncResponse>()
    const page = await openPage(pageTest, () => save.promise, { over: () => over, signOut: async () => { throw new TypeError('Failed to fetch') } })
    page.write('d', 'typed')
    const done = signOut()
    await soon(300)
    void signOut('lose')
    await becomes(() => getState().leaving?.state, 'offline')
    page.storage.setItem('legan.drafts.acct_1', '{"composerDrafts":{"work":"typed"}}')
    if (ok) void signOut('stay')
    await soon(10)
    over = true
    update(s => ({ documents: s.documents.map(d => (d.id === 'e' ? { ...d, title: 'renamed' } : d)) }))
    await soon()
    assert.deepEqual([page.left, page.storage.getItem('legan.drafts.acct_1') !== null], [[ok ? LOGIN : LOGOUT], ok])
    if (ok) assert.equal(await done, false)
    save.resolve(response(401))
    await soon()
  })
})

test('text this tab is still saving is not taken for another tab’s', async t => {
  const page = await openPage(t, async () => response(503))
  void flushDocument('d')
  page.write('d', 'typed')
  await soon()
  page.storage.setItem('legan.drafts.documents.acct_1', JSON.stringify({ d: { requestId: 'mine', baseRev: 4, content: { body: ['typed'] }, base: null, at: 1 } }))
  const done = signOut()
  await becomes(() => [getState().leaving?.state, page.names()], ['saving', ['documents/d']], { stays: 300 })
  void signOut('stay')
  await done
})

test('text from before a reload that is still not saved is asked about, also when a press in the text brought it back', async t => {
  for (const pressed of [true, false]) await t.test(pressed ? 'after a press' : 'on opening', async pageTest => {
    const entry = { requestId: 'save-before', baseRev: 4, content: { body: ['typed before the reload'] }, base: [{ body: ['as saved'] }], at: 1 }
    const page = await openPage(pageTest, async () => response(503), { entries: { 'legan.drafts.documents.acct_1': JSON.stringify({ d: entry }) } })
    if (pressed) void flushDocument('d').catch(() => {})
    const done = signOut()
    await becomes(() => [page.signOuts.length, page.names()], [0, ['documents/d']], { stays: 300 })
    void signOut('stay')
    assert.equal(await done, false)
  })
})

test('the page signs out with its opening sign-in and leaves with its login ended', async () => {
  fresh()
  const server = backend()
  const left: string[] = []
  const names: (string | null)[] = []
  const result = await startRemote({ EventSource: server.EventSource, leave: path => left.push(path), fetch: async (url, init) => {
    if (url.endsWith('/auth/session') && new Headers(init.headers).get('x-legan-page-session') === 'open') return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: LINH, signIn: 'opening' })
    if (url.endsWith('/auth/sign-out')) names.push(new Headers(init?.headers).get('x-legan-page-session'))
    return server.fetch(url, init)
  } })
  try {
    assert.equal(await signOut(), true)
    assert.deepEqual(names, ['opening'])
    assert.deepEqual(left, ['/logout?ended'])
  } finally {
    clientOf(result).stop()
  }
})

test('the page keeps the draft and offers to reload when a new sign-in is active', async () => {
  fresh()
  const server = backend()
  let refused = false
  const storage = memoryStorage()
  const told: unknown[] = []
  const rows: Stored = new Map()
  const pending = Promise.withResolvers<SyncResponse>()
  const result = await startRemote({
    storage, indexedDB: memoryDatabase(rows), leave: () => {}, EventSource: server.EventSource, onSignOutFailed: status => told.push(status),
    fetch: async (url, init) => {
      if (url.endsWith('/auth/session')) return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: LINH, signIn: 'opening' })
      if (url.endsWith('/auth/sign-out') && !refused) {
        refused = true
        return pending.promise
      }
      return server.fetch(url, init)
    },
  })
  try {
    rows.set('acct_1', { seq: 1 })
    update({ composerDrafts: { work: 'Plan the launch' } })
    const done = signOut()
    await becomes(() => getState().leaving?.state, 'asking')
    void signOut('lose')
    await becomes(() => refused, true)
    const held = [storage.getItem('legan.left.acct_1'), rows.has('acct_1')]
    pending.resolve(response(412))
    assert.equal(await done, false)
    assert.deepEqual(held, [null, true])
    assert.deepEqual(told, [412])
    await becomes(() => mineIn(storage), { work: 'Plan the launch' })
    assert.notEqual(clientOf(result).status, 'stopped')
  } finally {
    await endPage()
    clientOf(result).stop()
  }
})

test('logging out asks again for edited drafts and keeps edits made after confirmation', async () => {
  fresh()
  const server = backend()
  const storage = memoryStorage()
  const pending = Promise.withResolvers<SyncResponse>()
  let sent = false
  const result = await startRemote({ storage, leave: () => {}, EventSource: server.EventSource, fetch: async (url, init) => {
    if (url.endsWith('/auth/session')) return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: LINH, signIn: 'opening' })
    if (url.endsWith('/auth/sign-out')) {
      sent = true
      return pending.promise
    }
    return server.fetch(url, init)
  } })
  try {
    update({ composerDrafts: { work: 'Plan the launch', 'comment:1': 'Same' } })
    const done = signOut()
    await becomes(() => getState().leaving?.state, 'asking')
    update({ composerDrafts: { ...getState().composerDrafts, work: 'New plan' } })
    void signOut('lose')
    await becomes(() => sent || getState().leaving?.state === 'asking', true)
    assert.equal(sent, false)
    assert.equal(getState().leaving?.changed, true)
    void signOut('lose')
    await becomes(() => sent, true)
    const key = 'legan.drafts.one.acct_1.composerDrafts.work'
    const old = storage.getItem(key)!
    assert.match(old, /New plan/)
    storage.setItem(key, old.replace('New plan', 'Later plan'))
    pending.resolve(response(204))
    assert.equal(await done, true)
    assert.deepEqual(mineIn(storage), { work: 'Later plan' })
  } finally {
    pending.resolve(response(204))
    await endPage()
    clientOf(result).stop()
  }
})

test('a logout with nothing unsaved closes its dialog once the login is known to be alive', async () => {
  fresh()
  const server = backend()
  let reached = false
  const result = await startRemote({ storage: memoryStorage(), leave: () => {}, EventSource: server.EventSource, fetch: async (url, init) => {
    if (url.endsWith('/auth/session')) return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: LINH, signIn: 'opening' })
    if (url.endsWith('/auth/workspace')) return response(200, { workspace: LINH })
    if (url.endsWith('/auth/sign-out') && !reached) throw new Error('Offline')
    return server.fetch(url, init)
  } })
  try {
    const done = signOut()
    await becomes(() => getState().leaving?.state, 'offline')
    await saveWorkspace({ name: 'Linh Law' })
    await becomes(() => getState().leaving, null, { within: 2000 })
    assert.equal(await done, false)
    assert.notEqual(clientOf(result).status, 'stopped')
  } finally {
    reached = true
    void signOut('stay')
    await endPage()
    clientOf(result).stop()
  }
})

for (const status of [204, 401]) for (const [what, full] of [['kept text', true], ['no text', false]] as const) test(`the login page of legan.app ${full ? 'says that something may be left' : 'gives no notice'} after a logout at Office with ${what} (${status})`, async () => {
  fresh()
  const { default: worker } = (await import(new URL('../../../../site/worker/index.js', import.meta.url).href)) as { default: { fetch(request: Request, env: object): Promise<Response> } }
  const { createAuthApi } = await import('./auth.ts')
  const office = 'https://office.legan.app'
  const stores = new Map<string, ReturnType<typeof memoryStorage>>()
  const before = (['sessionStorage', 'location'] as const).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  const visit = (address: string) => {
    const place = new URL(address)
    if (!stores.has(place.origin)) stores.set(place.origin, memoryStorage())
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: stores.get(place.origin) })
    Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: place })
  }
  const server = backend()
  const storage = memoryStorage()
  const write = storage.setItem
  if (full) storage.setItem = (key, value) => {
    if (key.startsWith('legan.exit.')) throw new Error('Full')
    write(key, value)
  }
  const left: string[] = []
  visit(office + '/linh-law')
  try {
    const result = await startRemote({ storage, leave: path => left.push(path), EventSource: server.EventSource, fetch: async (url, init) => {
      if (url.endsWith('/auth/session')) return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: LINH, signIn: 'opening' })
      if (url.endsWith('/auth/sign-out')) return response(status)
      return server.fetch(url, init)
    } })
    try {
      if (full) update({ composerDrafts: { work: 'Launch plan' } })
      const done = signOut()
      if (full) {
        await becomes(() => getState().leaving?.state, 'asking')
        void signOut('lose')
      }
      assert.equal(await done, true)
      await becomes(() => left.length, 1)
      let end = new URL(left[0]!, office)
      while (end.origin === office && end.pathname === '/logout') {
        const answer = await worker.fetch(new Request(end, { headers: { referer: office + '/' }, redirect: 'manual' }), { TASK_MOVE: 'split', SITE_ORIGIN: 'https://legan.app' })
        end = new URL(answer.headers.get('location') ?? '', end)
      }
      if (status === 204 || full) assert.deepEqual([end.origin, end.pathname], ['https://legan.app', '/login'])
      visit(end.href)
      assert.equal(createAuthApi().wasBehind(), full)
      assert.deepEqual([...stores.values()].map(store => store.length), [...stores.values()].map(() => 0))
    } finally {
      clientOf(result).stop()
    }
  } finally {
    for (const [name, was] of before) if (was) Object.defineProperty(globalThis, name, was); else Reflect.deleteProperty(globalThis, name)
  }
})

for (const outcome of ['ended', 'returned', 'expired', 'full', 'another login', 'a login still in use', 'a login confirmed with the dialog open']) test(`the logout decision follows its login and its list when the answer is ${outcome}`, async () => {
  fresh()
  const server = backend()
  const storage = memoryStorage()
  let closing = false
  let signedOut = false
  const left: string[] = []
  const write = storage.setItem
  if (outcome === 'full') storage.setItem = (key, value) => {
    if (key.startsWith('legan.exit.')) throw new Error('Full')
    write(key, value)
  }
  const result = await startRemote({ storage, leave: path => left.push(path), EventSource: server.EventSource, fetch: async (url, init) => {
    if (url.endsWith('/auth/session')) return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: LINH, signIn: 'opening' })
    if (url.endsWith('/auth/workspace')) return response(signedOut ? 401 : 200, { workspace: LINH })
    if (url.endsWith('/auth/sign-out')) {
      if (closing || outcome === 'full') return response(204)
      throw new Error('Offline')
    }
    return server.fetch(url, init)
  } })
  try {
    update({ composerDrafts: { work: 'Launch plan', 'comment:1': 'Notes' } })
    const done = signOut()
    await becomes(() => getState().leaving?.state, 'asking')
    void signOut('lose')
    if (outcome === 'full') {
      assert.equal(await done, true)
      assert.equal(mineIn(storage)?.['work'], 'Launch plan')
      return
    }
    await becomes(() => getState().leaving?.state, 'offline')
    const key = Array.from({ length: storage.length }, (_, i) => storage.key(i)).find(k => k?.startsWith('legan.exit.'))
    assert.ok(key)
    const value = storage.getItem(key)!
    assert.match(value, /opening/)
    if (outcome === 'a login confirmed with the dialog open') {
      await saveWorkspace({ name: 'Linh Law' })
      assert.equal(storage.getItem(key), null)
      await becomes(() => [getState().leaving?.state, getState().leaving?.left.length], ['asking', 2])
      signedOut = true
      await saveWorkspace({ name: 'Linh Law' })
      await becomes(() => [left, mineIn(storage)], [['/logout?ended&left'], { work: 'Launch plan', 'comment:1': 'Notes' }], { within: 2000 })
      return
    }
    if (outcome === 'a login still in use') {
      await signOut('stay')
      await saveWorkspace({ name: 'Linh Law' })
      assert.equal(storage.getItem(key), null)
    }
    assert.doesNotMatch(value, /Launch plan|Notes/)
    const work = 'legan.drafts.one.acct_1.composerDrafts.work'
    storage.setItem(work, storage.getItem(work)!.replace('Launch plan', 'New plan'))
    if (outcome === 'expired') storage.setItem(key, JSON.stringify({ ...JSON.parse(value), at: Date.now() - 7 * 86400000 }))
    const { recover } = await import('./leaveHere.ts')
    await recover(storage, undefined)
    assert.equal(storage.getItem(key) === null, outcome === 'expired' || outcome === 'a login still in use')
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
    try {
      const { createAuthApi } = await import('./auth.ts')
      await createAuthApi({ fetch: async () => new Response(JSON.stringify({ account: { id: outcome === 'another login' ? 'acct_2' : 'acct_1' } }), { status: outcome === 'returned' || outcome === 'another login' ? 200 : 401 }) }).session()
    } finally {
      if (before) Object.defineProperty(globalThis, 'localStorage', before)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
    assert.equal(storage.getItem(key), null)
    assert.deepEqual(mineIn(storage), outcome === 'ended' || outcome === 'another login' ? { work: 'New plan' } : { work: 'New plan', 'comment:1': 'Notes' })
  } finally {
    closing = true
    if (outcome === 'a login still in use') {
      const ending = signOut()
      await becomes(() => getState().leaving?.state, 'asking')
      void signOut('lose')
      await ending
    } else if (!signedOut) await endPage()
    clientOf(result).stop()
  }
})

async function sharingPage(t: TestContext, alone?: boolean, rows: Stored = new Map()) {
  fresh()
  const server = backend()
  let joined = rows.size > 0
  let resync = () => {}
  let written = false
  const result = await startRemote({
    indexedDB: memoryDatabase(rows),
    EventSource: class extends server.EventSource {
      override addEventListener(type: string, listener: (event: { data: string }) => void) {
        if (type === 'resync') resync = () => listener({ data: '{}' })
      }
    },
    fetch: async (url, init) => {
      if (url.endsWith('/auth/session')) return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: LINH, alone })
      if (url.endsWith('/sync/snapshot')) return response(200, { seq: joined ? 'opaque' : 1, records: [], ...(joined && { isShared: true }) })
      if (String(init.body).includes('isShared')) written = true
      return server.fetch(url, init)
    },
  })
  t.after(async () => { await endPage(); clientOf(result).stop() })
  return {
    change: (shared: boolean) => { joined = shared; resync() },
    streams: () => server.sources.length,
    written: () => written,
  }
}

test('a join switches an open page to shared and later snapshots cannot undo it', async t => {
  const page = await sharingPage(t, true)
  assert.equal(getState().workspace.isShared, false)
  page.change(true)
  await becomes(page.streams, 2)
  assert.equal(getState().workspace.isShared, true)
  assert.equal(getState().session.alone, false)
  page.change(false)
  await becomes(page.streams, 3)
  assert.equal(getState().workspace.isShared, true)
  assert.equal(page.written(), false)
})

test('without either sharing field a page assumes shared and keeps that in the device copy only', async t => {
  const rows: Stored = new Map()
  const page = await sharingPage(t, undefined, rows)
  assert.equal(getState().workspace.isShared, true)
  await becomes(() => rows.get('acct_1') && Reflect.get(Object(rows.get('acct_1')), 'isShared'), true)
  assert.equal(page.written(), false)
})

test('the first snapshot after joining replaces a solo copy and clears it from the device', async t => {
  const rows: Stored = new Map([['acct_1', { seq: 1, records: [], numbers: {} }]])
  const page = await sharingPage(t, true, rows)
  await becomes(page.streams, 1)
  assert.equal(getState().workspace.isShared, true)
  assert.equal(rows.has('acct_1'), false)
})

test('a signed-out page cannot restore its workspace name after the page ends', async () => {
  fresh()
  const server = backend()
  const result = await startRemote({ EventSource: server.EventSource, fetch: server.fetch, leave: () => {} })
  await endPage()
  assert.equal(clientOf(result).status, 'stopped')
  update(s => ({ workspace: { ...s.workspace, name: 'New page', slug: 'new-page' } }))
  assert.equal(getState().workspace.name, 'New page')
})

test('a joined workspace names both streams, mutations, uploads, downloads and version pictures', async t => {
  fresh()
  const server = backend()
  const held: string[] = []
  const id = 'acct_other'
  const account = { id: 'acct_1', email: 'linh@example.com' }
  const seen: [string, string | null][] = []
  const name = (init: RequestInit) => new Headers(init.headers).get('x-legan-workspace')
  const started = await startRemote({
    EventSource: server.EventSource,
    here: () => ({ pathname: '/linh-law', search: '', hash: '' }),
    leave: assert.fail,
    locks: {
      query: async () => ({ held: [] }),
      request: async (lock, _, work) => { held.push(lock); return work() },
    },
    fetch: async (url, init) => {
      const workspace = name(init)
      if (url.endsWith('/auth/sign-out')) return response(204)
      if (url.endsWith('/auth/workspaces')) {
        assert.equal(workspace, null)
        return response(200, { person: account.id, workspaces: [{ id, ...LINH, role: 'Member' }] })
      }
      if (!workspace) return response(409, { error: { code: 'workspace_needed' } })
      seen.push([url, workspace])
      if (url.endsWith('/auth/session')) return response(200, { account, workspace: LINH, alone: false })
      return server.fetch(url, init)
    },
  })
  assert.equal(started.state, 'signed-in')
  t.after(async () => { await endPage(); clientOf(started).stop() })
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    seen.push([url, name(init)])
    return Response.json({ computers: [], sessions: [] })
  })
  update(s => ({ projects: [...s.projects, { id: 'p-other', name: 'Other' } as Project] }))
  await becomes(() => seen.some(([url]) => url.endsWith('/sync/mutations')), true)
  await api().machines.list()
  await api().files.upload(new Blob(['x']), { name: 'x.txt' })
  const place = held.find(lock => lock.startsWith('legan.place.acct_1~acct_other.'))
  assert.ok(place)
  assert.ok(held.includes('legan.drafts.changes.acct_1.' + place.split('.').at(-1)))
  assert.equal(uploads.at(-1)?.headers['x-legan-workspace'], id)
  for (const path of ['/auth/session', '/sync/snapshot', '/sync/mutations', '/machines']) assert.ok(seen.some(([url, claimed]) => url === '/api' + path && claimed === id))
  const close = api().stream('/runs/events?after=1', {})
  t.after(close)
  const links = [...server.sources.map(source => source.url), api().files.downloadUrl('photo'), api().files.downloadUrl('a/b', { documentId: 'doc', version: 2 }), api().documents.exportUrl('doc')]
  assert.equal(server.sources.length, 2)
  for (const link of links) assert.deepEqual(new URL(link, 'https://legan.app').searchParams.getAll('workspace'), [id])
})

const joinedPlaces = [{ ...LINH, id: 'acct_1', own: true, oldSlugs: ['old-name'], role: 'Owner' }, { id: 'acct_2', slug: 'shared-law', name: 'Shared Law', role: 'Member' }]
async function joinedPage(path: string, storage: ReturnType<typeof memoryStorage>, workspaces = joinedPlaces, more: Parameters<typeof startRemote>[0] = {}) {
  fresh()
  const server = backend()
  const browser = at(path)
  const sent: [string, string][] = []
  const left: string[] = []
  const invitations = { open: true, failures: 0 }
  const closed = new Set<string>()
  const started = await startRemote({
    ...browser, ...more, storage, EventSource: server.EventSource, leave: path => left.push(path),
    fetch: async (url, init) => {
      if (url.endsWith('/auth/sign-out')) return response(204)
      if (url.endsWith('/auth/workspaces')) return response(200, { person: 'acct_1', workspaces })
      const id = new Headers(init.headers).get('x-legan-workspace')
      if (url.endsWith('/auth/workspace') && init.method === 'POST') {
        assert.equal(id, null)
        assert.equal(new Headers(init.headers).get('x-legan-account'), 'acct_1')
        const details = JSON.parse(String(init.body))
        assert.deepEqual(details, { name: 'Studio', slug: details.slug })
        if (details.slug === 'studio') return response(409, { error: { code: 'slug_taken', message: 'Choose another address.', suggestion: 'studio-2' } })
        return response(201, { workspace: details })
      }
      if (!id) return response(409, { error: { code: 'workspace_needed' } })
      const workspace = workspaces.find(w => w.id === id)
      if (!workspace) return response(404)
      if (url.endsWith('/auth/session')) {
        if (invitations.failures) {
          invitations.failures--
          return response(503)
        }
        return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace, invites: invitations.open && workspace.role === 'Admin', ...(closed.has(id) && { officeClosed: true }) })
      }
      if (url.endsWith('/sync/mutations')) sent.push([id, String(init.body)])
      return server.fetch(url, init)
    },
  })
  assert.equal(started.state, 'signed-in')
  return { ...browser, sent, left, invitations, closed, client: clientOf(started), stop: () => clientOf(started).stop() }
}

test('a named page lists memberships with the role and current workspace for this tab', async () => {
  const page = await joinedPage('/shared-law', memoryStorage())
  try {
    assert.deepEqual(getState().workspaces.map(w => [w.id, w.name, w.slug, w.role, !!w.own, !!w.current]), [
      ['acct_1', LINH.name, LINH.slug, 'Owner', true, false],
      ['acct_2', 'Shared Law', 'shared-law', 'Member', false, true],
    ])
  } finally {
    page.stop()
  }
})

test('creating a home from a joined page keeps that page in place until navigation', async () => {
  const page = await joinedPage('/shared-law', memoryStorage(), joinedPlaces.slice(1))
  try {
    assert.deepEqual(await saveWorkspace({ create: true, name: 'Studio', slug: 'studio' }), {
      ok: false, code: 'slug_taken', message: 'Choose another address.', suggestion: 'studio-2',
    })
    const workspace = { name: 'Studio', slug: 'studio-2' }
    assert.deepEqual(await saveWorkspace({ create: true, ...workspace }), { ok: true, workspace })
    assert.equal(currentWorkspace()?.slug, 'shared-law')
    assert.deepEqual(page.moves, [])
  } finally {
    page.stop()
  }
})

test('own and joined pages keep separate drafts and reopen the last workspace', async () => {
  const storage = memoryStorage(TEXT)
  const other = await joinedPage('/shared-law', storage)
  try {
    assert.equal(getState().composerDrafts?.['work'], undefined)
    update({ composerDrafts: { work: 'for the shared place' } })
    await becomes(() => namesIn(storage).some(key => storage.getItem(key!)?.includes('for the shared place')), true)
    assert.deepEqual(mineIn(storage), { work: 'typed' })
  } finally {
    other.stop()
  }
  const again = await joinedPage('/', storage)
  try {
    assert.equal(currentWorkspace()?.slug, 'shared-law')
  } finally {
    again.stop()
  }
  const own = await joinedPage('/linh-law', storage)
  try {
    assert.equal(getState().composerDrafts['work'], 'typed')
  } finally {
    own.stop()
  }
  const home = await joinedPage('/', storage)
  try {
    assert.equal(currentWorkspace()?.slug, 'linh-law')
  } finally {
    home.stop()
  }
  const back = await joinedPage('/shared-law', storage)
  try {
    assert.equal(currentWorkspace()?.slug, 'shared-law')
    assert.equal(getState().composerDrafts['work'], 'for the shared place')
  } finally {
    await endPage()
    back.stop()
  }
})

test('each tab keeps naming its own workspace as the last choice changes', async () => {
  const storage = memoryStorage()
  const places = placesOf({ person: 'acct_1', workspaces: joinedPlaces })!
  const tab = (slug: string) => {
    const { place } = choosePlace(places, slug, storage)
    assert.ok(place)
    rememberPlace(storage, places.person, place.id)
    return naming({ person: places.person, workspace: place.id }, async (_url, init) => response(200, new Headers(init.headers).get('x-legan-workspace')))
  }
  const shared = tab('shared-law')
  const own = tab('old-name')
  assert.equal(await (await shared('/sync/snapshot')).json(), 'acct_2')
  assert.equal(await (await own('/sync/snapshot')).json(), 'acct_1')
  assert.equal(choosePlace(places, '', storage).place?.id, 'acct_1')
})

test('a past choice outside the list falls back quietly to home or the first membership', () => {
  const storage = memoryStorage()
  const places = placesOf({ person: 'acct_1', workspaces: [...joinedPlaces].reverse() })!
  rememberPlace(storage, places.person, 'acct_3')
  assert.deepEqual(choosePlace(places, '', storage), { place: joinedPlaces[0], missed: false })
  assert.deepEqual(choosePlace({ ...places, workspaces: places.workspaces.slice(0, 1) }, 'app', storage), { place: joinedPlaces[1], missed: false })
})

test('an inaccessible workspace never opens the linked document in a different workspace', async () => {
  const page = await joinedPage('/gone/projects/private?doc=private#/private', memoryStorage())
  try {
    assert.deepEqual(page.moves, ['/linh-law'])
  } finally {
    await endPage()
    page.stop()
  }
})

test('only a readable workspace list for this person can remove a stored workspace', async () => {
  const key = 'legan.drafts.acct_1~acct_2'
  const saved = JSON.stringify({ composerDrafts: { work: 'My message' } })
  for (const list of [response(401), response(404), response(500), response(200, null), response(200, { person: 'acct_1', workspaces: [{}] }), response(200, { person: 'acct_3', workspaces: [] }), null]) {
    fresh()
    const storage = memoryStorage({ [key]: saved })
    const server = backend()
    const result = await startRemote({
      ...at('/gone'), storage, EventSource: server.EventSource, leave: () => {},
      fetch: async (url, init) => {
        if (!url.endsWith('/auth/workspaces')) return server.fetch(url, init)
        if (!list) throw new TypeError('offline')
        return list
      },
    })
    if (result.state === 'signed-in') result.client.stop()
    assert.equal(storage.getItem(key), saved)
  }
})

test('confirmed removal keeps new words across reloads, drops edits and never sends either to the next workspace', async () => {
  const key = 'acct_1~acct_9'
  const storage = memoryStorage({
    ['legan.drafts.' + key]: JSON.stringify({
      composerDrafts: { work: 'My message', 'factory:edit:requirements:r': 'Secret edit', 'unknown:key': 'Secret unknown', 'comment:i': 'My comment' },
      issueDrafts: { t: { title: 'My idea', description: 'My words', links: [], subs: [] } },
    }),
    ['legan.drafts.changes.' + key + '.tab']: 'Secret queue',
    ['legan.drafts.documents.' + key]: 'Secret document',
  })
  const pages = () => joinedPage('/linh-law', storage)
  for (const step of [1, 2]) {
    const page = await pages()
    const all = namesIn(storage).map(name => storage.getItem(name!)).join(' ')
    try {
      assert.ok(!all.includes('Secret'))
      assert.equal(all.split('My message').length, 2)
      assert.ok(all.includes('My comment') && all.includes('My idea') && all.includes('My words'))
      assert.ok(!JSON.stringify(page.sent).includes('My message'))
      assert.ok(!namesIn(storage).some(name => name?.includes(key)))
    } finally {
      if (step === 2) await endPage()
      page.stop()
    }
  }
  assert.ok(!namesIn(storage).some(name => storage.getItem(name!)?.includes('My message')))
})

test('a missing record asks again and only confirmed removal stops an open page with a new message', async () => {
  fresh()
  let removed = false
  let lists = 0
  const other = 'legan.workspace.last.acct_10'
  const storage = memoryStorage({ [other]: 'acct_3' })
  const left: string[] = []
  const server = backend()
  const result = await startRemote({
    storage, ...at('/shared-law'), leave: path => left.push(path), EventSource: server.EventSource,
    fetch: async (url, init) => {
      if (url.endsWith('/auth/workspaces')) {
        lists++
        return response(200, { person: 'acct_1', workspaces: removed ? joinedPlaces.slice(0, 1) : joinedPlaces })
      }
      if (!new Headers(init.headers).has('x-legan-workspace')) return response(409, { error: { code: 'workspace_needed' } })
      if (url.endsWith('/auth/session')) return response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: joinedPlaces[1] })
      if (url.endsWith('/auth/workspace')) return response(404)
      return server.fetch(url, init)
    },
  })
  const page = clientOf(result)
  try {
    await saveWorkspace({ name: 'Other' })
    await becomes(() => lists, 2, { within: 500 })
    assert.notEqual(page.status, 'stopped')
    removed = true
    update({ composerDrafts: { work: 'Still typing' } })
    await saveWorkspace({ name: 'Other' })
    await becomes(() => page.status, 'stopped', { within: 500 })
    assert.deepEqual(left, ['/shared-law'])
    assert.ok(namesIn(storage).some(name => storage.getItem(name!) === 'Still typing'))
    assert.ok(!namesIn(storage).some(name => name?.includes('acct_1~acct_2')))
  } finally {
    page.stop()
  }
  fresh()
  const browser = at(left[0]!)
  const home = await startRemote({ ...browser, storage, fetch: server.fetch, EventSource: server.EventSource })
  assert.equal(home.state, 'signed-in')
  try {
    assert.deepEqual(browser.moves, ['/linh-law'])
    assert.equal(currentWorkspace()?.slug, LINH.slug)
    assert.equal(storage.getItem('legan.workspace.last.acct_1'), 'acct_1')
    assert.equal(storage.getItem(other), 'acct_3')
  } finally {
    clientOf(home).stop()
  }
  const restored = await joinedPage('/', storage)
  try {
    assert.equal(currentWorkspace()?.slug, LINH.slug)
    assert.equal(getState().workspaces.find(w => w.id === 'acct_2')?.current, false)
  } finally {
    restored.stop()
  }
  const reentered = await joinedPage('/shared-law', storage)
  try {
    assert.equal(currentWorkspace()?.slug, 'shared-law')
    assert.equal(getState().composerDrafts['work'], undefined)
    assert.equal(storage.getItem(other), 'acct_3')
  } finally {
    reentered.stop()
  }
})

test('a missing list on an older server drops the unknown path but keeps the signed-in home', async () => {
  fresh()
  const server = backend()
  const browser = at('/elsewhere/projects/private')
  const result = await startRemote({
    ...browser, EventSource: server.EventSource,
    fetch: (url, init) => url.endsWith('/auth/workspaces') ? Promise.resolve(response(404)) : server.fetch(url, init),
  })
  if (result.state === 'signed-in') result.client.stop()
  assert.equal(result.state, 'signed-in')
  assert.deepEqual(browser.moves, ['/linh-law'])
})

test('only a confirmed former home address keeps the path and every other missing link has the same answer', async () => {
  for (const slug of ['old-name', 'past-studio', 'left', 'unknown']) {
    const page = await joinedPage('/' + slug + '/projects/private', memoryStorage())
    try {
      assert.deepEqual(page.moves, [slug === 'old-name' ? '/linh-law/projects/private' : '/linh-law'])
      assert.equal(currentWorkspace()?.name, LINH.name)
    } finally {
      await endPage()
      page.stop()
    }
  }
})

test('an old queue goes only to the own workspace and a joined queue goes only to its named workspace', async () => {
  const queue = (id: string) => JSON.stringify({ format: 1, changes: [{ id: 'm-' + id, turn: 0, at: Date.now(), op: 'put', collection: 'projects', record: id, data: { id, name: id }, from: {} }] })
  const storage = memoryStorage({ 'legan.drafts.changes.acct_1.old': queue('home-project'), 'legan.drafts.changes.acct_1~acct_2.old': queue('joined-project') })
  for (const [path, account, mine, other] of [['/shared-law', 'acct_2', 'joined-project', 'home-project'], ['/linh-law', 'acct_1', 'home-project', 'joined-project']] as const) {
    const page = await joinedPage(path, storage)
    try {
      await page.client.landing('projects')
      await becomes(() => page.sent.some(([id, body]) => id === account && body.includes(mine)), true, { within: 1000 })
      assert.ok(page.sent.every(([, body]) => !body.includes(other)))
    } finally {
      if (account === 'acct_1') await endPage()
      page.stop()
    }
  }
})

test('two tabs confirming removal after a crash leave one copy and a different sign-in clears it', async () => {
  const key = 'legan.drafts.acct_1~acct_9'
  const source = JSON.stringify({ composerDrafts: { work: 'My message' } })
  const storage = memoryStorage({ [key]: source })
  const first = await joinedPage('/linh-law', storage)
  first.stop()
  storage.setItem(key, source)
  const second = await joinedPage('/linh-law', storage)
  second.stop()
  assert.equal(namesIn(storage).filter(name => storage.getItem(name!) === 'My message').length, 1)
  fresh()
  const server = backend()
  const result = await startRemote({
    ...at('/linh-law'), storage, EventSource: server.EventSource,
    fetch: (url, init) => url.endsWith('/auth/session') ? Promise.resolve(response(200, { account: { id: 'acct_10', email: 'other@example.com' }, workspace: LINH })) : server.fetch(url, init),
  })
  try {
    assert.equal(namesIn(storage).some(name => storage.getItem(name!) === 'My message'), false)
  } finally {
    await endPage()
    clientOf(result).stop()
  }
})

test('logout reviews drafts from a closed joined workspace before clearing them', async () => {
  const storage = memoryStorage({ 'legan.drafts.acct_1~acct_2': JSON.stringify({ composerDrafts: { work: 'Ask me first' } }) })
  const page = await joinedPage('/linh-law', storage)
  try {
    const done = signOut()
    await becomes(() => getState().leaving?.state, 'asking', { within: 7000 })
    assert.ok(namesIn(storage).some(name => storage.getItem(name!)?.includes('Ask me first')))
    void signOut('lose')
    assert.equal(await done, true)
    assert.ok(!namesIn(storage).some(name => storage.getItem(name!)?.includes('Ask me first')))
  } finally {
    page.stop()
  }
})

test('the membership list removes a departed workspace copy even without any drafts', async () => {
  fresh()
  const rows: Stored = new Map([['acct_1~acct_9', { seq: 3, records: [] }], ['acct_1~acct_2', { seq: 5, records: [] }]])
  const server = backend()
  const result = await startRemote({
    ...at('/linh-law'), storage: memoryStorage(), indexedDB: memoryDatabase(rows), EventSource: server.EventSource, leave: () => {},
    fetch: async (url, init) => {
      if (url.endsWith('/auth/workspaces')) return response(200, { person: 'acct_1', workspaces: joinedPlaces })
      if (url.endsWith('/auth/sign-out')) return response(204)
      if (!new Headers(init.headers).has('x-legan-workspace')) return response(409, { error: { code: 'workspace_needed' } })
      return server.fetch(url, init)
    },
  })
  try {
    assert.equal(rows.has('acct_1~acct_9'), false)
    assert.equal(rows.has('acct_1~acct_2'), true)
  } finally {
    await endPage()
    clientOf(result).stop()
  }
})

test('a full device leaves unsent words for another start and clears the other departed workspace', async () => {
  const key = 'legan.drafts.acct_1~acct_8'
  const saved = JSON.stringify({ composerDrafts: { work: 'Retry these words' } })
  const other = 'legan.drafts.acct_1~acct_9'
  const storage = memoryStorage({ [key]: saved, [other]: JSON.stringify({ composerDrafts: { work: 'Keep these too' } }) })
  const set = storage.setItem
  storage.setItem = (name, value) => {
    if (value === 'Retry these words') throw new Error('Full')
    set(name, value)
  }
  const first = await joinedPage('/linh-law', storage)
  try {
    assert.equal(storage.getItem(key), saved)
    assert.equal(storage.getItem(other), null)
    assert.ok(namesIn(storage).some(k => storage.getItem(k!) === 'Keep these too'))
  } finally {
    first.stop()
  }
  storage.setItem = set
  const second = await joinedPage('/linh-law', storage)
  try {
    assert.equal(storage.getItem(key), null)
    assert.ok(namesIn(storage).some(k => storage.getItem(k!) === 'Retry these words'))
  } finally {
    await endPage()
    second.stop()
  }
})

test('a joined page starts without asking another address for text, and a home page asks as before', async () => {
  for (const [path, times] of [['/shared-law', []], ['/linh-law', ['acct_1']]] as const) {
    const asked: string[] = []
    const handover = Promise.resolve({ left: () => [], took: async () => false, freed: () => false, forget: async () => {}, bring: async ({ account }: { account: string }) => { asked.push(account); return { settled: Promise.resolve() } } })
    const page = await joinedPage(path, memoryStorage(), joinedPlaces, { handover })
    try {
      assert.deepEqual(asked, times)
    } finally {
      await endPage()
      page.stop()
    }
  }
})

const storedIn = (page: { sent: [string, string][] }) => page.sent.flatMap(([, body]) => (JSON.parse(body) as { mutations: { collection: string; id: string }[] }).mutations.map(m => m.collection + '/' + m.id))

test('a page knows its reader and their role in the workspace it opened', async () => {
  for (const role of ['Member', 'Admin', 'Owner']) {
    const page = await joinedPage('/shared-law', memoryStorage(), [joinedPlaces[0]!, { ...joinedPlaces[1]!, role }])
    try {
      assert.deepEqual([getState().session.me, getState().workspace.role], ['acct_1', role])
    } finally {
      page.stop()
    }
  }
  const own = await joinedPage('/linh-law', memoryStorage())
  try {
    assert.deepEqual([getState().session.me, getState().workspace.role], ['mv', 'Owner'])
  } finally {
    await endPage()
    own.stop()
  }
})

test('a person alone is mv and the owner', async () => {
  fresh()
  const server = backend()
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {} })
  try {
    assert.deepEqual([getState().session.me, getState().workspace.role], ['mv', 'Owner'])
  } finally {
    await endPage()
    clientOf(result).stop()
  }
})

test('returning to a direct home page reloads its full address once when another workspace appears', async t => {
  fresh()
  const events = new EventTarget()
  const had = Object.getOwnPropertyDescriptor(globalThis, 'addEventListener')
  Object.defineProperty(globalThis, 'addEventListener', { value: events.addEventListener.bind(events), configurable: true })
  t.after(() => { if (had) Object.defineProperty(globalThis, 'addEventListener', had); else Reflect.deleteProperty(globalThis, 'addEventListener') })
  const show = (persisted = true) => events.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))
  const path = '/linh-law/projects?tab=issues#/projects/launch'
  const server = backend()
  const left: string[] = []
  let places = joinedPlaces.slice(0, 1)
  let lists = 0
  const started = await startRemote({
    ...at(path), storage: memoryStorage(), EventSource: server.EventSource, leave: next => left.push(next),
    fetch: async (url, init) => {
      if (!url.endsWith('/auth/workspaces')) return server.fetch(url, init)
      lists++
      return response(200, { person: 'acct_1', workspaces: places })
    },
  })
  assert.equal(started.state, 'signed-in')
  const page = clientOf(started)
  try {
    show(false)
    assert.equal(lists, 0)
    show()
    await becomes(() => lists, 1, { within: 500 })
    assert.deepEqual(left, [])
    assert.notEqual(page.status, 'stopped')
    places = joinedPlaces
    show()
    show()
    await becomes(() => left, [path], { within: 500 })
    assert.equal(lists, 2)
    assert.equal(page.status, 'stopped')
  } finally {
    page.stop()
  }
})

test('a roster change refreshes the reader’s role and invitation permission from the server', async () => {
  const profile = fresh().people[0]!
  const places = joinedPlaces.map(place => ({ ...place }))
  const page = await joinedPage('/shared-law', memoryStorage(), places)
  try {
    const access = () => [getState().workspace.role, getState().workspaceInvites]
    const show = (role: 'Admin' | 'Member') => update({ people: [{ ...profile, id: 'acct_1', role }] })
    show('Admin')
    await becomes(access, ['Member', false], { stays: 30 })
    places[1]!.role = 'Admin'
    page.invitations.failures = 1
    show('Admin')
    await becomes(access, ['Admin', true], { within: 2000 })
    places[1]!.role = 'Member'
    show('Member')
    await becomes(access, ['Member', false], { within: 500 })
    assert.deepEqual(page.left, [])
  } finally {
    page.stop()
  }
})

test('a page learns from the server whether Office is closed in its workspace, and again when access is checked, also for a Member', async () => {
  const profile = fresh().people[0]!
  const page = await joinedPage('/shared-law', memoryStorage())
  try {
    const check = () => update({ people: [{ ...profile, id: 'acct_1', role: 'Admin' }] })
    assert.deepEqual([getState().workspace.role, getState().officeClosed], ['Member', false])
    page.closed.add('acct_1')
    check()
    await becomes(() => getState().officeClosed, false, { stays: 30 })
    page.closed.add('acct_2')
    check()
    await becomes(() => getState().officeClosed, true, { within: 500 })
    page.closed.clear()
    check()
    await becomes(() => getState().officeClosed, false, { within: 500 })
  } finally {
    page.stop()
  }
})

test('the role follows the list and is never sent', async t => {
  const shown: (() => void)[] = []
  const had = Object.getOwnPropertyDescriptor(globalThis, 'addEventListener')
  Object.defineProperty(globalThis, 'addEventListener', { value: (type: string, fn: () => void) => { if (type === 'pageshow') shown.push(fn) }, configurable: true })
  t.after(() => { if (had) Object.defineProperty(globalThis, 'addEventListener', had); else Reflect.deleteProperty(globalThis, 'addEventListener') })
  const places = joinedPlaces.map(place => ({ ...place }))
  const page = await joinedPage('/shared-law', memoryStorage(), places)
  try {
    update(s => ({ workspace: { ...s.workspace, name: 'Another name' } }))
    assert.equal(getState().workspace.role, 'Member')
    places[1]!.role = 'Admin'
    for (const fn of shown) fn()
    await becomes(() => [getState().workspace.role, getState().workspaceInvites], ['Admin', true])
    page.invitations.open = false
    for (const fn of shown) fn()
    await becomes(() => getState().workspaceInvites, false)
    assert.equal(page.client.status === 'stopped', false)
    update(s => ({ workspace: { ...s.workspace, description: 'A new line' } }))
    await becomes(() => page.sent.some(([, body]) => body.includes('A new line')), true)
    assert.ok(page.sent.every(([, body]) => !body.includes('"Admin"') && !body.includes('"role"')))
  } finally {
    await endPage()
    page.stop()
  }
})

test('a joined page sends only what is the reader’s own, and keeps the rest to show', async () => {
  const page = await joinedPage('/shared-law', memoryStorage())
  try {
    await becomes(() => storedIn(page).includes('storeValues/favorites'), true)
    const own = ['settings', 'favorites', 'sidebar', 'recents', 'issuesList', 'inboxView', 'searchView', 'projectsView', 'initiativesView', 'viewsView', 'workView', 'documentView', 'factoryViews', 'agentModel', 'agentStarred'].map(key => 'storeValues/' + key)
    assert.deepEqual(storedIn(page).filter(row => !own.includes(row) && row !== 'storeOrder/inbox'), [])
    assert.deepEqual(getState().teams, [])
    assert.deepEqual([getState().agent.id, getState().agent.teams, getState().workspace.slug], ['legan', [], 'shared-law'])
    const count = page.sent.length
    update({ composerDrafts: { work: 'nothing to send' } })
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(page.sent.length, count)
  } finally {
    await endPage()
    page.stop()
  }
})

test('an own page still sends what a new workspace starts with', async () => {
  const page = await joinedPage('/linh-law', memoryStorage())
  try {
    await becomes(() => ['people/mv', 'storeValues/workspace', 'storeValues/agent', 'storeValues/favorites', 'labels/email'].every(row => storedIn(page).includes(row)), true)
    assert.equal(storedIn(page).filter(row => row.startsWith('teams/')).length, 1)
    assert.deepEqual(getState().teams.map(team => [team.lead, team.members]), [['mv', ['mv']]])
  } finally {
    await endPage()
    page.stop()
  }
})

test('a joined page keeps the signed-in address in its session until sign-out', async () => {
  const storage = memoryStorage()
  const page = await joinedPage('/shared-law', storage)
  try {
    const email = getState().session.email
    assert.equal(email, 'linh@example.com')
    assert.ok(getState().people.every(person => person.email !== email))
    await becomes(() => storedIn(page).includes('storeValues/favorites'), true)
    assert.ok(page.sent.every(([, body]) => !body.includes(email)))
    assert.ok(namesIn(storage).every(key => !storage.getItem(key!)?.includes(email)))
    await endPage()
    assert.equal(getState().session.email, undefined)
  } finally {
    page.stop()
  }
})

test('the list keeps known roles and checks the shape of every membership', () => {
  const extra = { id: 'acct_3', name: 'Garden', slug: 'garden', role: 'Guest' }
  const list = (entry: unknown) => placesOf({ person: 'acct_1', workspaces: [...joinedPlaces, entry] })
  assert.deepEqual(list(extra), { person: 'acct_1', workspaces: joinedPlaces })
  assert.equal(list({ ...extra, slug: '/' }), null)
  assert.equal(list({ ...extra, role: null }), null)
  assert.equal(list({ ...extra, own: true }), null)
})

test('a newer return supersedes a delayed permission check and a session 401 covers the page', async t => {
  fresh()
  const events = new EventTarget()
  const had = Object.getOwnPropertyDescriptor(globalThis, 'addEventListener')
  Object.defineProperty(globalThis, 'addEventListener', { value: events.addEventListener.bind(events), configurable: true })
  t.after(() => { if (had) Object.defineProperty(globalThis, 'addEventListener', had); else Reflect.deleteProperty(globalThis, 'addEventListener') })
  const show = () => events.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  const server = backend()
  const delayed = Promise.withResolvers<SyncResponse>()
  const left: string[] = []
  const session = { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: LINH, invites: true }
  let checks = 0
  const page = clientOf(await startRemote({
    ...at('/linh-law/members'), storage: memoryStorage(), EventSource: server.EventSource, leave: next => left.push(next),
    fetch: async (url, init) => {
      if (!url.endsWith('/auth/session')) return server.fetch(url, init)
      checks++
      if (checks === 1) return response(200, session)
      if (checks === 2) return delayed.promise
      if (checks === 3) return response(200, { ...session, invites: false })
      return response(401)
    },
  }))
  try {
    show()
    await becomes(() => checks, 2, { stays: 20 })
    assert.equal(getState().workspaceInvites, true)
    show()
    await becomes(() => getState().workspaceInvites, false, { within: 500, stays: 20 })
    delayed.resolve(response(200, session))
    await becomes(() => getState().workspaceInvites, false, { stays: 50 })
    show()
    await becomes(() => left, ['/login?next=%2Flinh-law%2Fmembers'], { within: 500 })
    assert.equal(page.status, 'stopped')
    assert.ok(getState().leaving)
    assert.equal(getState().session.email, undefined)
  } finally {
    page.stop()
  }
})

test('returning to invitations keeps the page on a temporary failure and covers it when the account changed', async t => {
  fresh()
  const document = Object.assign(new EventTarget(), { readyState: 'complete', visibilityState: 'visible' })
  const had = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true })
  t.after(() => { if (had) Object.defineProperty(globalThis, 'document', had); else Reflect.deleteProperty(globalThis, 'document') })
  const server = backend()
  const left: string[] = []
  const accounts: (string | null)[] = []
  const page = clientOf(await startRemote({
    ...at('/linh-law/invitations'), storage: memoryStorage(), EventSource: server.EventSource, leave: path => left.push(path),
    fetch: async (url, init) => {
      if (!url.endsWith('/auth/workspaces')) return server.fetch(url, init)
      accounts.push(new Headers(init.headers).get('x-legan-account'))
      return response(accounts.length === 1 ? 503 : 401)
    },
  }))
  try {
    document.dispatchEvent(new Event('visibilitychange'))
    await becomes(() => accounts, ['acct_1'], { stays: 30 })
    assert.deepEqual(left, [])
    assert.notEqual(page.status, 'stopped')
    document.dispatchEvent(new Event('visibilitychange'))
    await becomes(() => left, ['/login?next=%2Flinh-law%2Finvitations'], { within: 500 })
    assert.deepEqual(accounts, ['acct_1', 'acct_1'])
    assert.equal(page.status, 'stopped')
    assert.ok(getState().leaving)
    assert.equal(getState().session.email, undefined)
  } finally {
    page.stop()
  }
})
