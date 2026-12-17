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
  let port = 0
  const listening = new Promise<void>(resolve => {
    createInterface({ input: child.stdout }).on('line', text => {
      const line = JSON.parse(text) as Record<string, unknown>
      events.push(String(line['event']))
      if (line['event'] === 'server.listening') {
        port = Number(line['port'])
        resolve()
      }
    })
  })
  await listening
  const ask = async (path = '/api/health') => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`)
    await res.arrayBuffer()
    return { status: res.status, connection: res.headers.get('connection') ?? undefined }
  }
  assert.equal((await ask()).status, 200)
  const exited = once(child, 'exit')
  const held = ask('/api/slow')
  await new Promise(resolve => setTimeout(resolve, 200))
  const started = Date.now()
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
  assert.ok(Date.now() - started < 5000, `stopping took ${Date.now() - started} ms`)
  assert.ok(!events.includes('server.drain_timeout'))
  assert.ok(answers.every(c => c === 'close'), JSON.stringify(answers))
})
