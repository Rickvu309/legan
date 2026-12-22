import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runTask } from './drive.mjs'
import { holdLock, openLedger } from './ledger.mjs'
import { stateIn, flush } from './night.mjs'
import { CRITERIA, judgeArtifact } from './rubric.mjs'

const here = import.meta.dirname
const folder = t => {
  const dir = mkdtempSync(join(tmpdir(), 'outcome-night-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const lines = file => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [])
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`)
const node = (code, env = {}) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { cwd: here, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  child.stdout.on('data', d => (out += d))
  child.text = () => out
  child.ended = new Promise(ok => child.on('close', (code, signal) => ok(signal ?? code)))
  return child
}

test('judge calls and their retries never pass the limit, and each attempt is on the ledger', async t => {
  const dir = folder(t)
  const good = JSON.stringify({ criteria: CRITERIA.map(c => ({ id: c.id, score: 4, worst: 'page 1', why: 'page 1' })) })
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!${process.execPath}
const fs = require('node:fs')
if (!process.argv.includes('--max-budget-usd')) fs.appendFileSync('${dir}/uncapped', 'x\\n')
process.stdin.resume().on('end', () => setTimeout(() => {
  fs.appendFileSync('${dir}/calls', '0.5\\n')
  const n = fs.readFileSync('${dir}/calls', 'utf8').trim().split('\\n').length
  console.log(JSON.stringify({ result: n <= 3 ? 'not a verdict' : ${JSON.stringify(good)}, total_cost_usd: 0.5 }))
}, 30))
`, { mode: 0o755 })
  process.env.OUTCOME_JUDGE_CLAUDE = claude
  t.after(() => delete process.env.OUTCOME_JUDGE_CLAUDE)
  const page = join(dir, 'page.png')
  writeFileSync(page, '')
  const judge = ledger => judgeArtifact({ pages: [page], kind: 'report', lang: 'en', task: null, text: 'x', ledger })
  const roomy = openLedger(join(dir, 'roomy.json'), 10)
  await judge(roomy)
  assert.equal(lines(join(dir, 'calls')).length, 6)
  near(roomy.spent(), 3)
  const tight = openLedger(join(dir, 'tight.json'), 2)
  const both = await Promise.allSettled([judge(tight), judge(tight)])
  assert.ok(both.some(r => /spending limit/.test(r.reason?.message)))
  const paid = 0.5 * (lines(join(dir, 'calls')).length - 6)
  assert.ok(paid > 0 && paid <= 2, `paid ${paid}`)
  near(tight.spent(), paid)
  assert.equal(existsSync(join(dir, 'uncapped')), false)
})

test('a question is charged, and the answer runs on what is left', async t => {
  const dir = folder(t)
  const seen = []
  const budget = () => Number(readFileSync(join(dir, 'budget'), 'utf8'))
  const runs = { r1: { id: 'r1', state: 'waiting_input', question: 'Which month?', costUsd: 4 }, r2: { id: 'r2', state: 'done', costUsd: 1, files: [] } }
  const b = {
    mutate: async () => [{ status: 'applied' }],
    record: async kind => ({ data: kind === 'issues' ? { document: 'doc-1' } : { kind: 'document' } }),
    fetch: async () => ({ status: 200, arrayBuffer: async () => new ArrayBuffer(1) }),
    api: { documents: { exportUrl: id => id }, runs: { get: async id => runs[id], start: async () => (seen.push(budget()), runs.r1), answer: async () => (seen.push(budget()), runs.r2) } },
  }
  const task = { id: 'ask', lang: 'en', project: {}, files: async () => [], steps: [{ kind: 'report', title: 'x', message: 'x' }] }
  const ledger = openLedger(join(dir, 'ledger.json'), 15)
  const { steps: [step] } = await runTask({ b, work: dir }, task, { outDir: dir, model: 'm', agent: 'claude', timeoutMs: 1000, ledger })
  assert.ok(step.file, step.problem)
  near(ledger.spent(), 5)
  near(seen[0] - seen[1], 4)
})

test('of several starts at once one gets the lock, and a killed holder frees it', async t => {
  const dir = folder(t)
  const code = `const { holdLock } = await import('${here}/ledger.mjs'); const got = await holdLock(${JSON.stringify(dir)}); console.log(got ? 'held' : 'busy'); if (got) setInterval(() => {}, 1000)`
  const all = Array.from({ length: 6 }, () => node(code))
  t.after(() => all.forEach(c => c.kill('SIGKILL')))
  for (const end = Date.now() + 10_000; all.some(c => !c.text()) && Date.now() < end;) await new Promise(r => setTimeout(r, 20))
  const holders = all.filter(c => c.text().trim() === 'held')
  assert.equal(holders.length, 1)
  assert.equal(all.filter(c => c.text().trim() === 'busy').length, 5)
  assert.equal(await holdLock(dir), null)
  holders[0].kill('SIGKILL')
  await holders[0].ended
  const release = await holdLock(dir)
  assert.ok(release)
  release()
})

const NIGHT = `
const { appendFileSync, existsSync, writeFileSync, readFileSync } = await import('node:fs')
const { runNight, stateIn } = await import('${here}/night.mjs')
const { GROUPS } = await import('${here}/nightly.mjs')
const dir = process.env.DIR, killAt = process.env.KILL_AT
const step = name => { if (name === killAt) process.kill(process.pid, 'SIGKILL') }
const all = ['a', 'b']
await runNight({
  dir, all, commit: 'c1', store: stateIn(dir, () => ({ last: {}, rows: [] })), changed: () => false, ready: async () => true, say: () => {},
  work: async (session, ledger) => {
    const results = []
    for (const id of session.tasks) {
      const file = session.dir + '/' + id
      if (!existsSync(file)) {
        const item = ledger.take('agent', 5)
        appendFileSync(dir + '/paid', id + '\\n')
        step('during ' + id)
        ledger.settle(item, 2)
        writeFileSync(file, '')
      }
      step('after ' + id)
      results.push(id)
    }
    return results
  },
  judge: async (session, results, ledger) => {
    step('judge')
    writeFileSync(dir + '/spent', String(ledger.spent()))
    return { scored: [...results, ...GROUPS.flat()], row: { at: session.at, commit: 'c1', tasks: 'all', difference: null, spent: 0, result: 'dropped' }, notices: [{ id: 'id-1', name: 'drop', body: 'dropped' }] }
  },
  send: async notice => { step('send ' + notice.name); appendFileSync(dir + '/sent', notice.name + '\\n') },
})
`
const night = (dir, killAt = '') => node(NIGHT, { DIR: dir, KILL_AT: killAt }).ended

test('a night killed between steps goes on without paying twice', async t => {
  const dir = folder(t)
  assert.equal(await night(dir, 'after a'), 'SIGKILL')
  assert.equal(await night(dir, 'judge'), 'SIGKILL')
  assert.equal(await night(dir), 0)
  assert.deepEqual(lines(join(dir, 'paid')), ['a', 'b'])
  assert.equal(readdirSync(join(dir, 'runs')).length, 1)
  assert.equal(readFileSync(join(dir, 'spent'), 'utf8'), '4')
})

test('work cut off while it was being paid for is charged in full', async t => {
  const dir = folder(t)
  assert.equal(await night(dir, 'during a'), 'SIGKILL')
  assert.equal(await night(dir), 0)
  assert.equal(readFileSync(join(dir, 'spent'), 'utf8'), '9')
})

test('a drop notice survives a kill before it is sent, even when the next night is skipped', async t => {
  const dir = folder(t)
  assert.equal(await night(dir, 'send drop'), 'SIGKILL')
  assert.deepEqual(lines(join(dir, 'sent')), [])
  assert.equal(await night(dir), 0)
  assert.deepEqual(lines(join(dir, 'sent')), ['drop', 'table'])
  assert.deepEqual(lines(join(dir, 'paid')), ['a', 'b'])
})

test('without a key a comment waits in the outbox until a person deletes the file', async t => {
  const dir = folder(t)
  const store = stateIn(dir)
  store.write({ last: {}, rows: [], notices: [{ id: 'x', name: 'drop', body: 'dropped' }] })
  const go = () => flush({ dir, store, send: null, say: () => {} })
  await go()
  await go()
  assert.equal(readFileSync(join(dir, 'outbox/drop.md'), 'utf8'), 'dropped\n')
  rmSync(join(dir, 'outbox/drop.md'))
  await go()
  assert.deepEqual(store.read().notices, [])
  assert.equal(existsSync(join(dir, 'outbox/drop.md')), false)
})
