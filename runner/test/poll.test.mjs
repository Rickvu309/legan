import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import test from 'node:test'
import { createApi } from '../api.mjs'
import { eventually, setup } from './harness.mjs'

const beating = { backend: { beatMs: 100, holdMs: 3000 } }

test('a poll whose server beats and then goes quiet is given up after two missed beats, and a run sent meanwhile starts at once', async t => {
  const { backend, start } = await setup(t, beating)
  backend.pollModes.push(null, 'quiet')
  start({ pollRetryMs: [60000], gapRetryMs: [50] })
  await eventually(() => backend.pollTimes.length === 2, 'the quiet poll', 30000)
  const run = backend.queueRun({ prompt: 'write a note', folder: 'quiet-1' })
  await backend.settled(run.id, 30000)
  const gap = backend.pollTimes[2] - backend.pollTimes[1]
  assert.ok(gap >= 2100 && gap < 20000, `the next poll came after ${gap} ms`)
})

test('once a server is known to beat, a poll it never answers is given up as soon', async t => {
  const { backend, start } = await setup(t, beating)
  backend.pollModes.push(null, 'silent')
  start({ gapRetryMs: [50] })
  await eventually(() => backend.pollTimes.length === 3, 'the poll after the silent one', 30000)
  const gap = backend.pollTimes[2] - backend.pollTimes[1]
  assert.ok(gap >= 2100 && gap < 20000, `the next poll came after ${gap} ms`)
})

test('a poll that beats is held to its end, and one whose beats never come through or that never beats is not cut short', async t => {
  for (const [beatMs, buffered] of [[100, false], [100, true], [0, false]]) {
    const { backend, start } = await setup(t, { backend: { beatMs, buffered, holdMs: 4000 } })
    const { runner } = start()
    await eventually(() => backend.pollTimes.length === 3, 'the third poll', 30000)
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
  await eventually(() => backend.pollTimes.length > 12, 'the poll after the gap', 30000)
})

test('a computer that slept polls again at once, even while the old poll still looks open', async t => {
  const { backend, start } = await setup(t, { backend: { holdMs: 20000 } })
  let jump = 0
  const { lines } = start({ wakeCheckMs: 50, clock: () => Date.now() + jump })
  await eventually(() => backend.pollTimes.length === 1, 'the first poll', 30000)
  jump = 90000
  await eventually(() => backend.pollTimes.length === 2, 'the poll after the wake', 15000)
  assert.ok(lines.some(l => l.includes('asleep')))
})

test('a runner that learned the beats settles back to full holds when the server is rolled back to one without them', async t => {
  const { backend, start } = await setup(t, beating)
  const { lines } = start({ gapRetryMs: [50] })
  await eventually(() => lines.some(l => l.includes('sign of life')), 'the runner to learn the beats', 30000)
  backend.behave({ beatMs: 0, holdMs: 5000 })
  const before = backend.pollTimes.length
  await eventually(() => backend.pollTimes.length >= before + 7, 'the polls after the rollback', 60000)
  const gaps = backend.pollTimes.slice(1).map((at, i) => at - backend.pollTimes[i])
  assert.ok(gaps.slice(-2).every(gap => gap >= 4900), `the last polls were held in full: ${gaps}`)
  assert.equal(lines.filter(l => l.includes('went quiet')).length, 1)
  assert.ok(lines.some(l => l.startsWith('Polling ')))
})

test('a new agent list, a wake and a silent server each end the open poll and are logged as what they are', async t => {
  const { backend, commands, start } = await setup(t, { backend: { beatMs: 100, holdMs: 60000 } })
  let jump = 0
  const { lines } = start({ wakeCheckMs: 50, probeEveryMs: 300, gapRetryMs: [50], clock: () => Date.now() + jump })
  const since = async (label, act, ms) => {
    const polls = backend.pollTimes.length
    const from = lines.length
    await act()
    await eventually(() => backend.pollTimes.length > polls, label, ms)
    return lines.slice(from).filter(l => /asleep|quiet|poll http/i.test(l) && !l.startsWith('Polling'))
  }
  await eventually(() => lines.some(l => l.includes('sign of life')), 'the first beat', 30000)
  assert.deepEqual(await since('the poll with the new list', () => rmSync(commands.codex, { force: true }), 30000), [])
  assert.deepEqual(await since('the poll after the wake', () => { jump = 90000 }, 15000), ['This computer was asleep. Polling again.'])
  backend.pollModes.push('quiet')
  await since('the poll that goes quiet', () => { jump = 180000 }, 15000)
  const quiet = await since('the poll after the silence', () => {}, 30000)
  assert.equal(quiet.length, 1)
  assert.match(quiet[0], /went quiet\. Trying again\.$/)
})
