import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { benchBackend } from '../bench/backend.mjs'
import { writeTimeline } from '../bench/timeline.mjs'

test('a fast replay drains a large burst and its last result before returning the recorded status', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'legan-replay-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const file = join(cwd, 'burst.timeline')
  const line = JSON.stringify({ text: 'x'.repeat(2 ** 20) })
  const result = JSON.stringify({ type: 'result', subtype: 'success' })
  writeTimeline(file, { exitMs: 1, exitCode: 7 }, [{ t: 0, line }, { t: 1, line: result }])
  const child = spawn(process.execPath, [join(import.meta.dirname, '../bench/fake-agent.mjs')], {
    cwd, env: { ...process.env, LEGAN_BENCH_TIMELINE: file, LEGAN_BENCH_SPEED: '1000' },
  })
  const closed = once(child, 'close')
  child.stdin.end()
  let output = ''
  for await (const chunk of child.stdout) output += chunk
  assert.equal((await closed)[0], 7)
  assert.equal(output.length, line.length + result.length + 2)
  assert.ok(output.endsWith(result + '\n'))
})

test('the replay server answers the runner’s machine check with the configured identity', async t => {
  const backend = await benchBackend()
  t.after(() => backend.close())
  const url = new URL('/api/runner/me', backend.url)
  assert.equal((await fetch(url)).status, 401)
  const response = await fetch(url, { headers: { authorization: `Bearer ${backend.token}` } })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).machineId, backend.machineId)
})

test('the recorded agent simulates only the local write in the runner’s sandbox check', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-probe-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(root, 'task')
  mkdirSync(cwd)
  const probe = path => spawnSync(process.execPath, [join(import.meta.dirname, '../bench/fake-agent.mjs'), 'sandbox', `echo legan> "${path}"`], { cwd }).status
  const inside = join(cwd, 'inside.txt')
  const outside = join(root, 'inside.txt')
  assert.equal(probe(inside), 0)
  assert.ok(existsSync(inside))
  assert.equal(probe(outside), 1)
  assert.ok(!existsSync(outside))
})
