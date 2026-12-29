import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkEvidence, scanText } from './evidence-check.mjs'
import { startEvidence } from './evidence.mjs'
import { newestRun, redact, stackStory, tail, whyNotUp } from './stack-story.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'legan-stack-story-test-'))
test.after(() => rmSync(scratch, { recursive: true, force: true }))

const SESSION = 'Zq3xT9vB2kLmN8pQ4rS7uW1yA5cE0gH6jK2nP9sV3xD'
const DEVICE = 'lgn_Rt5yU8iO1pA4sD7fG0hJ3kL6zX9cV2bN5mQ8wE1rT'
const LEASE = 'lease_Hb4nM7qW0eR3tY6uI9oP2aS5dF8gJ1kL4zX7cV0bN3m'
const BOT = '7123456789:AAHk3m9Zx-Qw2Er5Ty8Ui1Op4As7Df0Gh3J'
const RESEND = 're_AbC123dEf_456GhIjKlMnOpQrSt'
const HOOK = 'k3J9xQ2mW7pL5vR8'
const PAIR = 'K7MQ3XRT'
const SECRETS = [SESSION, DEVICE, LEASE, BOT, RESEND, HOOK, '904417', 'jane.doe@gmail.com', 'Wx7yZ1aB', PAIR, 'K7MQ-3XRT', DEVICE.slice(4)]

const serverLog = [
  JSON.stringify({ time: '2026-12-19T10:00:00.120Z', level: 'info', event: 'http.request', method: 'POST', path: '/api/runner/poll', status: 200, ms: 25003 }),
  JSON.stringify({ time: '2026-12-19T10:00:01.000Z', level: 'info', event: 'http.request', method: 'POST', path: `/api/channels/telegram/hook/${HOOK}`, status: 200, ms: 4 }),
  `{"time":"2026-12-19T10:00:01.100Z","level":"warn","event":"debug.dump","headers":{"cookie":"__Host-legan_session=${SESSION}","authorization":"Bearer ${DEVICE}"}}`,
  `{"time":"2026-12-19T10:00:01.200Z","level":"info","event":"runs.claimed","leaseToken":"${LEASE}","run":{"leaseToken":"${LEASE}"}}`,
  `{"time":"2026-12-19T10:00:01.300Z","level":"info","event":"mail.sent","to":"jane.doe@gmail.com","subject":"Your Legan code is 904417"}`,
  `{"time":"2026-12-19T10:00:01.400Z","level":"error","event":"telegram.failed","url":"https://api.telegram.org/bot${BOT}/sendMessage","key":"${RESEND}"}`,
  `Set-Cookie: __Host-legan_session=${SESSION}; Path=/; HttpOnly`,
  `raw token ${SESSION} and code 904417 in one line`,
  `{"time":"2026-12-19T10:00:01.450Z","level":"info","event":"machines.paired","install":"curl -fsSL http://127.0.0.1:4321/install.sh | LEGAN_CODE=${PAIR} bash","device":"${DEVICE}"}`,
  `$env:LEGAN_CODE='K7MQ-3XRT'; irm http://127.0.0.1:4321/install.ps1 | iex`,
  `{"time":"2026-12-19T10:00:01.500Z","level":"info","event":"identity.signed_in","pairCode":"Wx7yZ1aB","owner":"owner-a3ef72f2@verify-legan.test"}`,
]

const runnerLog = [
  '10:00:00 Legan runner 0.1.0 starting.',
  '10:00:00 Polling http://127.0.0.1:4321 for work.',
  `10:00:02 run run_01: claimed for Claude Code in tasks/s-abc with lease ${LEASE}`,
  '10:00:02 run run_01: claimed → preparing',
  `10:00:02 token=${DEVICE}`,
  `10:00:02 started: node runner/cli.mjs pair ${PAIR} --server http://127.0.0.1:4321`,
  `10:00:02 device ${DEVICE} lease ${LEASE}`,
  '10:00:03 run run_01: preparing → running',
]

function stack(name) {
  const work = join(scratch, name)
  mkdirSync(work, { recursive: true })
  writeFileSync(join(work, 'server.log'), serverLog.join('\n') + '\n')
  writeFileSync(join(work, 'runner.log'), runnerLog.join('\n') + '\n')
  writeFileSync(join(work, 'agent-calls.jsonl'), [
    JSON.stringify({ pid: 41, cwd: '/tmp/x/tasks/s-abc', at: '2026-12-19T10:00:03.010Z', model: null, resume: null, marker: 'slow', prompt: `secret ${SESSION}`, token: DEVICE, lease: LEASE, env: `LEGAN_CODE=${PAIR}` }),
    'not json',
  ].join('\n') + '\n')
  return work
}

const leaks = text => SECRETS.filter(secret => text.includes(secret))

test('the stack story keeps the log lines in order and strips every token, cookie, code and address', () => {
  const story = stackStory(stack('plain'))
  const all = [...story.server, ...story.runner, ...story.agents].join('\n')
  assert.deepEqual(leaks(all), [])
  assert.deepEqual(scanText(all), [])
  assert.equal(story.server.length, serverLog.length)
  assert.match(story.server[0], /"path":"\/api\/runner\/poll","status":200,"ms":25003/)
  assert.match(story.server[1], /\/hook\/:id"/)
  assert.match(story.server[3], /"leaseToken":"\[hidden\]"/)
  assert.match(story.server[8], /LEGAN_CODE=\[hidden\] bash/)
  assert.match(story.server[9], /LEGAN_CODE='\[hidden\]'/)
  assert.match(story.server[10], /owner-a3ef72f2@verify-legan\.test/)
  assert.match(story.runner.join('\n'), /pair \[hidden\] --server/)
  assert.deepEqual(story.runner.filter(line => /→/.test(line)), ['10:00:02 run run_01: claimed → preparing', '10:00:03 run run_01: preparing → running'])
  assert.deepEqual(story.agents, ['{"at":"2026-12-19T10:00:03.010Z","pid":41,"marker":"slow"}'])
})

test('a line the strip cannot clean is withheld whole, never written', () => {
  const line = redact('Sign-in code: 482913')
  assert.equal(line.includes('482913'), false)
  assert.match(line, /^\[line withheld: it held a six-digit code/)
})

test('the tail is the last lines only, cut long, and starts on a whole line', () => {
  const file = join(scratch, 'long.log')
  writeFileSync(file, Array.from({ length: 50 }, (_, i) => `line ${i} ${'x'.repeat(i === 49 ? 900 : 5)}`).join('\n') + '\n')
  const lines = tail(file, 3)
  assert.deepEqual(lines.slice(0, 2), ['line 47 xxxxx', 'line 48 xxxxx'])
  assert.match(lines[2], /^line 49 x+ \[cut\]$/)
  assert.ok(lines[2].length < 620)
  assert.deepEqual(tail(join(scratch, 'none.log'), 3), [])
})

test('the newest run keeps only its state and times', () => {
  const run = newestRun([
    { collection: 'agentRuns', id: 'run_old', data: { state: 'done', createdAt: '2026-12-19T09:00:00.000Z' } },
    { collection: 'agentRuns', id: 'run_new', data: { state: 'queued', createdAt: '2026-12-19T10:00:01.000Z', claimedAt: null, prompt: `Count ${SESSION}`, text: 'hello', error: `lease ${LEASE}` } },
    { collection: 'documents', id: 'doc', data: { createdAt: '2026-12-20T00:00:00.000Z' } },
  ])
  assert.deepEqual(run, { id: 'run_new', state: 'queued', createdAt: '2026-12-19T10:00:01.000Z', claimedAt: null, error: 'lease lease_[hidden]' })
  assert.equal(newestRun([]), null)
})

async function control(work) {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(req.url === '/story' ? stackStory(work) : { ok: true, version: 'acceptance' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }
}

test('a failed local drive writes the stack story beside its proof, and the folder passes --check', async () => {
  const work = stack('drive')
  const root = join(scratch, 'out')
  const scratchRoot = join(tmpdir(), 'legan-verify-scratch')
  const run = `v-story-${process.pid}`
  const ctl = await control(work)
  const site = await control(work)
  mkdirSync(join(scratchRoot, run), { recursive: true })
  writeFileSync(join(scratchRoot, run, 'state.json'), JSON.stringify({ run, control: ctl.url, site: site.url, agent: 'stand-in' }))
  try {
    const dir = join(root, '01-drive')
    const evidence = await startEvidence(dir, { run })
    await evidence.finish([
      { step: 'press Enter', ok: true, ms: 40, calls: [], errors: [], failed: [] },
      { step: 'see Still working, step 1.', ok: false, ms: 8004, error: 'timed out after 8000 ms', calls: [], errors: [], failed: [] },
    ], { planned: ['press Enter', 'see Still working, step 1.'] })
    const files = ['stack-run.json', 'stack-server.txt', 'stack-runner.txt', 'stack-agents.txt']
    const all = files.map(f => readFileSync(join(dir, f), 'utf8')).join('\n')
    assert.deepEqual(leaks(all), [])
    assert.match(readFileSync(join(dir, 'stack-runner.txt'), 'utf8'), /preparing → running/)
    const runFile = JSON.parse(readFileSync(join(dir, 'stack-run.json'), 'utf8'))
    assert.equal(runFile.run, null)
    assert.match(runFile.unread.join(' '), /the newest run: run v-story-\d+ has no signed-in account yet/)
    assert.match(readFileSync(join(dir, 'proof.md'), 'utf8'), /The stack when the step failed: `stack-run\.json`, `stack-server\.txt`, `stack-runner\.txt`, `stack-agents\.txt`/)
    assert.deepEqual(checkEvidence(dir).problems, [])
  } finally {
    ctl.close()
    site.close()
    rmSync(join(scratchRoot, run), { recursive: true, force: true })
  }
})

test('a passing drive writes no stack story', async () => {
  const work = stack('passing')
  const scratchRoot = join(tmpdir(), 'legan-verify-scratch')
  const run = `v-story-pass-${process.pid}`
  const ctl = await control(work)
  mkdirSync(join(scratchRoot, run), { recursive: true })
  writeFileSync(join(scratchRoot, run, 'state.json'), JSON.stringify({ run, control: ctl.url, site: ctl.url }))
  try {
    const dir = join(scratch, 'out-pass', '01-drive')
    const evidence = await startEvidence(dir, { run })
    await evidence.finish([{ step: 'press Enter', ok: true, ms: 40, calls: [], errors: [], failed: [] }], { planned: ['press Enter'] })
    assert.throws(() => readFileSync(join(dir, 'stack-run.json')), /ENOENT/)
  } finally {
    ctl.close()
    rmSync(join(scratchRoot, run), { recursive: true, force: true })
  }
})

test('a stack that does not come up says the last lines of its server, without secrets', () => {
  const work = mkdtempSync(join(scratch, 'not-up-'))
  const error = new Error('the server exited with 1; see server.log in the work folder')
  assert.equal(whyNotUp(work, error), error.message)
  writeFileSync(join(work, 'server.log'), 'Error: listen EADDRINUSE: address already in use 127.0.0.1:20001\nauthorization: Bearer abc.def\n')
  assert.equal(whyNotUp(work, error), `${error.message}\nlast lines of server.log:\n  Error: listen EADDRINUSE: address already in use 127.0.0.1:20001\n  authorization: Bearer [hidden]`)
})
