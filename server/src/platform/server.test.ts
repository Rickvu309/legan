import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { testPlatform } from './testing/index.ts'

test('on SIGTERM a request in flight completes, streams end, and the process exits 0', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const child = spawn(process.execPath, [new URL('./fixtures/serve.ts', import.meta.url).pathname], {
    env: { PATH: process.env['PATH'], DATABASE_URL: platform.config.databaseUrl.reveal(), SITE_ORIGIN: 'https://legan.test', PORT: '0', FILES_DIR: platform.config.filesDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill('SIGKILL'))
  const events: string[] = []
  const waiters = new Map<string, () => void>()
  let port = 0
  createInterface({ input: child.stdout }).on('line', text => {
    const line = JSON.parse(text) as Record<string, unknown>
    const event = String(line['event'])
    events.push(event)
    if (event === 'server.listening') port = Number(line['port'])
    waiters.get(event)?.()
  })
  const seen = (event: string) => (events.includes(event) ? Promise.resolve() : new Promise<void>(resolve => waiters.set(event, resolve)))

  await seen('server.listening')
  assert.ok(events.indexOf('mail.unconfigured') < events.indexOf('server.listening'), 'a server without Resend warns at start')
  assert.ok(events.includes('mail.unconfigured'))
  const stream = await fetch(`http://127.0.0.1:${port}/api/stream`)
  const reader = stream.body!.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value), /data: hello/)
  const slow = fetch(`http://127.0.0.1:${port}/api/slow`)
  await seen('slow.started')

  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  const response = await slow
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { finished: true })
  let ended = false
  while (!ended) ended = (await reader.read()).done
  const [code] = (await exited) as [number | null]
  assert.equal(code, 0)
  assert.ok(events.includes('server.stopped'))
  assert.ok(!events.includes('server.drain_timeout'))
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`), 'no new connections after stop')
})

test('on SIGTERM every answer closes its connection, so a client that keeps polling on one connection cannot hold the stop for the whole drain', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const child = spawn(process.execPath, [new URL('./fixtures/serve.ts', import.meta.url).pathname], {
    env: { PATH: process.env['PATH'], DATABASE_URL: platform.config.databaseUrl.reveal(), SITE_ORIGIN: 'https://legan.test', PORT: '0', FILES_DIR: platform.config.filesDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill('SIGKILL'))
  const events: string[] = []
  const waiters = new Map<string, () => void>()
  let port = 0
  createInterface({ input: child.stdout }).on('line', text => {
    const line = JSON.parse(text) as Record<string, unknown>
    const event = String(line['event'])
    events.push(event)
    if (event === 'server.listening') port = Number(line['port'])
    waiters.get(event)?.()
  })
  const seen = (event: string) => (events.includes(event) ? Promise.resolve() : new Promise<void>(resolve => waiters.set(event, resolve)))
  await seen('server.listening')
  const ask = async (path = '/api/health') => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`)
    await res.arrayBuffer()
    return { status: res.status, connection: res.headers.get('connection') ?? undefined }
  }
  assert.equal((await ask()).status, 200)
  const exited = once(child, 'exit')
  const held = ask('/api/slow')
  await seen('slow.started')
  child.kill('SIGTERM')
  const answers: Array<string | undefined> = [(await held).connection]
  for (;;) {
    const answer = await ask().catch(() => null)
    if (!answer) break
    answers.push(answer.connection)
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  const [code] = (await exited) as [number | null]
  assert.equal(code, 0)
  assert.ok(!events.includes('server.drain_timeout'))
  assert.ok(answers.every(c => c === 'close'), JSON.stringify(answers))
})

test('on the real server a module’s background job runs on its period, a failing one is logged without stopping the server, and both stop at SIGTERM', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const child = spawn(process.execPath, [new URL('./fixtures/serve.ts', import.meta.url).pathname], {
    env: { PATH: process.env['PATH'], DATABASE_URL: platform.config.databaseUrl.reveal(), SITE_ORIGIN: 'https://legan.test', PORT: '0', FILES_DIR: platform.config.filesDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill('SIGKILL'))
  const lines: Array<Record<string, unknown>> = []
  let port = 0
  const waiting: Array<() => void> = []
  createInterface({ input: child.stdout }).on('line', text => {
    const line = JSON.parse(text) as Record<string, unknown>
    lines.push(line)
    if (line['event'] === 'server.listening') port = Number(line['port'])
    for (const wake of waiting.splice(0)) wake()
  })
  const count = (event: string) => lines.filter(l => l['event'] === event).length
  const until = async (check: () => boolean, label: string) => {
    const deadline = Date.now() + 5000
    while (!check()) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`)
      await new Promise<void>(resolve => {
        waiting.push(resolve)
        setTimeout(resolve, 100)
      })
    }
  }

  await until(() => port > 0 && count('ticker.tick') >= 3 && count('every.job_failed') >= 3, 'three runs of each background job')
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200)
  const failure = lines.find(l => l['event'] === 'every.job_failed')
  assert.equal(failure?.['everyMs'], 50)
  assert.match(JSON.stringify(failure?.['error']), /ticker job failed/)

  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  const [code] = (await exited) as [number | null]
  assert.equal(code, 0)
  const stopping = lines.findIndex(l => l['event'] === 'server.stopping')
  assert.ok(stopping > 0)
  assert.equal(lines.slice(stopping).filter(l => l['event'] === 'ticker.tick' || l['event'] === 'every.job_failed').length, 0, 'no job runs after the stop starts')
})

test('on SIGTERM the message in hand is sent, and the next one waits for the next server even while a request still runs', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const child = spawn(process.execPath, [new URL('./fixtures/serve.ts', import.meta.url).pathname], {
    env: { PATH: process.env['PATH'], DATABASE_URL: platform.config.databaseUrl.reveal(), SITE_ORIGIN: 'https://legan.test', PORT: '0', FILES_DIR: platform.config.filesDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill('SIGKILL'))
  const lines: Array<Record<string, unknown>> = []
  const reader = createInterface({ input: child.stdout })
  const seen = async (event: string) => {
    for (;;) {
      const found = lines.find(line => line['event'] === event)
      if (found) return found
      await once(reader, 'line')
    }
  }
  reader.on('line', text => void lines.push(JSON.parse(text) as Record<string, unknown>))
  const { port } = await seen('server.listening')
  await fetch(`http://127.0.0.1:${String(port)}/api/messages`, { method: 'POST' })
  await seen('message.started')
  const slow = fetch(`http://127.0.0.1:${String(port)}/api/slow`)
  await seen('slow.started')
  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  assert.equal((await slow).status, 200)
  const [code] = (await exited) as [number | null]
  assert.equal(code, 0)
  assert.deepEqual(lines.filter(line => line['event'] === 'message.sent').map(line => line['key']), ['a'])
  const { rows } = await platform.db.query("select key, attempts, delivered_at is not null as delivered from platform_outbox where topic = 'slow.message' order by id")
  assert.deepEqual(rows, [{ key: 'a', attempts: 1, delivered: true }, { key: 'b', attempts: 0, delivered: false }])
})
