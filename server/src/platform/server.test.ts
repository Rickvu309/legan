import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { testPlatform, waitFor } from './testing/index.ts'

async function server(t: TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const child = spawn(process.execPath, [new URL('./fixtures/serve.ts', import.meta.url).pathname], {
    env: { PATH: process.env['PATH'], DATABASE_URL: platform.config.databaseUrl.reveal(), SITE_ORIGIN: 'https://legan.test', PORT: '0', FILES_DIR: platform.config.filesDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const closed = once(child, 'close')
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  })
  const lines: Array<Record<string, unknown>> = []
  createInterface({ input: child.stdout }).on('line', text => void lines.push(JSON.parse(text) as Record<string, unknown>))
  const events = () => lines.map(line => String(line['event']))
  const seen = () => JSON.stringify({ events: events().slice(-12), code: child.exitCode, signal: child.signalCode })
  const running = { during: closed, seen }
  const has = (event: string) => lines.some(line => line['event'] === event)
  await waitFor('server.listening', () => has('server.listening'), running)
  const port = Number(lines.find(line => line['event'] === 'server.listening')?.['port'])
  const url = `http://127.0.0.1:${port}/api`
  const request = (path: string, init?: RequestInit) => waitFor(`the response from ${path}`, fetch(url + path, init), { seen })
  const slow = async () => {
    const response = request('/slow')
    const started = waitFor('slow.started', () => has('slow.started'), running)
    await Promise.race([started, response.then(() => started)])
    return { response }
  }
  const stop = () => assert.ok(child.kill('SIGTERM'), seen())
  const exited = async () => {
    const [code] = await waitFor('the server to exit after SIGTERM', closed, { seen })
    assert.equal(code, 0, seen())
  }
  return { platform, lines, events, seen, running, has, request, slow, stop, exited }
}

test('on SIGTERM a request in flight completes, streams end, and the process exits 0', async t => {
  const { events, seen, has, request, slow, stop, exited } = await server(t)
  assert.ok(events().indexOf('mail.unconfigured') < events().indexOf('server.listening'), 'a server without Resend warns at start')
  assert.ok(has('mail.unconfigured'))
  const stream = await request('/stream')
  const reader = stream.body!.getReader()
  const hello = await waitFor('the first stream message', reader.read(), { seen })
  assert.match(new TextDecoder().decode(hello.value), /data: hello/)
  const pending = await slow()
  stop()
  const response = await pending.response
  assert.equal(response.status, 200)
  assert.deepEqual(await waitFor('the slow response body', response.json(), { seen }), { finished: true })
  await waitFor('the stream to end after SIGTERM', async () => (await reader.read()).done, { seen })
  await exited()
  assert.ok(has('server.stopped'))
  assert.ok(!has('server.drain_timeout'))
  await assert.rejects(request('/health'), /fetch failed/, 'no new connections after stop')
})

test('on SIGTERM every answer closes its connection, so a client that keeps polling on one connection cannot hold the stop for the whole drain', async t => {
  const { seen, has, request, slow, stop, exited } = await server(t)
  const ask = async () => {
    const res = await request('/health')
    await waitFor('the health response body', res.arrayBuffer(), { seen })
    return res
  }
  assert.equal((await ask()).status, 200)
  const held = await slow()
  stop()
  const response = await held.response
  await waitFor('the slow response body', response.arrayBuffer(), { seen })
  const answers = [response.headers.get('connection')]
  await waitFor('the server to stop accepting health requests', async () => {
    const answer = await ask().catch((error: unknown) => {
      if (error instanceof TypeError && error.message === 'fetch failed') return null
      throw error
    })
    if (!answer) return true
    answers.push(answer.headers.get('connection'))
    return false
  }, { intervalMs: 300, seen: () => JSON.stringify({ answers, server: seen() }) })
  await exited()
  assert.ok(!has('server.drain_timeout'))
  assert.ok(answers.every(c => c === 'close'), JSON.stringify(answers))
})

test('on the real server a module’s background job runs on its period, a failing one is logged without stopping the server, and both stop at SIGTERM', async t => {
  const { lines, running, request, stop, exited } = await server(t)
  const count = (event: string) => lines.filter(l => l['event'] === event).length
  await waitFor('three runs of each background job', () => count('ticker.tick') >= 3 && count('every.job_failed') >= 3, running)
  assert.equal((await request('/health')).status, 200)
  const failure = lines.find(l => l['event'] === 'every.job_failed')
  assert.equal(failure?.['everyMs'], 50)
  assert.match(JSON.stringify(failure?.['error']), /ticker job failed/)
  stop()
  await exited()
  const stopping = lines.findIndex(l => l['event'] === 'server.stopping')
  assert.ok(stopping > 0)
  assert.equal(lines.slice(stopping).filter(l => l['event'] === 'ticker.tick' || l['event'] === 'every.job_failed').length, 0, 'no job runs after the stop starts')
})

test('on SIGTERM the message in hand is sent, and the next one waits for the next server even while a request still runs', async t => {
  const { platform, lines, running, has, request, slow, stop, exited } = await server(t)
  await request('/messages', { method: 'POST' })
  await waitFor('message.started', () => has('message.started'), running)
  const pending = await slow()
  stop()
  assert.equal((await pending.response).status, 200)
  await exited()
  assert.deepEqual(lines.filter(line => line['event'] === 'message.sent').map(line => line['key']), ['a'])
  const { rows } = await platform.db.query("select key, attempts, delivered_at is not null as delivered from platform_outbox where topic = 'slow.message' order by id")
  assert.deepEqual(rows, [{ key: 'a', attempts: 1, delivered: true }, { key: 'b', attempts: 0, delivered: false }])
})
