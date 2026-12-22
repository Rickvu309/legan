import assert from 'node:assert/strict'
import test from 'node:test'
import { createApi } from '../api.mjs'
import { eventually, setup, sleep } from './harness.mjs'

const beating = { backend: { beatMs: 100, holdMs: 3000 } }

test('a poll whose server beats and then goes quiet is given up after two missed beats, and a run sent meanwhile starts at once', async t => {
  const { backend, start } = await setup(t, beating)
  backend.pollModes.push(null, 'quiet')
  start({ pollRetryMs: [60000], gapRetryMs: [50] })
  await eventually(() => backend.pollTimes.length === 2, 'the quiet poll', 8000)
  const run = backend.queueRun({ prompt: 'write a note', folder: 'quiet-1' })
  await backend.settled(run.id, 10000)
  const gap = backend.pollTimes[2] - backend.pollTimes[1]
  assert.ok(gap >= 2100 && gap < 4500, `the next poll came after ${gap} ms`)
})

test('once a server is known to beat, a poll it never answers is given up as soon', async t => {
  const { backend, start } = await setup(t, beating)
  backend.pollModes.push(null, 'silent')
  start({ gapRetryMs: [50] })
  await eventually(() => backend.pollTimes.length === 3, 'the poll after the silent one', 9000)
  const gap = backend.pollTimes[2] - backend.pollTimes[1]
  assert.ok(gap >= 2100 && gap < 4500, `the next poll came after ${gap} ms`)
})

test('a poll that beats is held to its end, and one whose beats never come through or that never beats is not cut short', async t => {
  for (const [beatMs, buffered] of [[100, false], [100, true], [0, false]]) {
    const { backend, start } = await setup(t, { backend: { beatMs, buffered, holdMs: 4000 } })
    const { runner } = start()
    await eventually(() => backend.pollTimes.length === 3, 'the third poll', 12000)
    const gap = backend.pollTimes[2] - backend.pollTimes[1]
    assert.ok(gap >= 3900, `beat ${beatMs}, buffered ${buffered}: the next poll came after ${gap} ms`)
    await runner.close()
  }
})

test('an answer cut off in the middle is a failed poll, not an empty one', async t => {
  const { backend, config } = await setup(t, beating)
  backend.pollModes.push('cut')
  await assert.rejects(createApi(config).poll({ agents: [], running: [] }), /cut off/)
})

test('after a gap in which the server is down, the runner polls again within seconds however long the gap was', async t => {
  const { backend, start } = await setup(t)
  backend.pollModes.push(...Array.from({ length: 12 }, () => ({ status: 502 })))
  start({ pollRetryMs: [60000], gapRetryMs: [100, 200] })
  await eventually(() => backend.pollTimes.length > 12, 'the poll after the gap', 8000)
})

test('a computer that slept polls again at once, even while the old poll still looks open', async t => {
  const { backend, start } = await setup(t, { backend: { holdMs: 20000 } })
  let jump = 0
  const { lines } = start({ wakeCheckMs: 50, clock: () => Date.now() + jump })
  await eventually(() => backend.pollTimes.length === 1, 'the first poll')
  await sleep(300)
  assert.equal(backend.pollTimes.length, 1)
  jump = 90000
  const at = Date.now()
  await eventually(() => backend.pollTimes.length === 2, 'the poll after the wake')
  assert.ok(backend.pollTimes[1] - at < 1500)
  assert.ok(lines.some(l => l.includes('asleep')))
  await sleep(500)
  assert.equal(backend.pollTimes.length, 2)
})
