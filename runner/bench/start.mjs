import { execFileSync, fork } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'

const { values } = parseArgs({
  options: {
    repo: { type: 'string' }, scratch: { type: 'string' }, runs: { type: 'string', default: '5' }, runner: { type: 'string', multiple: true, default: [resolve(import.meta.dirname, '..')] },
    check: { type: 'string', multiple: true, default: [] }, install: { type: 'string' }, timeline: { type: 'boolean' }, again: { type: 'boolean' },
  },
})
if (!values.repo || !values.scratch) throw new Error('Usage: node runner/bench/start.mjs --repo <clone> --scratch <folder outside /tmp> [--runs 5] [--runner <runner folder>]... [--check <command>] [--install <command>] [--again] [--timeline]')

const median = all => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]
const now = () => performance.timeOrigin + performance.now()

async function side(folder) {
  const load = name => import(pathToFileURL(join(folder, name)).href)
  const [{ fakeBackend }, { createApi }, { legan }, { repo }] = await Promise.all(['test/fake-backend.mjs', 'api.mjs', 'home.mjs', 'repos.mjs'].map(load))
  const dir = mkdtempSync(join(resolve(values.scratch), 'start-'))
  const started = join(dir, 'agent-started')
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log('{"loggedIn":true}'); process.exit(0) }
fs.appendFileSync(${JSON.stringify(started)}, performance.timeOrigin + performance.now() + '\\n')
const out = m => console.log(JSON.stringify(m))
process.stdin.resume().on('end', () => {
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' })
  fs.appendFileSync('README.md', '\\nbench\\n')
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', total_cost_usd: 0, modelUsage: {} })
})
`)
  chmodSync(claude, 0o755)
  const backend = await fakeBackend({ holdMs: 25000 })
  const home = legan(join(dir, 'home'))
  const api = createApi({ server: backend.url })
  const { token, machineId } = await api.pair({ code: backend.pairingCode(), name: 'bench', os: 'Linux' })
  home.writeConfig({ server: api.origin, machineId, name: 'bench', token })
  const said = []
  const added = await repo(home, ['add', resolve(values.repo), ...(values.install ? ['--install', values.install] : []), ...values.check.flatMap(command => ['--check', command])], line => said.push(line))
  if (added !== 0) throw new Error(said.join('\n'))
  const [{ key }] = home.readRepos()
  const spawns = join(dir, 'spawns.jsonl')
  writeFileSync(spawns, '')
  const child = fork(join(import.meta.dirname, 'runner-child.mjs'), [folder, join(dir, 'home'), claude, join(dir, 'no-codex')], {
    execArgv: ['--import', join(import.meta.dirname, 'trace-spawns.mjs')],
    env: { ...process.env, LEGAN_HOME: join(dir, 'home'), LEGAN_BENCH_SPAWNS: spawns },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  await new Promise(ok => child.once('message', ok))
  const results = []

  async function build(n) {
    const clockSkew = Date.now() - now()
    const press = now()
    const run = backend.queueRun({ folder: `wo-bench-${n}`, prompt: 'Add a line.', model: 'haiku', work: { action: 'build', order: values.again ? 'wo_bench' : `wo_bench_${n}`, key: values.again ? 'WO-900' : `WO-${900 + n}`, attempt: values.again ? n : 1, title: 'Bench', repository: key, from: null, account: 'acc_1', proxy: null } })
    await backend.settled(run.id, 180_000)
    const events = backend.log.filter(entry => entry.route === 'event' && entry.runId === run.id)
    const full = backend.events(run.id)
    const at = seq => events.find(entry => entry.seq === seq).at - clockSkew - press
    const end = full.at(-1)
    if (end.type !== 'done') throw new Error(`Build ${n} of ${folder} ended ${end.type}: ${end.error}`)
    const label = name => full.find(event => event.type === 'step' && event.label?.startsWith(name))
    const doneOf = name => full.find(event => event.type === 'stepDone' && event.label?.startsWith(name))
    results.push({
      'first step on the server': at(label('Getting').seq),
      'repository ready': at(doneOf('Getting').seq),
      'agent spawned': Number(readFileSync(started, 'utf8').trim().split('\n').at(-1)) - press,
      'build done': at(end.seq),
    })
    if (values.timeline && n === Number(values.runs)) {
      for (const line of readFileSync(spawns, 'utf8').trim().split('\n').map(JSON.parse).filter(entry => entry.from >= press - 5).sort((a, b) => a.from - b.from)) console.log(`${(line.from - press).toFixed(0).padStart(6)} ${(line.to - line.from).toFixed(0).padStart(5)} ms  ${line.command}`)
      for (const event of full) console.log(`event ${at(event.seq).toFixed(0).padStart(6)}  ${event.type} ${event.label ?? ''}`)
    }
  }

  async function close() {
    child.send({ type: 'close' })
    await new Promise(ok => child.once('exit', ok))
    await backend.close()
    try { execFileSync('chmod', ['-R', 'u+rwX', dir]) } catch {}
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }

  return { folder, results, build, close }
}

const buildRefs = () => execFileSync('git', ['-C', resolve(values.repo), 'for-each-ref', '--format=%(refname)', 'refs/heads/legan/', 'refs/legan/'], { encoding: 'utf8' }).split('\n').filter(Boolean)
const alreadyThere = new Set(buildRefs())
mkdirSync(values.scratch, { recursive: true })
const sides = []
for (const folder of values.runner) sides.push(await side(resolve(folder)))
await sleep(4000)
try {
  for (let n = 1; n <= Number(values.runs); n++) {
    for (const one of sides) {
      await one.build(n)
      await sleep(1500)
    }
  }
} finally {
  for (const one of sides) await one.close()
  for (const ref of buildRefs().filter(ref => !alreadyThere.has(ref))) execFileSync('git', ['-C', resolve(values.repo), 'update-ref', '-d', ref])
}
console.log(`\n${values.runs} builds a side, load ${loadavg().map(n => n.toFixed(1)).join(' ')}. ms from the press: median (range)`)
for (const { folder, results } of sides) {
  console.log(folder)
  for (const name of Object.keys(results[0])) {
    const all = results.map(result => result[name])
    console.log(`  ${name.padEnd(26)} ${median(all).toFixed(0).padStart(6)}  (${Math.min(...all).toFixed(0)}-${Math.max(...all).toFixed(0)})`)
  }
}
process.exit(0)
