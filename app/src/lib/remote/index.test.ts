import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import type { Project } from '../../../../shared/index.ts'
import type { StreamSourceClass, SyncResponse } from './client.ts'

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
    calls.push({ url, method: init.method || 'GET', account: new Headers(init.headers).get('x-legan-account') })
    if (url.endsWith('/auth/session')) {
      const answer = next(session)
      if (answer instanceof Error) throw answer
      return response(answer as number, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace })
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
      return response(200, { results: mutations.map((m, i) => ({ mutationId: m.mutationId, status: 'applied', seq: i + 1, record: { collection: m.collection, id: m.id, data: m.data, rev: 1, deleted: false } })) })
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
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(server.calls.some(c => c.url === '/api/auth/sign-out' && c.method === 'POST'))
  assert.deepEqual(left, [LOGIN])
  assert.equal(clientOf(result).status, 'stopped')
  assert.ok(server.sources.every(s => s.closed))
})

test('a failed sign-out keeps the person in the app and says so', async () => {
  fresh()
  const server = backend({ signOut: new TypeError('Failed to fetch') })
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

test('drafts typed before a reload come back for the same account, and Log out removes them', async () => {
  fresh()
  const storage = memoryStorage({ 'legan.drafts.acct_1': JSON.stringify({ composerDrafts: { 'comment:ENG-1': 'Ship it' } }) })
  const server = backend()
  const left: string[] = []
  await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path), storage })
  assert.deepEqual(getState().composerDrafts, { 'comment:ENG-1': 'Ship it' })
  update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch' } }))
  await new Promise(resolve => setTimeout(resolve, 350))
  assert.deepEqual(JSON.parse(String(storage.getItem('legan.drafts.acct_1'))).composerDrafts, { 'comment:ENG-1': 'Ship it', work: 'Plan the launch' })
  update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch, typed late' } }))
  assert.equal(await signOut(), true)
  assert.equal(storage.getItem('legan.drafts.acct_1'), null)
  await new Promise(resolve => setTimeout(resolve, 350))
  assert.equal(storage.getItem('legan.drafts.acct_1'), null)
  assert.deepEqual(left, [LOGIN])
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

test('a signed-out visitor comes back to the same address after sign-in, hash and query included', async () => {
  for (const [path, next] of [
    ['/linh-law/projects?tab=a#/projects/launch', '/login?next=%2Flinh-law%2Fprojects%3Ftab%3Da%23%2Fprojects%2Flaunch'],
    ['/app/#/projects', '/login?next=%2Fapp%2F%23%2Fprojects'],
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

test('an address with another slug, an old slug or /app becomes the account own address, keeping the rest', async () => {
  for (const [path, expected] of [
    ['/someone-else/projects/launch?tab=issues#/projects/launch', '/linh-law/projects/launch?tab=issues#/projects/launch'],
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

const settled = () => new Promise(resolve => setTimeout(resolve, 50))

test('after start, every request the page makes names the account it was opened for, the stream address included', async () => {
  fresh()
  const server = backend({ patch: body => response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: { ...LINH, ...body } }) })
  const before = clientOf(await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {} }))
  const opened = server.calls.length
  update(s => ({ projects: [...s.projects, { id: 'p-named', name: 'Named' } as Project] }))
  await settled()
  await saveWorkspace({ name: 'Linh Law' })
  const later = server.calls.slice(opened)
  assert.ok(later.some(c => c.url === '/api/sync/mutations'))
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

test('a write the server answers 401 for, as it does when the browser session belongs to another account, leaves for the sign-in page', async () => {
  fresh()
  const server = backend({ mutations: 401 })
  const left: string[] = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path) })
  update(s => ({ projects: [...s.projects, { id: 'p-stale', name: 'Stale' } as Project] }))
  await settled()
  assert.deepEqual(left, [LOGIN])
  assert.equal(clientOf(result).status, 'stopped')
})

const TYPED = ['typed before the reload']
const BASE = ['as saved']

async function reloadedWithEdit(t: TestContext, onServer: string[]) {
  fresh()
  const saves: Record<string, unknown>[] = []
  const conflict = onServer !== BASE
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.match(url, /\/documents\/d\/save$/)
    saves.push(JSON.parse(String(init.body)))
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
  const started = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, storage })
  t.after(() => clientOf(started).stop())
  const shown = () => (getState().documents.find(d => d.id === 'd') as unknown as { body: unknown } | undefined)?.body
  return { saves, events, shown }
}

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
  await new Promise(resolve => setTimeout(resolve, 500))
  assert.deepEqual([shown(), events], [TYPED, ['restored']])
  await new Promise(resolve => setTimeout(resolve, 1700))
  assert.deepEqual(saves.map(save => save['body']), [TYPED])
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
