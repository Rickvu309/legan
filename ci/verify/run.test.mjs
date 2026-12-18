import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const scratch = mkdtempSync(join(tmpdir(), 'legan-run-test-'))
test.after(() => rmSync(scratch, { recursive: true, force: true }))

const SITE_COMMIT = '39d4a7eb4a97040234c784f945ea1308ca8c9647'
const BACKEND_COMMIT = 'cbada5976481e5843d519fab278475a8cd99d6e9'

async function fakeLegan({ claimedBy, home, shim }) {
  const runId = `run_01TEST${Math.random().toString(36).slice(2, 10).toUpperCase()}`
  const server = createServer((req, res) => {
    const send = body => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.url === '/version.json') return send({ commit: SITE_COMMIT, dirty: false })
    if (req.url === '/api/health') return send({ ok: true, version: BACKEND_COMMIT })
    if (req.method === 'POST' && req.url === '/api/runs') {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        const { sessionId } = JSON.parse(body)
        if (shim) writeFileSync(join(home, 'agent-calls.jsonl'), JSON.stringify({ cwd: join(home, 'work', sessionId), args: ['-p'] }) + '\n')
        send({ run: { id: runId } })
      })
      return
    }
    if (req.url.startsWith(`/api/runs/${runId}/events`)) {
      const at = '2026-12-18T06:44:25.517Z'
      return send({ events: ['started', 'step', 'stepDone', 'done'].map((type, i) => ({ seq: i + 1, type, at })), more: false })
    }
    if (req.url === `/api/runs/${runId}`) return send({ run: { id: runId, state: 'done', machineId: claimedBy, files: [{ path: 'report.md' }] } })
    res.writeHead(404).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { site: `http://127.0.0.1:${server.address().port}`, runId, close: () => server.close() }
}

function verify(args, env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['ci/verify.mjs', ...args], { cwd: join(import.meta.dirname, '../..'), env: { ...process.env, ...env } })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { out += chunk })
    child.on('close', code => resolve({ code, out }))
  })
}

async function liveRun({ standIn, passRunner }) {
  const root = mkdtempSync(join(scratch, 'case-'))
  const tmp = join(root, 'tmp')
  const out = join(root, 'out')
  const id = 'b082ac'
  const home = join(tmp, 'legan-verify-scratch', 'live', 'runners', id)
  mkdirSync(join(home, '.legan'), { recursive: true })
  const machineId = 'mach_01TESTRUNNER0000000000000'
  const cookieFile = join(root, 'session')
  writeFileSync(cookieFile, '__Host-legan_session=not-a-real-session\n', { mode: 0o600 })
  const legan = await fakeLegan({ claimedBy: machineId, home, shim: standIn !== 'real' })
  try {
    writeFileSync(join(home, 'verify-runner.json'), JSON.stringify({ id, name: `verify-${id}`, home, site: legan.site, run: null, live: true, standIn, machineId }))
    const result = await verify(['run', '--site', legan.site, '--cookie-file', cookieFile, 'write the report [stand-in:report]', '--file', 'report.md', ...(passRunner ? ['--runner', id] : [])], { TMPDIR: tmp, LEGAN_VERIFY_OUT: out })
    assert.equal(result.code, 0, result.out)
    const dir = join(out, `live-${new Date().toISOString().slice(0, 10)}`, 'runs', legan.runId)
    return { proof: readFileSync(join(dir, 'proof.md'), 'utf8'), meta: JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')), checks: readFileSync(join(dir, 'checks.json'), 'utf8') }
  } finally {
    legan.close()
  }
}

test('a live run on a throwaway runner started without --stand-in real says a stand-in agent did the work', async () => {
  const { proof, meta, checks } = await liveRun({ standIn: null, passRunner: true })
  assert.match(checks, /the stand-in logged 1/)
  assert.deepEqual(meta.fakes, ['agent'])
  assert.match(proof.split('\n')[0], /stand-ins for the agent\.$/)
  assert.match(proof, /- Stand-ins, so claim nothing they decided: The agent is the stand-in from ci\/acceptance\/agent\.mjs, not Claude Code\./)
  assert.doesNotMatch(proof, /no stand-ins|Stand-ins: none/)
})

test('the stand-in line follows the runner that claimed the run, even without --runner', async () => {
  const { proof, meta } = await liveRun({ standIn: 'slow', passRunner: false })
  assert.deepEqual(meta.fakes, ['agent'])
  assert.match(proof.split('\n')[0], /stand-ins for the agent\.$/)
})

test('a throwaway runner started with --stand-in real ran the real agent', async () => {
  const { proof, meta } = await liveRun({ standIn: 'real', passRunner: true })
  assert.deepEqual(meta.fakes, [])
  assert.match(proof.split('\n')[0], /no stand-ins\.$/)
})

test('a live run names what the site and the backend served, and the checkout only as the driver', async () => {
  const { proof } = await liveRun({ standIn: 'real', passRunner: true })
  assert.match(proof.split('\n')[0], /On the live site, which served site `39d4a7e` and backend `cbada59`; driver from `[0-9a-f]{7}`( with uncommitted changes)?, no stand-ins\.$/)
  assert.doesNotMatch(proof.split('\n')[0], /built from/)
})
