import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createRequestCount, partOf, requestLines } from './public-requests.mjs'

const fakeTab = () => {
  const listeners = new Map()
  return {
    on: (method, listener) => listeners.set(method, [...(listeners.get(method) ?? []), listener]),
    tell: (method, params) => { for (const listener of listeners.get(method) ?? []) listener(params) },
  }
}

test('a walk note starts its step, a setup note starts the setup, and any other note changes nothing', () => {
  assert.equal(partOf('walk step 10: one log out'), 'step 10')
  assert.equal(partOf('setup: a computer', 'step 3'), 'setup')
  assert.equal(partOf('not walked, waits for a landing', 'step 3'), 'step 3')
})

test('the sums join the parts of one step and tell public addresses from the stack and from others', () => {
  const count = createRequestCount()
  count.add('https://legan.app/login')
  count.note('walk step 2: sign in')
  count.add('https://task.legan.app/')
  count.add('http://localhost:4100/')
  count.add('https://notlegan.app/')
  count.add('data:text/plain,x')
  count.note('walk step 6: Factory')
  count.add('https://factory.legan.app/')
  count.note('walk step 2: again')
  count.add('https://docs.legan.app/')
  assert.deepEqual(count.sums(['http://localhost:4100']), {
    public: { parts: { setup: 1, 'step 2': 2, 'step 6': 1 }, total: 4, free: 0 },
    stack: { parts: { 'step 2': 1 }, total: 1, free: 0 },
  })
})

test('every tab counts, a redirect counts as its own request, and an answer from the cache does not count', () => {
  const count = createRequestCount()
  const [a, b] = [fakeTab(), fakeTab()]
  count.watchTab(a, 'A')
  count.watchTab(b, 'B')
  const send = (tab, requestId, url) => tab.tell('Network.requestWillBeSent', { requestId, request: { url } })
  send(a, '1', 'https://legan.app/a')
  send(a, '1', 'https://task.legan.app/a')
  send(b, '1', 'https://legan.app/app.js')
  send(b, '2', 'https://legan.app/app.css')
  b.tell('Network.requestServedFromCache', { requestId: '1' })
  b.tell('Network.responseReceived', { requestId: '1', response: { fromDiskCache: false } })
  b.tell('Network.responseReceived', { requestId: '2', response: { fromDiskCache: true } })
  assert.equal(count.sums().public.total, 2)
})

test('a request that the drive itself sends counts until the watch stops', async t => {
  const server = createServer((req, res) => (req.url === '/old' ? res.writeHead(302, { location: '/new' }).end() : res.end('x')))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const origin = `http://127.0.0.1:${server.address().port}`
  const count = createRequestCount()
  const stop = count.watchProcess()
  await fetch(`${origin}/old`).then(res => res.text())
  stop()
  await fetch(`${origin}/new`).then(res => res.text())
  assert.equal(count.sums([origin]).stack.total, 2)
})

test('a walk always says its public sum, and another drive only when it sent one', () => {
  const quiet = createRequestCount()
  assert.deepEqual(requestLines(quiet.sums(), false), [])
  assert.equal(requestLines(quiet.sums(), true)[0], 'requests to public addresses: total: 0')
  quiet.note('walk step 3: a mail')
  quiet.add('https://legan.app/')
  assert.equal(requestLines(quiet.sums(), false)[0], 'requests to public addresses: step 3: 1, total: 1')
})

test('the line tells the app files that start no Worker from the requests that count towards the daily limit', () => {
  const count = createRequestCount()
  for (const path of ['/assets/app/main-1a2b3c4d.js', '/assets/app/main.css?v=2', '/assets/app/inter.woff2', '/assets/app/mark.svg', '/assets/app/login', '/landing.js', '/api/me']) count.add(`https://office.legan.app${path}`)
  assert.equal(requestLines(count.sums(), true)[0], 'requests to public addresses: setup: 7, total: 7, of these 3 are app files that start no Worker, so 4 count towards the daily limit')
})
