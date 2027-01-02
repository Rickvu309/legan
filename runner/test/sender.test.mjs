import assert from 'node:assert/strict'
import test from 'node:test'
import { Unreachable, createApi } from '../api.mjs'
import { CACHED, eventually, gated, setup, sleep } from './harness.mjs'

function counted(config, answers = []) {
  const api = createApi(config)
  const { poll } = api
  const senders = []
  api.poll = async (report, signal) => {
    senders.push(report.sender)
    const answer = answers.shift()
    if (answer) return answer()
    return poll(report, signal)
  }
  return { api, senders }
}

test('every request for work names one start of the runner and counts up, also after an error, a new agent list and a wake', async t => {
  const { backend, config, home, start, dir } = await setup(t, { backend: { holdMs: 600000 } })
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  const { api, senders } = counted(config, [() => { throw new Unreachable('No answer in this test.') }])
  let jump = 0
  const since = async (what, act) => {
    const before = senders.length
    await act()
    await eventually(() => senders.length > before, what)
  }
  const { runner } = start({ api, wakeCheckMs: 50, gapRetryMs: [50], clock: () => Date.now() + jump })
  await eventually(() => senders.length >= 2 && backend.pollTimes.length >= 1, 'the request after the error')
  await since('the request with the new list', () => probe.open())
  await since('the request after the wake', () => { jump = 90000 })
  assert.ok(senders.length >= 4)
  assert.match(senders[0].process, /^[\w-]{36}$/)
  assert.deepEqual(senders, senders.map((_, i) => ({ process: senders[0].process, number: i + 1 })))
  await runner.close()
  const next = counted(config)
  start({ api: next.api })
  await eventually(() => next.senders.length > 0, 'the first request of the next start')
  assert.equal(next.senders[0].number, 1)
  assert.notEqual(next.senders[0].process, senders[0].process)
})

test('a runner that hears that its request was replaced counts from one under a new mark, and keeps that request open', async t => {
  const { config, start } = await setup(t, { backend: { holdMs: 600000 } })
  const replaced = () => ({ commands: [], replaced: true })
  const { api, senders } = counted(config, [replaced, replaced])
  start({ api })
  await eventually(() => senders.length >= 3, 'the request after the replaced ones')
  assert.deepEqual(senders.slice(0, 3).map(({ number }) => number), [1, 1, 1])
  assert.equal(new Set(senders.slice(0, 3).map(({ process }) => process)).size, 3)
  let before = 0
  await eventually(async () => {
    before = senders.length
    await sleep(600)
    return senders.length === before
  }, 'a request that stays open')
  assert.ok(before < 20)
})
