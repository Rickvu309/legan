import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setImmediate as immediate } from 'node:timers/promises'
import { changedFiles, copyDraft, inOrder, inside, sha256 } from '../files.mjs'
import { eventually, sleep } from './harness.mjs'
import { REMOVE } from './remove.mjs'

function tracked() {
  const count = { now: 0, peak: 0, started: [] }
  const work = async (ms, index) => {
    count.started.push(index)
    count.peak = Math.max(count.peak, ++count.now)
    await sleep(Math.abs(ms))
    count.now--
    if (ms < 0) throw new Error(`item ${index} broke`)
    return `item ${index}`
  }
  return { count, work }
}

test('runs at most the limit at once and gives results in the order of the items', async () => {
  const { count, work } = tracked()
  const delays = [60, 10, 40, 5, 30, 20, 50, 15, 25, 35]
  assert.deepEqual(await inOrder(delays, 4, work), delays.map((_, i) => `item ${i}`))
  assert.equal(count.peak, 4)
  assert.deepEqual(await inOrder([], 4, work), [])
})

test('a failure stops new work, waits for what is running, and throws the earliest failure', async () => {
  const { count, work } = tracked()
  const failing = async (ms, index) => work(index === 3 || index === 1 ? -Math.abs(ms) : ms, index)
  await assert.rejects(inOrder([30, 20, 10, 5, 40, 40, 40, 40], 4, async (ms, index) => {
    try {
      return await failing(ms, index)
    } catch (error) {
      await sleep(index === 1 ? 20 : 0)
      throw error
    }
  }), /item 1 broke/)
  assert.equal(count.now, 0)
  assert.ok(count.started.length < 8, 'nothing new started after the first failure')
})

test('an aborted signal stops starting new work', async () => {
  const { count, work } = tracked()
  const stop = new AbortController()
  const results = await inOrder([20, 20, 20, 20, 20, 20], 2, async (ms, index) => {
    if (index === 1) stop.abort()
    return work(ms, index)
  }, stop.signal)
  assert.deepEqual(count.started, [0, 1])
  assert.deepEqual(results.slice(0, 2), ['item 0', 'item 1'])
})

test('a file untouched since its last hash is not read again, and one touched just before it was hashed is', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-cache-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'data.bin'), 'numbers\n')
  const first = await changedFiles(dir)
  const real = first.changed[0].sha
  const { hashedAt } = first.cache['data.bin']
  const remembered = at => ({ 'data.bin': { ...first.cache['data.bin'], sha: 'remembered', hashedAt: at } })
  assert.equal((await changedFiles(dir, {}, remembered(hashedAt + 60000))).changed[0].sha, 'remembered')
  assert.equal((await changedFiles(dir, {}, remembered(hashedAt))).changed[0].sha, real)
  const older = remembered(hashedAt + 60000)
  writeFileSync(join(dir, 'data.bin'), 'NUMBERS\n')
  const again = await changedFiles(dir, {}, older)
  assert.notEqual(again.changed[0].sha, 'remembered')
  assert.notEqual(again.changed[0].sha, real)
})

const WRITER = `const fs = require('node:fs')
const failed = {}
let writes = 0
for (const end = Date.now() + 2000; Date.now() < end || writes <= 100; writes++) try { fs.writeFileSync('report.md', '# Corrected') } catch (error) { failed[error.code] = (failed[error.code] ?? 0) + 1 }
console.log(JSON.stringify({ failed, wrote: writes > 100 }))`

test('the agent can write its report at any moment while the runner copies it, also on Windows', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-copy-'))
  t.after(() => rmSync(dir, REMOVE))
  writeFileSync(join(dir, 'report.md'), '# Corrected')
  const writer = spawn(process.execPath, ['-e', WRITER], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] })
  let said = ''
  writer.stdout.on('data', chunk => { said += chunk })
  const closed = once(writer, 'close')
  await eventually(async () => {
    await copyDraft(dir, true)
    return writer.exitCode !== null || writer.signalCode !== null
  }, 'the program that writes the report to end', undefined, { pause: immediate }).finally(() => writer.kill('SIGKILL'))
  assert.deepEqual(await closed, [0, null], 'the program that writes the report ended by itself')
  assert.deepEqual(JSON.parse(said), { failed: {}, wrote: true })
  const copy = await copyDraft(dir, true)
  assert.deepEqual([copy.path, readFileSync(copy.full, 'utf8'), copy.sha], ['report.md', '# Corrected', sha256('# Corrected')])
})

test('an input goes only into the task folder, and never under a name that starts with a dot', () => {
  const base = join(tmpdir(), 'task')
  for (const path of ['report.md', 'inputs/data.csv', 'inputs/v1.2/notes.txt', 'inputs/./data.csv']) assert.ok(inside(base, path), path)
  for (const path of ['../out.md', 'inputs/../../out.md', '.hidden', '.hidden/data.csv', 'inputs/.hidden/data.csv', './.hidden', 'inputs/../.hidden/data.csv']) assert.equal(inside(base, path), null, path)
})
