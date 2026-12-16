import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { testPlatform } from './platform/testing/index.ts'

const VERSION = 'fedcba9876543210fedcba9876543210fedcba98'

test('main migrates, binds every address, serves health with its version, and stops cleanly on SIGTERM', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const child = spawn(process.execPath, [new URL('./main.ts', import.meta.url).pathname], {
    env: { PATH: process.env['PATH'], DATABASE_URL: platform.config.databaseUrl.reveal(), SITE_ORIGIN: 'https://legan.test', PORT: '0', FILES_DIR: platform.config.filesDir, LEGAN_VERSION: VERSION },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill('SIGKILL'))
  const lines: Array<Record<string, unknown>> = []
  const port = await new Promise<number>((resolve, reject) => {
    child.once('exit', code => reject(new Error(`main exited with ${code}`)))
    createInterface({ input: child.stdout }).on('line', text => {
      const line = JSON.parse(text) as Record<string, unknown>
      lines.push(line)
      if (line['event'] === 'server.listening') resolve(Number(line['port']))
    })
  })

  const response = await fetch(`http://127.0.0.1:${port}/api/health`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, version: VERSION, db: 'ok' })
  assert.match(response.headers.get('x-request-id') ?? '', /^req_/)
  const listening = lines.find(line => line['event'] === 'server.listening')
  assert.equal(listening?.['host'], '0.0.0.0')
  assert.equal(listening?.['version'], VERSION)
  const migrated = lines.find(line => line['event'] === 'server.migrated')
  assert.ok((migrated?.['applied'] as string[] | undefined)?.includes('platform/001_outbox.sql'))

  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  const [code] = (await exited) as [number | null]
  assert.equal(code, 0)
  assert.ok(lines.some(line => line['event'] === 'server.stopped'))
})

const env = (url: string) => ({ PATH: process.env['PATH'], DATABASE_URL: url, SITE_ORIGIN: 'https://legan.test' })

test('migrate.ts applies pending migrations and exits 0, or exits 1 when it cannot', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const entry = new URL('./migrate.ts', import.meta.url).pathname

  const { stdout } = await promisify(execFile)(process.execPath, [entry], { env: env(platform.config.databaseUrl.reveal()) })
  const done = JSON.parse(stdout.trim().split('\n').at(-1) ?? '') as { event: string; applied: string[] }
  assert.equal(done.event, 'migrate.done')
  assert.ok(done.applied.includes('platform/001_outbox.sql'))

  const failed = spawn(process.execPath, [entry], { env: env('postgres://legan:legan@127.0.0.1:1/legan'), stdio: 'ignore' })
  const [code] = (await once(failed, 'exit')) as [number | null]
  assert.equal(code, 1)
})
