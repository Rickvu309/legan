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
