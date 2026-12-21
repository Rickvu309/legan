import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.location ??= { pathname: '/linh-law', search: '', hash: '' }
globalThis.history ??= { state: null, replaceState() {} }
const uploads = []
globalThis.XMLHttpRequest ??= class {
  constructor() {
    this.headers = {}
    this.upload = {}
    uploads.push(this)
  }
  open(method, url) {
    this.url = url
  }
  setRequestHeader(name, value) {
    this.headers[name] = value
  }
  send() {
    this.status = 201
    this.responseText = '{}'
    this.onload()
  }
}

const { getState, startStore, update } = await import('../store.js')
const { LOGIN } = await import('../address.js')
const { api, currentWorkspace, saveWorkspace, signOut, startRemote } = await import('./index.js')

const response = (status, body = {}) => ({ status, ok: status >= 200 && status < 300, json: async () => body })

const LINH = { slug: 'linh-law', name: 'Linh Law' }

function backend({ session = 200, snapshot = 200, signOut: signOutStatus = 204, workspace = LINH, patch, mutations: mutationsStatus = 200 } = {}) {
  const next = answers => (Array.isArray(answers) ? (answers.length > 1 ? answers.shift() : answers[0]) : answers)
  const calls = []
  const sources = []
  async function fetch(url, init = {}) {
    calls.push({ url, method: init.method || 'GET', account: new Headers(init.headers).get('x-legan-account') })
    if (url.endsWith('/auth/session')) {
      const answer = next(session)
      if (answer instanceof Error) throw answer
      return response(answer, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace })
    }
    if (url.endsWith('/auth/workspace')) {
      calls[calls.length - 1].body = JSON.parse(init.body)
      return patch(JSON.parse(init.body))
    }
    if (url.endsWith('/auth/sign-out')) {
      if (signOutStatus instanceof Error) throw signOutStatus
      return response(signOutStatus)
    }
    if (url.endsWith('/sync/snapshot')) {
      const answer = next(snapshot)
      if (answer instanceof Error) throw answer
      return response(answer, { seq: 0, records: [] })
    }
    if (url.endsWith('/sync/mutations')) {
      if (mutationsStatus !== 200) return response(mutationsStatus)
      const { mutations } = JSON.parse(init.body)
      return response(200, { results: mutations.map((m, i) => ({ mutationId: m.mutationId, status: 'applied', seq: i + 1, record: { collection: m.collection, id: m.id, data: m.data, rev: 1, deleted: false } })) })
    }
    throw new Error(`unexpected ${url}`)
  }
  class EventSource {
    constructor(url) {
      this.url = url
      this.closed = false
      sources.push(this)
    }
    addEventListener() {}
    close() {
      this.closed = true
    }
  }
  return { fetch, EventSource, calls, sources }
}

function fresh() {
  startStore([])
  return getState()
}

test('a signed-out visitor goes to the sign-in page and the store is never filled', async () => {
  const before = fresh()
  const server = backend({ session: 401 })
  const left = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path) })
  assert.deepEqual(result, { state: 'signed-out' })
  assert.deepEqual(left, ['/login?next=%2Flinh-law'])
  assert.equal(getState(), before)
  assert.deepEqual(server.calls.map(c => c.url), ['/api/auth/session', '/api/sync/snapshot'])
})

test('the snapshot is asked for while the session is still answering, and only once', async () => {
  fresh()
  const server = backend()
  const slow = async (url, init) => {
    if (url.endsWith('/auth/session')) await new Promise(resolve => setTimeout(resolve, 5))
    return server.fetch(url, init)
  }
  const pending = startRemote({ fetch: slow, EventSource: server.EventSource, leave: () => {} })
  await Promise.resolve()
  assert.deepEqual(server.calls.map(c => c.url), ['/api/sync/snapshot'])
  const result = await pending
  assert.equal(result.state, 'signed-in')
  assert.equal(server.calls.filter(c => c.url === '/api/sync/snapshot').length, 1)
  result.client.stop()
})

test('a backend that answers 503 or cannot be reached is unavailable, with no redirect', async () => {
  for (const session of [503, 500, new TypeError('Failed to fetch')]) {
    fresh()
    const server = backend({ session })
    const left = []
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
    const waits = []
    const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, pause: async ms => void waits.push(ms) })
    assert.equal(result.state, 'signed-in', JSON.stringify([String(session), snapshot]))
    assert.ok(waits.length >= 1 && waits.length <= 2)
    result.client.stop()
  }
})

test('a snapshot the server keeps refusing reports its own status, so the page can tell a server problem from no network', async () => {
  fresh()
  const server = backend({ snapshot: 503 })
  const waits = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, pause: async ms => void waits.push(ms) })
  assert.deepEqual(result, { state: 'unavailable', status: 503 })
  assert.equal(waits.length, 2)
  assert.equal(server.calls.filter(c => c.url.endsWith('/sync/snapshot')).length, 3)
})

test('a signed-in account starts from its own empty workspace, never the demo data', async () => {
  const demo = fresh()
  assert.ok(demo.projects.length > 0)
  const server = backend()
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {} })
  assert.equal(result.state, 'signed-in')
  const state = getState()
  assert.equal(state.session.signedIn, true)
  assert.deepEqual(state.projects, [])
  assert.deepEqual(state.issues, [])
  assert.equal(state.people.length, 1)
  assert.equal(state.people[0].email, 'linh@example.com')
  result.client.stop()
})

test('Log out in the app ends the server session, then goes to the sign-in page', async () => {
  fresh()
  const server = backend()
  const left = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path) })
  update(s => ({ session: { ...s.session, signedIn: false } }))
  assert.equal(getState().session.signedIn, true, 'the demo sign-in screen never draws')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(server.calls.some(c => c.url === '/api/auth/sign-out' && c.method === 'POST'))
  assert.deepEqual(left, [LOGIN])
  assert.equal(result.client.status, 'stopped')
  assert.ok(server.sources.every(s => s.closed))
})

test('a failed sign-out keeps the person in the app and says so', async () => {
  fresh()
  const server = backend({ signOut: new TypeError('Failed to fetch') })
  const left = []
  let told = 0
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path), onSignOutFailed: () => told++ })
  assert.equal(await signOut(), false)
  assert.equal(told, 1)
  assert.deepEqual(left, [])
  assert.equal(getState().session.signedIn, true)
  result.client.stop()
})

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries))
  return {
    get length() { return map.size },
    key: i => [...map.keys()][i] ?? null,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  }
}

test('drafts typed before a reload come back for the same account, and Log out removes them', async () => {
  fresh()
  const storage = memoryStorage({ 'legan.drafts.acct_1': JSON.stringify({ composerDrafts: { 'comment:ENG-1': 'Ship it' } }) })
  const server = backend()
  const left = []
  await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path), storage })
  assert.deepEqual(getState().composerDrafts, { 'comment:ENG-1': 'Ship it' })
  update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch' } }))
  await new Promise(resolve => setTimeout(resolve, 350))
  assert.deepEqual(JSON.parse(storage.getItem('legan.drafts.acct_1')).composerDrafts, { 'comment:ENG-1': 'Ship it', work: 'Plan the launch' })
  update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch, typed late' } }))
  assert.equal(await signOut(), true)
  assert.equal(storage.getItem('legan.drafts.acct_1'), null)
  await new Promise(resolve => setTimeout(resolve, 350))
  assert.equal(storage.getItem('legan.drafts.acct_1'), null)
  assert.deepEqual(left, [LOGIN])
})

function at(path) {
  const url = new URL(path, 'https://legan.app')
  const where = { pathname: url.pathname, search: url.search, hash: url.hash }
  const moves = []
  const replaceAddress = next => {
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
  ]) {
    fresh()
    const server = backend({ session: 401 })
    const left = []
    await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: p => left.push(p), ...at(path) })
    assert.deepEqual(left, [next])
  }
})

test('a signed-in account with no workspace yet goes to the sign-in page, which asks for one', async () => {
  const before = fresh()
  const server = backend({ workspace: null })
  const left = []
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
  ]) {
    fresh()
    const server = backend()
    const browser = at(path)
    const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => assert.fail('left the app'), ...browser })
    assert.deepEqual(browser.moves, [expected], path)
    result.client.stop()
  }
  fresh()
  const server = backend()
  const browser = at('/linh-law#/projects')
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, ...browser })
  assert.deepEqual(browser.moves, [], 'the right address is left alone')
  result.client.stop()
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
  result.client.stop()
})

test('saveWorkspace changes the slug on the server, then the store and the address follow', async () => {
  fresh()
  let answer = body => response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: { slug: body.slug ?? 'linh-law', name: body.name ?? 'Linh Law' } })
  const server = backend({ patch: body => answer(body) })
  const browser = at('/linh-law/projects#/projects')
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {}, ...browser })
  assert.deepEqual(await saveWorkspace({ slug: 'linh-family-law', name: 'Linh Family Law' }), { ok: true, workspace: { slug: 'linh-family-law', name: 'Linh Family Law' } })
  assert.equal(getState().workspace.slug, 'linh-family-law')
  assert.equal(getState().workspace.name, 'Linh Family Law')
  assert.equal(getState().workspace.initials, 'LL')
  assert.deepEqual(browser.moves, ['/linh-family-law/projects#/projects'])
  assert.deepEqual(server.calls.find(c => c.url === '/api/auth/workspace').body, { slug: 'linh-family-law', name: 'Linh Family Law' })

  answer = () => response(409, { error: { code: 'slug_taken', message: 'legan.app/acme is taken. Try legan.app/acme2.', suggestion: 'acme2' } })
  assert.deepEqual(await saveWorkspace({ slug: 'acme' }), { ok: false, code: 'slug_taken', message: 'legan.app/acme is taken. Try legan.app/acme2.', suggestion: 'acme2' })
  assert.equal(getState().workspace.slug, 'linh-family-law')
  assert.equal(browser.moves.length, 1)
  result.client.stop()
})

const settled = () => new Promise(resolve => setTimeout(resolve, 50))

test('after start, every request the page makes names the account it was opened for, the stream address included', async () => {
  fresh()
  const server = backend({ patch: body => response(200, { account: { id: 'acct_1', email: 'linh@example.com' }, workspace: { ...LINH, ...body } }) })
  const before = (await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: () => {} })).client
  const opened = server.calls.length
  update(s => ({ projects: [...s.projects, { id: 'p-named', name: 'Named' }] }))
  await settled()
  await saveWorkspace({ name: 'Linh Law' })
  const later = server.calls.slice(opened)
  assert.ok(later.some(c => c.url === '/api/sync/mutations'))
  assert.ok(later.some(c => c.url === '/api/auth/workspace'))
  assert.deepEqual(later.filter(c => c.account !== 'acct_1'), [])
  assert.deepEqual(server.sources.map(source => new URL(source.url, 'https://legan.app').searchParams.get('account')), ['acct_1'])

  const shared = []
  const browserFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    shared.push({ url, account: new Headers(init.headers).get('x-legan-account') })
    return { status: 200, ok: true, json: async () => ({ computers: [], run: {} }), headers: new Headers() }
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
  const left = []
  const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path) })
  update(s => ({ projects: [...s.projects, { id: 'p-stale', name: 'Stale' }] }))
  await settled()
  assert.deepEqual(left, [LOGIN])
  assert.equal(result.client.status, 'stopped')
})
