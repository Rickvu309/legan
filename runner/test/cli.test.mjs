// The runner as a person runs it: `node runner pair`, `start` and `status` in their own processes.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive } from '../home.mjs'
import { calls } from './fake-agents.mjs'
import { eventually, setup } from './harness.mjs'

const CLI = new URL('../cli.mjs', import.meta.url).pathname

// Starts the CLI with this test's home and fake agents. output() is everything it printed so far.
function cli(env, args) {
  const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => { output += d })
  child.stderr.on('data', d => { output += d })
  const exited = new Promise(ok => child.on('close', code => ok(code)))
  return { child, exited, output: () => output }
}
const envOf = ({ home, commands }) => ({ LEGAN_HOME: home.home, LEGAN_CLAUDE: commands.claude, LEGAN_CODEX: commands.codex })

test('pair trades a code for a device token, keeps it readable only by this user, and never prints it', async t => {
  const ctx = await setup(t)
  const fresh = { ...envOf(ctx), LEGAN_HOME: join(ctx.dir, 'fresh') }
  const code = ctx.backend.pairingCode()
  const run = cli(fresh, ['pair', code, '--server', ctx.backend.url, '--name', 'Quan laptop'])
  assert.equal(await run.exited, 0, run.output())
  const config = JSON.parse(readFileSync(join(ctx.dir, 'fresh/runner.json'), 'utf8'))
  assert.equal(statSync(join(ctx.dir, 'fresh/runner.json')).mode & 0o777, 0o600)
  assert.equal(statSync(join(ctx.dir, 'fresh')).mode & 0o777, 0o700)
  assert.ok(config.token.length > 20)
  assert.ok(!run.output().includes(config.token), 'the token is never printed')
  assert.match(run.output(), /Linked this computer .* as “Quan laptop”/)
  const machine = ctx.backend.machines.get(config.machineId)
  assert.equal(machine.name, 'Quan laptop')
  // A code works once.
  const again = cli({ ...fresh, LEGAN_HOME: join(ctx.dir, 'other') }, ['pair', code, '--server', ctx.backend.url])
  assert.equal(await again.exited, 1)
  assert.match(again.output(), /That pairing code is not valid/)
  // Plain http is only for this computer.
  const remote = cli(fresh, ['pair', code, '--server', 'http://legan.example'])
  assert.equal(await remote.exited, 1)
  assert.match(remote.output(), /only talks to a server over https/)
})

test('status names the usable agents and whether the link works, then that it was revoked', async t => {
  const ctx = await setup(t)
  const ok = cli(envOf(ctx), ['status'])
  assert.equal(await ok.exited, 0, ok.output())
  assert.match(ok.output(), /Claude Code 2\.1\.347: usable/)
  assert.match(ok.output(), /Codex 0\.177\.3: usable/)
  assert.match(ok.output(), /Link: works/)
  ctx.backend.revoke()
  const revoked = cli(envOf(ctx), ['status'])
  assert.equal(await revoked.exited, 2)
  assert.match(revoked.output(), /Link: revoked/)
  assert.ok(!revoked.output().includes(ctx.config.token))
  const missing = cli({ ...envOf(ctx), LEGAN_CODEX: join(ctx.dir, 'no-codex') }, ['status'])
  await missing.exited
  assert.match(missing.output(), /Codex: not installed/)
})

test('a runner killed during a run reports it as runner_restarted on the next start, and never runs it again', async t => {
  const ctx = await setup(t)
  const { backend, dir, home } = ctx
  const first = cli(envOf(ctx), ['start'])
  t.after(() => first.child.kill('SIGKILL'))
  const run = backend.queueRun({ prompt: '[wait]', folder: 'restart-1' })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'started'), 10000, 'started')
  const { pid } = calls(dir)[0]
  await eventually(() => home.readState().runs[run.id]?.pid === pid, 'the agent pid in the state file')
  // A second runner on the same folder is refused while the first one lives.
  const second = cli(envOf(ctx), ['start'])
  assert.equal(await second.exited, 1)
  assert.match(second.output(), /Another runner \(process \d+\) is already working/)
  first.child.kill('SIGKILL')
  await first.exited
  assert.ok(alive(pid), 'the agent outlived its runner')
  const restarted = cli(envOf(ctx), ['start'])
  t.after(() => restarted.child.kill('SIGKILL'))
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.equal(events.at(-1).type, 'failed')
  assert.equal(events.at(-1).reason, 'runner_restarted')
  assert.deepEqual(events.map(e => e.seq), events.map((_, i) => i + 1))
  assert.equal(alive(pid), false, 'the orphaned agent was ended')
  assert.equal(calls(dir).length, 1, 'the run was not started again')
  assert.match(restarted.output(), /runner_restarted/)
})

test('start with a revoked token stops and says so, with exit code 2', async t => {
  const ctx = await setup(t)
  ctx.backend.revoke()
  const run = cli(envOf(ctx), ['start'])
  assert.equal(await run.exited, 2)
  assert.match(run.output(), /no longer linked to Legan/)
  assert.ok(!run.output().includes(ctx.config.token))
})

test('start before pairing says how to pair', async t => {
  const ctx = await setup(t)
  const run = cli({ ...envOf(ctx), LEGAN_HOME: join(ctx.dir, 'unpaired') }, ['start'])
  assert.equal(await run.exited, 1)
  assert.match(run.output(), /not linked to Legan yet\. Run: node runner pair/)
})
