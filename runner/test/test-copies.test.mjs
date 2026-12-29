import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { UNIX, builder } from './builder.mjs'
import { commit, ownFacts, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

const RUN_ID = `run_${'0'.repeat(25)}1`
const COPY = ['code', 'git', 'home', 'tmp']
const TESTS = { action: 'test', testRun: 'run1', cases: ['c1'], title: undefined, from: undefined }
const at = name => JSON.stringify(new URL(`../${name}`, import.meta.url).href)
const RUNNER = `
const { createApi } = await import(${at('api.mjs')})
const { legan } = await import(${at('home.mjs')})
const { createRunner } = await import(${at('runner.mjs')})
const { tailnetOf } = await import(${at('tailscale.mjs')})
const { home, config, commands, tailscale } = JSON.parse(process.env.MADE_UP)
const contained = (command, { folder, env }) => ({ file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...process.env, ...env } })
const sandbox = { problem: async () => null, codexProblem: async () => null, contained }
await createRunner({ home: legan(home), api: createApi({ ...config, log() {} }), commands, log() {}, killGraceMs: 500, heartbeatMs: 300, network: tailnetOf('https://legan.example', tailscale), sandbox }).run()
`

async function killed(t, { prompt, work = () => ({}), ...options }) {
  const b = await builder(t, options)
  await b.runner.close()
  const own = spawn(process.execPath, ['--input-type=module', '-e', RUNNER], { stdio: 'ignore', env: { ...process.env, MADE_UP: JSON.stringify({ home: b.home.home, config: b.config, commands: b.commands, tailscale: join(b.dir, 'no-tailscale') }) } })
  const ended = new Promise(ok => own.once('exit', ok))
  t.after(() => own.kill('SIGKILL'))
  const begun = join(b.home.home, 'begun')
  const task = b.order(prompt(begun), await work(b), { id: RUN_ID })
  await eventually(() => existsSync(begun), 'the work to begin')
  const [folder] = readdirSync(b.home.work).filter(name => /^(?:run_|order-)/.test(name))
  const pid = Number(readFileSync(begun, 'utf8'))
  own.kill('SIGKILL')
  await ended
  await eventually(() => { try { process.kill(pid, 0) } catch { return true } }, 'the work to end with its runner')
  const dir = join(b.home.work, folder)
  return { ...b, task, dir, copy: () => existsSync(dir) ? COPY.filter(name => existsSync(join(dir, name))) : [] }
}

const waits = begun => `fs.writeFileSync('left.txt', 'x'); fs.writeFileSync(${JSON.stringify(`${begun}.new`)}, String(process.pid)); fs.renameSync(${JSON.stringify(`${begun}.new`)}, ${JSON.stringify(begun)}); wait()`
const testing = async b => {
  const tested = commit(b.folder, { 'src/sum.js': 'export const sum = (a, b) => a + b\n' }, 'The attempt')
  run(b.folder, 'branch', 'legan/wo-1-attempt-1')
  return { ...TESTS, commit: tested }
}

for (const install of [undefined, 'mkdir -p deps']) test(`[expected red] a test job whose runner was killed leaves no copy after the next start (${install ? 'with' : 'without'} an install command)`, UNIX, async t => {
  const b = await killed(t, { install, prompt: waits, work: testing })
  assert.deepEqual(b.copy(), COPY)
  const before = ownFacts(b.home.readRepos()[0].path)
  b.start()
  assert.equal((await b.last(b.task)).reason, 'runner_restarted')
  assert.deepEqual(ownFacts(b.home.readRepos()[0].path), before, 'the repository of the person stays as it was')
  assert.deepEqual(b.copy(), [])
})

test('a build keeps its copy after a restart', UNIX, async t => {
  const b = await killed(t, { prompt: waits })
  b.start()
  assert.equal((await b.last(b.task)).reason, 'runner_restarted')
  assert.deepEqual(b.copy(), COPY)
  assert.equal(readFileSync(join(b.dir, 'code/left.txt'), 'utf8'), 'x')
})
