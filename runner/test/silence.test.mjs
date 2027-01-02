import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createSilence } from '../silence.mjs'
import { eventually, setup } from './harness.mjs'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

function runner({ before, boot = 'one', up = 10 * HOUR } = {}) {
  let at = 1_000_000_000_000
  const silence = createSilence({ before, sleptFromMs: 12 * SECOND, clock: () => at, now: { wall: at, up, boot } })
  silence.look()
  return {
    silence,
    pass(ms) { for (let left = ms; left > 0; left -= 2 * SECOND) { at += Math.min(left, 2 * SECOND); silence.look() } },
    sleep(ms) { at += ms },
    turn(ms) { at += ms; silence.look() },
    answered() { silence.report(); silence.answered() },
    said: () => silence.report().silence ?? null,
  }
}

const ago = (why, agoMs) => ({ why, agoMs })

test('a runner that hears from Legan has nothing to explain', () => {
  const r = runner()
  assert.equal(r.said(), null)
  r.answered()
  for (let i = 0; i < 5; i++) {
    r.silence.report()
    r.pass(25 * SECOND)
    r.silence.answered()
    assert.equal(r.said(), null)
  }
})

test('a computer that slept says so until Legan has answered, also before the next look at the clock', () => {
  const r = runner()
  r.answered()
  r.sleep(8 * HOUR)
  assert.deepEqual(r.said(), ago('asleep', 8 * HOUR))
  r.pass(10 * SECOND)
  assert.deepEqual(r.said(), ago('asleep', 8 * HOUR + 10 * SECOND))
  r.silence.answered()
  assert.equal(r.said(), null)
})

test('a sleep during a poll that is answered after it is told with the next poll', () => {
  const r = runner()
  r.answered()
  r.silence.report()
  r.pass(4 * SECOND)
  r.sleep(HOUR)
  r.silence.answered()
  assert.deepEqual(r.said(), ago('asleep', HOUR + 4 * SECOND))
  r.silence.answered()
  assert.equal(r.said(), null)
})

test('a runner that worked and got no answer had no internet, unless the computer slept for as long as a break in it', () => {
  for (const [slept, why] of [[42 * SECOND, 'no_internet'], [45 * SECOND, 'asleep'], [10 * MINUTE, 'asleep']]) {
    const r = runner()
    r.answered()
    r.pass(14 * SECOND)
    assert.equal(r.said(), null)
    r.pass(5 * HOUR)
    r.sleep(slept)
    r.pass(HOUR)
    assert.deepEqual(r.said(), ago(why, 6 * HOUR + slept + 14 * SECOND))
  }
})

test('a sleep that Legan has heard of does not count for a later time without internet', () => {
  const r = runner()
  r.answered()
  r.sleep(HOUR)
  r.answered()
  r.pass(10 * MINUTE)
  assert.deepEqual(r.said(), ago('no_internet', 10 * MINUTE))
})

test('a runner that starts says whether the system started again too, until Legan has answered', () => {
  const before = { at: 1_000_000_000_000 - HOUR, boot: 'one' }
  for (const [boot, why] of [['one', 'not_running'], ['two', 'restarted']]) {
    const r = runner({ before, boot })
    r.pass(3 * SECOND)
    assert.deepEqual(r.said(), ago(why, 3 * SECOND))
    r.silence.answered()
    assert.equal(r.said(), null)
  }
})

test('where the system does not name its start, the time it has been up decides', () => {
  const before = { at: 1_000_000_000_000 - HOUR, boot: null }
  assert.equal(runner({ before, boot: null, up: 2 * HOUR }).said().why, 'not_running')
  assert.equal(runner({ before, boot: null, up: 5 * MINUTE }).said().why, 'restarted')
  assert.equal(runner({ before, boot: null, up: null }).said(), null)
})

test('the first runner on a computer, and one after a file that cannot be used, gives no reason', () => {
  for (const before of [undefined, null, 'one', {}, { at: 'then', boot: 'one' }]) assert.equal(runner({ before }).said(), null)
})

test('a clock that is set back never gives a time below zero', () => {
  const r = runner({ before: { at: 1, boot: 'two' } })
  r.turn(-HOUR)
  assert.deepEqual(r.said(), ago('restarted', 0))
  r.silence.answered()
  r.turn(-HOUR)
  assert.equal(r.said(), null)
})

const silences = ({ backend, config }) => backend.machines.get(config.machineId)?.silences ?? []

test('a poll that waits for its answer is not a sleep', async t => {
  const s = await setup(t, { backend: { holdMs: 2000 } })
  const from = Date.now()
  s.start({ wakeCheckMs: 50, wokeAfterMs: MINUTE, clock: () => from + (Date.now() - from) * 60 })
  await eventually(() => silences(s).length > 3, 'three answered polls')
  assert.deepEqual(silences(s).filter(Boolean), [])
})

test('Legan hears once why the runner was silent: after a start, after a sleep, and after a time without an answer', async t => {
  const s = await setup(t)
  let slept = 0
  const first = s.start()
  await eventually(() => silences(s).length > 2, 'the first polls')
  assert.deepEqual(silences(s).filter(Boolean), [])
  const { began } = JSON.parse(readFileSync(join(s.home.home, 'runner-state.json'), 'utf8'))
  assert.ok(Number.isFinite(began.at))
  await first.runner.close()

  const from = silences(s).length
  s.start({ wakeCheckMs: 50, clock: () => Date.now() + slept })
  await eventually(() => silences(s).length > from + 2, 'the polls after the start')
  assert.deepEqual(silences(s).slice(from).map(said => said?.why ?? null).slice(0, 3), ['not_running', null, null])

  const awake = silences(s).length
  slept = HOUR
  await eventually(() => silences(s).slice(awake).some(Boolean), 'the poll after the sleep')
  await eventually(() => silences(s).at(-1) === null, 'the poll after the answer')
  const told = silences(s).slice(awake).filter(Boolean)
  assert.ok(told.every(({ why, agoMs }) => why === 'asleep' && agoMs >= HOUR && agoMs < HOUR + MINUTE), JSON.stringify(told))
})
