import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { migrate } from './platform/index.ts'
import { testPlatform, waitFor, type TestPlatform } from './platform/testing/index.ts'

const VERSION = 'fedcba9876543210fedcba9876543210fedcba98'

async function main(t: TestContext, { preload, settings, prepare }: { preload?: string; settings?: Record<string, string>; prepare?: (platform: TestPlatform) => Promise<void> } = {}) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await prepare?.(platform)
  const args = preload ? ['--import', 'data:text/javascript,' + encodeURIComponent(preload)] : []
  const child = spawn(process.execPath, [...args, new URL('./main.ts', import.meta.url).pathname], {
    env: { PATH: process.env['PATH'], DATABASE_URL: platform.config.databaseUrl.reveal(), SITE_ORIGIN: 'https://legan.test', PORT: '0', FILES_DIR: platform.config.filesDir, LEGAN_VERSION: VERSION, ...settings },
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const closed = once(child, 'close')
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  })
  const lines: Array<Record<string, unknown>> = []
  createInterface({ input: child.stdout }).on('line', text => void lines.push(JSON.parse(text) as Record<string, unknown>))
  const listening = () => lines.find(line => line['event'] === 'server.listening')
  const ready = async () => {
    await waitFor('main to listen', () => Boolean(listening()), { during: closed, seen: () => JSON.stringify(lines) })
    return Number(listening()?.['port'])
  }
  const ended = async (reason: string, code: number) => {
    const [actual] = await waitFor('main to exit', closed, { timeoutMs: 45_000 })
    assert.equal(actual, code)
    const ends = lines.filter(line => ['server.stopped', 'server.exited'].includes(String(line['event'])))
    assert.deepEqual(ends.map(line => [line['reason'], line['exitStatus']]), [[reason, code]])
    const end = ends[0]!
    assert.equal(end['event'], code === 0 ? 'server.stopped' : 'server.exited')
    assert.ok(Number(end['uptimeMs']) > 0)
    if (code === 1) assert.deepEqual(Object.keys(end['error'] as object).toSorted(), ['message', 'name', 'stack'])
    assert.doesNotMatch(JSON.stringify(end), /private-value|an@khachhang/)
    return end
  }
  return { child, lines, ready, ended }
}

test('main migrates, binds every address, serves health with its version, and stops cleanly on SIGTERM', async t => {
  const { child, lines, ready, ended } = await main(t)
  const port = await ready()
  const response = await fetch(`http://127.0.0.1:${port}/api/health`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, version: VERSION, db: 'ok' })
  assert.match(response.headers.get('x-request-id') ?? '', /^req_/)
  const listening = lines.find(line => line['event'] === 'server.listening')
  assert.equal(listening?.['host'], '0.0.0.0')
  assert.equal(listening?.['version'], VERSION)
  const migrated = lines.find(line => line['event'] === 'server.migrated')
  assert.ok((migrated?.['applied'] as string[] | undefined)?.includes('platform/001_outbox.sql'))

  child.kill('SIGTERM')
  assert.equal((await ended('SIGTERM', 0))['drainTimeout'], false)
})

test('SIGINT leaves one clean stop line', async t => {
  const { child, ready, ended } = await main(t)
  await ready()
  child.kill('SIGINT')
  await ended('SIGINT', 0)
})

test('a stop signal that comes with the listening line leaves one clean stop line', async t => {
  const preload = `const write = process.stdout.write; process.stdout.write = function (text, ...rest) { const done = write.call(this, text, ...rest); if (String(text).includes('server.listening')) process.kill(process.pid, 'SIGINT'); return done }`
  const { ended } = await main(t, { preload })
  await ended('SIGINT', 0)
})

for (const [reason, action, code] of [
  ['uncaught', "throw new TypeError('an@khachhang.vn')", 1],
  ['rejection', "Promise.reject(new Error('private-value'))", 1],
  ['exit', 'process.stdout.cork(); process.exit(7)', 7],
] as const) {
  test(`main records ${reason} once and exits with code ${code}`, async t => {
    const { child, ready, ended } = await main(t, { preload: `process.once('SIGUSR2', () => { ${action} })` })
    await ready()
    child.kill('SIGUSR2')
    await ended(reason, code)
  })
}

test('an occupied port leaves one start failure with EADDRINUSE and exit code 1', async t => {
  const server = createServer()
  t.after(() => { server.close() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const { ended } = await main(t, { settings: { HOST: address.address, PORT: String(address.port) } })
  const end = await ended('start_failed', 1)
  assert.match(JSON.stringify(end['error']), /Server error EADDRINUSE/)
})

test('an invalid configuration leaves one start failure and exit code 1', async t => {
  const { ended } = await main(t, { settings: { PORT: 'private-value' } })
  const end = await ended('start_failed', 1)
  assert.match(JSON.stringify(end['error']), /Invalid environment/)
})

test('an unavailable database leaves one start failure and exit code 1', async t => {
  const { ended } = await main(t, { settings: { DATABASE_URL: 'postgres://legan:private-value@127.0.0.1:1/legan' } })
  const end = await ended('start_failed', 1)
  assert.match(JSON.stringify(end['error']), /Connection refused/)
})

test('a changed migration leaves one start failure and exit code 1', async t => {
  const { ended } = await main(t, {
    async prepare(platform) {
      await platform.files.put('001_identity.sql', Buffer.from('select 1'))
      await migrate(platform.db, [{ name: 'identity', migrations: pathToFileURL(platform.config.filesDir + '/') }])
    },
  })
  const end = await ended('start_failed', 1)
  assert.match(JSON.stringify(end['error']), /Migration failed/)
})

for (const [reason, close, code] of [
  ['stop_failed', "throw new Error('private-value')", 1],
  ['uncaught', "setImmediate(() => { throw new Error('private-value') })", 1],
  ['SIGTERM', '', 0],
] as const) {
  test(`main records ${reason} once when closing ${code ? 'raises an error' : 'exceeds the drain time'}`, async t => {
    const { child, lines, ready, ended } = await main(t, { preload: `import { Server } from 'node:http'; Server.prototype.close = function () { ${close} }` })
    await ready()
    child.kill('SIGTERM')
    const end = await ended(reason, code)
    assert.equal(end['drainTimeout'], code === 0)
    assert.equal(lines.some(line => line['event'] === 'server.drain_timeout'), code === 0)
    assert.equal(lines.some(line => line['event'] === 'server.stop_failed'), reason === 'stop_failed')
  })
}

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
