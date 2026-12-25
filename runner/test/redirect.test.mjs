import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { Revoked, Unreachable, createApi } from '../api.mjs'
import { NO_TAILSCALE, setup, WIDE } from './harness.mjs'

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const CODES = [301, 302, 303, 307, 308]

async function otherHost(t) {
  const heard = []
  const server = createServer((req, res) => {
    heard.push(`${req.method} ${req.url}`)
    req.resume()
    res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"code":"device_unauthorized"}}')
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => { server.closeAllConnections(); return new Promise(ok => server.close(ok)) })
  return { heard, url: `http://127.0.0.1:${server.address().port}` }
}

const redirected = (backend, route) => backend.stranger.sent.filter(sent => sent === route).length

function command({ home, commands }, args, env = {}) {
  const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, LEGAN_TAILSCALE: NO_TAILSCALE, LEGAN_HOME: home.home, LEGAN_CLAUDE: commands.claude, LEGAN_CODEX: commands.codex, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
  return { child, output: () => output, exited: new Promise(ok => child.on('close', ok)) }
}

for (const status of CODES) {
  test(`a ${status} counts as not reaching Legan for every request, and nothing goes to the other host`, async t => {
    const { backend, config, dir } = await setup(t)
    const other = await otherHost(t)
    const file = join(dir, 'report.md')
    writeFileSync(file, 'numbers')
    backend.stranger.now = { status, to: other.url, only: /./ }
    const api = createApi(config)
    const requests = {
      pair: () => createApi({ server: config.server }).pair({ code: 'ABCD2345', name: 'x', os: 'y', previousToken: config.token }),
      me: () => api.me(),
      forget: () => api.forget(),
      poll: () => api.poll({ agents: [], running: [] }),
      events: () => api.events('run_1', 'lease', [{ seq: 1, type: 'text', text: 'hi' }]),
      input: () => api.input('run_1', 'fil_1'),
      artifact: () => api.artifact('run_1', 'lease', 'report.md', file, null),
      accounts: () => api.accounts(),
      disconnectAccount: () => api.disconnectAccount('claude'),
      ...Object.fromEntries(Object.entries(api.grants).map(([step, ask]) => [`grants.${step}`, () => ask({ session: 's' })])),
    }
    for (const [name, request] of Object.entries(requests)) {
      await assert.rejects(request, error => {
        assert.ok(error instanceof Unreachable, `${name}: ${error.name} ${error.message}`)
        assert.equal(error.status, status)
        assert.ok(error.message.includes(`${config.server} answered ${status}`), error.message)
        return true
      })
    }
    assert.equal(backend.stranger.sent.length, Object.keys(requests).length)
    assert.deepEqual(other.heard, [])
    backend.stranger.now = null
    assert.equal((await api.me()).machineId, config.machineId)
    backend.revoke()
    await assert.rejects(api.me(), Revoked)
  })

  test(`a run goes on through a stretch of ${status}s and finishes, and a real 401 after it still disconnects`, async t => {
    const { backend, home, start, config } = await setup(t)
    const other = await otherHost(t)
    const { lines, ended } = start({ retryMs: Array(100).fill(100) })
    const run = backend.queueRun({ prompt: '[linger]', folder: 'away-1' })
    await backend.until(() => backend.events(run.id).some(e => e.type === 'started'), WIDE, 'started')
    backend.stranger.now = { status, to: other.url, only: /./ }
    writeFileSync(join(home.tasks, 'away-1/.release'), '')
    for (const route of ['POST /api/runner/poll', 'POST /api/runner/runs/:/events', 'POST /api/runner/runs/:/artifacts']) {
      await backend.until(() => redirected(backend, route) >= 2, WIDE, `${route} to be redirected twice`)
    }
    backend.stranger.now = null
    await backend.settled(run.id)
    assert.equal(run.status, 'done', backend.events(run.id).at(-1).error)
    assert.deepEqual(run.uploads.map(u => u.path), ['late-1.md'])
    assert.deepEqual(backend.events(run.id).map(e => e.seq), backend.events(run.id).map((_, i) => i + 1))
    const { polls } = backend.machines.get(config.machineId)
    await backend.until(() => backend.machines.get(config.machineId).polls > polls, WIDE, 'a poll after the redirects')
    assert.deepEqual(other.heard, [])
    assert.ok(lines.some(line => line.startsWith("Couldn't poll") && line.includes(`answered ${status}`)), lines.join('\n'))
    backend.revoke()
    assert.equal(await ended, 'revoked')
  })
}

test('the background service keeps its key through redirects, takes work again by itself, and stays off only after a real 401', async t => {
  const ctx = await setup(t)
  const { backend, home, config } = ctx
  const other = await otherHost(t)
  backend.stranger.now = { status: 302, to: other.url, only: /./ }
  const service = command(ctx, ['service'])
  t.after(() => service.child.kill('SIGKILL'))
  await backend.until(() => redirected(backend, 'POST /api/runner/poll') >= 2, WIDE, 'two redirected polls')
  const status = command(ctx, ['status'])
  assert.equal(await status.exited, 1)
  assert.match(status.output(), /Couldn't reach Legan just now \(.* answered 302.*The runner keeps trying by itself\./)
  const saved = home.readConfig()
  assert.equal(existsSync(home.disconnected), false)
  assert.equal(saved.token, config.token)
  backend.stranger.now = null
  const run = backend.queueRun({ prompt: 'write a note', folder: 'service-1' })
  await backend.settled(run.id)
  assert.equal(run.status, 'done')
  assert.deepEqual(other.heard, [])
  backend.revoke()
  assert.equal(await service.exited, 0)
  assert.equal(existsSync(home.disconnected), true)
  assert.match(readFileSync(home.log, 'utf8'), /was disconnected in Legan/)
})

test('pairing again through another address of Legan leaves one computer in the list, and the old key goes only to its own address', async t => {
  const ctx = await setup(t)
  const { backend, home, config } = ctx
  const address = backend.url.replace('127.0.0.1', 'localhost')
  const run = command(ctx, ['pair', '--server', address, '--name', 'Again'], { LEGAN_CODE: backend.pairingCode() })
  assert.equal(await run.exited, 0, run.output())
  assert.equal(home.readConfig().server, address)
  assert.deepEqual([...backend.machines.values()].filter(machine => !machine.revoked).map(machine => machine.name), ['Again'])
  assert.equal(backend.machines.get(config.machineId).forgotten, true)
})

test('when the old address cannot be asked, pairing still succeeds and says what to remove', async t => {
  const ctx = await setup(t)
  const { backend, home, config } = ctx
  const other = await otherHost(t)
  backend.stranger.now = { status: 302, to: other.url, only: /^DELETE/ }
  const run = command(ctx, ['pair', '--server', backend.url.replace('127.0.0.1', 'localhost'), '--name', 'Again'], { LEGAN_CODE: backend.pairingCode() })
  assert.equal(await run.exited, 0, run.output())
  assert.match(run.output(), /Connected this computer to .* as “Again”/)
  assert.match(run.output(), /may still be listed twice.*answered 302.*Remove the old one in Legan \(Router\)/)
  assert.notEqual(home.readConfig().token, config.token)
  assert.deepEqual(other.heard, [])
})
