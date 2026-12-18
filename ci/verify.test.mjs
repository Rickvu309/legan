import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from './verify.mjs'
import { ownsPid, readState, runsHere, scratchDir, statePath } from './verify/core/runs.mjs'

const capture = () => {
  const lines = { out: [], err: [] }
  return { lines, io: { out: l => lines.out.push(l), err: l => lines.err.push(l), env: {}, cwd: process.cwd() } }
}

test('with no command it lists every command file with its summary', async () => {
  const { lines, io } = capture()
  assert.equal(await main([], io), 0)
  const files = readdirSync(join(import.meta.dirname, 'verify')).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'))
  for (const file of files) assert.match(lines.out.join('\n'), new RegExp(`^  ${file.slice(0, -4)} +\\S`, 'm'))
  assert.equal((await main(['--help'], capture().io)), 0)
})

test('an unknown command is a setup problem', async () => {
  const { lines, io } = capture()
  assert.equal(await main(['nope'], io), 2)
  assert.match(lines.err[0], /unknown command nope/)
})

test('every command answers --help with its usage and exit 0', async () => {
  for (const command of ['stack', 'doctor']) {
    const { lines, io } = capture()
    assert.equal(await main([command, '--help'], io), 0, command)
    assert.match(lines.out[0], new RegExp(`node ci/verify.mjs ${command}`))
  }
})

test('stack refuses a missing action, a bad port and an unknown run', async () => {
  assert.equal(await main(['stack'], capture().io), 2)
  const port = capture()
  assert.equal(await main(['stack', 'up', '--port', 'abc'], port.io), 1)
  assert.match(port.lines.err[0], /--port takes a number/)
  const down = capture()
  assert.equal(await main(['stack', 'down', 'v-none00'], down.io), 1)
  assert.match(down.lines.err[0], /no run v-none00/)
})

test('doctor with no run checks the machine and prints one line per check', async () => {
  const { lines, io } = capture()
  const code = await main(['doctor', '--json'], io)
  const report = JSON.parse(lines.out[0])
  assert.equal(code, report.ok ? 0 : 1)
  assert.deepEqual(report.checks.map(c => c.name).slice(0, 2), ['Node is 24.24.0', 'the pinned headless Chrome is installed'])
})

test('doctor names an unknown run as a setup problem', async () => {
  const { lines, io } = capture()
  assert.equal(await main(['doctor', 'v-none00'], io), 2)
  assert.match(lines.err[0], /no run v-none00/)
})

test('a run belongs to us only when its process runs the supervisor for that run id', () => {
  assert.equal(ownsPid(process.pid, 'v-none00'), false)
  assert.equal(ownsPid(0, 'v-none00'), false)
})

test('runs of another checkout are not listed', t => {
  const run = `v-test${process.pid}`
  t.after(() => rmSync(scratchDir(run), { recursive: true, force: true }))
  mkdirSync(scratchDir(run), { recursive: true })
  writeFileSync(statePath(run), JSON.stringify({ run, repo: mkdtempSync(join(tmpdir(), 'other-repo-')), pid: 0 }))
  assert.equal(readState(run).run, run)
  assert.equal(runsHere().some(s => s.run === run), false)
})
