import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.location ??= { search: '', hash: '' }

const { getState, startStore, update } = await import('../store.js')
const { LOGIN, signOut, startRemote } = await import('./index.js')

const response = (status, body = {}) => ({ status, ok: status >= 200 && status < 300, json: async () => body })

function backend({ session = 200, signOut: signOutStatus = 204 } = {}) {
  const calls = []
  const sources = []
  async function fetch(url, init = {}) {
    calls.push({ url, method: init.method || 'GET' })
    if (url.endsWith('/auth/session')) {
      if (session instanceof Error) throw session
      return response(session, { account: { id: 'acct_1', email: 'linh@example.com' } })
    }
    if (url.endsWith('/auth/sign-out')) {
      if (signOutStatus instanceof Error) throw signOutStatus
      return response(signOutStatus)
    }
    if (url.endsWith('/sync/snapshot')) return response(200, { seq: 0, records: [] })
    if (url.endsWith('/sync/mutations')) {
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
  assert.deepEqual(left, [LOGIN])
  assert.equal(getState(), before)
  assert.deepEqual(server.calls.map(c => c.url), ['/api/auth/session'])
})

test('a backend that answers 503 or cannot be reached is unavailable, with no redirect', async () => {
  for (const session of [503, 500, new TypeError('Failed to fetch')]) {
    fresh()
    const server = backend({ session })
    const left = []
    const result = await startRemote({ fetch: server.fetch, EventSource: server.EventSource, leave: path => left.push(path) })
    assert.equal(result.state, 'unavailable')
    assert.deepEqual(left, [])
    assert.equal(getState().session.signedIn, false)
  }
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
