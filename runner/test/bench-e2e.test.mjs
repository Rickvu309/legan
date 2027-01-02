import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { E2E_ROWS, scoreE2e } from '../bench/e2e.mjs'
import { timelinePath } from '../bench/timeline.mjs'

const FAKE = join(import.meta.dirname, '..', 'bench', 'fake-agent.mjs')

test('scoreE2e pairs non-delta live events with eventLines and reports line-to-stream median and max', () => {
  const keys = E2E_ROWS.map(([key]) => key)
  assert.ok(keys.includes('lineToStreamP50'))
  assert.ok(keys.includes('lineToStreamMax'))

  const seen = {
    events: [
      { seq: 1, type: 'started' },
      { seq: 2, type: 'step' },
      { seq: 3, type: 'writeDelta' },
      { seq: 4, type: 'stepDone' },
      { seq: 5, type: 'textDelta' },
      { seq: 6, type: 'text' },
      { seq: 7, type: 'done' },
    ],
    stream: new Map([[1, 1050], [2, 2060], [3, 2500], [4, 3600], [5, 4200], [6, 4900], [7, 5100]]),
    screen: new Map([[1, 1060], [2, 2050], [3, 2400], [4, 3040], [5, 4050], [6, 4070], [7, 5050]]),
    state: 'done',
    stateAt: 5100,
  }
  const posts = [
    { at: 1010, seqs: [1] },
    { at: 2015, seqs: [2] },
    { at: 2350, seqs: [3] },
    { at: 3010, seqs: [4] },
    { at: 4020, seqs: [5] },
    { at: 4030, seqs: [6] },
    { at: 5010, seqs: [7] },
  ]
  const eventLines = Object.assign([0, 1, 2, 3], { end: 4 })
  const agent = { start: 900, emitted: [1000, 2000, 3000, 4000, 4950], exitAt: 5000 }
  const result = scoreE2e({
    queuedAt: 500,
    claimAt: 800,
    agent,
    posts,
    seen,
    eventLines,
    expectedFiles: { 'brief.md': 'ok' },
    final: { state: 'done', files: [{ path: 'brief.md' }] },
  })

  assert.equal(result.lineToPostP50, 10)
  assert.equal(result.postToStreamP50, 45)
  assert.equal(result.lineToStreamP50, 60)
  assert.equal(result.lineToStreamMax, 900)
  assert.equal(result.lineToScreenP50, 50)
  assert.equal(result.lineToScreenMax, 70)
  assert.equal(result.events, 7)
  assert.equal(result.eventsExpected, 5)
  assert.equal(result.errors, 0)
  assert.equal(result.work, 1)
})

test('fake-agent answers probe commands without replaying and reads open stream-json input', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-fake-agent-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const log = join(dir, 'agent.json')
  const env = { ...process.env, LEGAN_BENCH_AGENT: 'codex', LEGAN_BENCH_TIMELINE: timelinePath('document'), LEGAN_BENCH_LOG: log, LEGAN_BENCH_SPEED: '100' }

  const run = (args, input = null) => new Promise((ok, no) => {
    const child = execFile(process.execPath, [FAKE, ...args], { cwd: dir, env, timeout: 5000 }, (error, stdout, stderr) => ok({ code: error?.code ?? 0, stdout, stderr }))
    if (input !== null) child.stdin.write(input)
    else child.stdin.end()
    child.on('error', no)
  })

  const models = await run(['debug', 'models'])
  assert.equal(models.code, 0)
  assert.deepEqual(JSON.parse(models.stdout), { models: [] })

  const probeServer = await run(['-c', 'features.plugins=false', 'app-server'])
  assert.notEqual(probeServer.code, 0)

  const openEnv = { ...env, LEGAN_BENCH_AGENT: 'claude' }
  const openRun = await new Promise((ok, no) => {
    const child = execFile(process.execPath, [FAKE, '-p', '--input-format', 'stream-json'], { cwd: dir, env: openEnv, timeout: 10000 }, (error, stdout, stderr) => ok({ code: error?.code ?? 0, stdout, stderr }))
    child.stdin.write('{"type":"user","message":{"role":"user","content":[{"type":"text","text":"hi"}]}}\n')
    child.on('error', no)
  })
  assert.equal(openRun.code, 0)
  const recorded = JSON.parse(readFileSync(log, 'utf8'))
  assert.ok(recorded.emitted.length > 0)
})
