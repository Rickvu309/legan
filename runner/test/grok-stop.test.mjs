import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { waitsForGrok } from '../cli.mjs'
import { grokState } from '../grok-account.mjs'
import { grokWallProblem } from '../grok-wall.mjs'
import { legan } from '../home.mjs'
import { fakeGrok } from './fake-grok.mjs'
import { alive, eventually, sleep, withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Legan doesn’t offer Grok Build on Windows' }

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-stop-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const holds = join(dir, 'holds')
  writeFileSync(holds, '')
  const release = () => rmSync(holds, { force: true })
  t.after(release)
  const grok = fakeGrok(dir, { held: holds })
  mkdirSync(join(dir, 'sign-in'))
  withEnv(t, { GROK_AUTH_PATH: join(dir, 'sign-in', 'auth.json') })
  writeFileSync(process.env.GROK_AUTH_PATH, '{}')
  const models = () => existsSync(grok.calls) ? readFileSync(grok.calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(({ args }) => args[0] === 'models') : []
  return { ...grok, dir, release, models }
}

test('a runner that is stopped goes only after the first step of the check has ended', { skip: UNIX.skip || (await grokWallProblem())?.error }, async t => {
  const g = place(t)
  const server = createServer(async (req, res) => {
    let said = ''
    for await (const part of req) said += part
    if (said.includes('"agentsHeld":["grok"]')) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ commands: [], agents: ['claude', 'codex', 'grok'] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  legan(join(g.dir, 'home')).writeConfig({ server: `http://127.0.0.1:${server.address().port}`, machineId: 'mach_1', name: 'Desk', token: 'made-up-device-token' })
  const none = join(g.dir, 'none')
  const runner = spawn(process.execPath, [new URL('../cli.mjs', import.meta.url).pathname, 'start'], { stdio: 'ignore', env: { ...process.env, LEGAN_HOME: join(g.dir, 'home'), LEGAN_GROK: g.command, LEGAN_CLAUDE: none, LEGAN_CODEX: none, LEGAN_GH: none, LEGAN_TAILSCALE: none } })
  t.after(() => runner.kill('SIGKILL'))
  const over = once(runner, 'close')
  await eventually(() => g.models().length === 1, 'the first step')
  runner.kill('SIGTERM')
  await sleep(1500)
  assert.ok(alive(runner.pid), 'the runner waits')
  g.release()
  assert.equal((await over)[0], 130)
  assert.deepEqual(g.models().map(({ ended }) => !!ended), [false, true])
})

test('an update waits until the first step of the check has ended', UNIX, async t => {
  const g = place(t)
  const { busy } = waitsForGrok({ busy: () => ['run_1 (working)'], close() {} })
  assert.deepEqual(busy(), ['run_1 (working)'])
  const asked = grokState({ command: g.command, scratch: join(g.dir, 'scratch') })
  await eventually(() => g.models().length === 1, 'the first step')
  assert.deepEqual(busy(), ['run_1 (working)', 'the check of the Grok Build sign-in'])
  g.release()
  assert.equal((await asked).state, 'signed_in')
  assert.deepEqual(busy(), ['run_1 (working)'])
})
