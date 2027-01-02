import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestResult } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { LONGEST_WAIT_MS, TRY_AGAIN_MS, createUnsent, unsentIn, type Unsent } from './unsent.ts'

const result = (id: string, minute: number, extra: Partial<TestResult> = {}): TestResult => ({
  id, project: 'p', run: 'run', case: 'case', status: 'failed', step: null, note: 'It went out.', files: [], tested: { title: 'A case', preconditions: '', steps: [] }, after: [], recordedAt: `2027-01-10T08:0${minute}:00.000Z`, ...extra,
})
const network = () => new ApiError({ code: 'network', message: '', status: 0 })
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

function world(kept: Record<string, string> = {}) {
  const state = { reachable: true, answer: null as (() => ApiError) | null, lands: true, ready: null as (() => ApiError) | null, saving: null as Promise<void> | null, gone: [] as string[] }
  const server: string[] = []
  const calls: string[] = []
  const refused: Unsent[] = []
  const timers: { fn: () => void; ms: number }[] = []
  const land: (() => void)[] = []
  const make = () => createUnsent({
    kept: () => kept,
    keep: (key, text) => { if (text) kept[key] = text; else delete kept[key] },
    reachable: () => state.reachable,
    ready: async one => { await state.saving; if (state.ready && one.run === 'run') throw state.ready() },
    send: async one => {
      calls.push(one.id)
      const error = state.answer?.()
      if (error?.code !== 'network' && error) throw error
      if (!server.includes(one.id)) server.push(one.id)
      if (error) throw error
    },
    arrived: () => state.lands ? Promise.resolve() : new Promise<void>(resolve => { land.push(resolve) }),
    refused: one => { refused.push(one) },
    gone: one => state.gone.includes(one.run),
    later: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return () => { timers.splice(timers.indexOf(timer) >>> 0, 1) } },
  })
  return { state, kept, server, calls, refused, timers, land, make, unsent: make() }
}

test('a result is sent at once, stays shown until it arrives, and then leaves nothing behind', async () => {
  const w = world()
  w.state.lands = false
  w.unsent.add(result('a', 1))
  await settled()
  assert.deepEqual([w.server, unsentIn(w.kept).length, w.unsent.waiting().length, w.unsent.stuck()], [['a'], 1, 0, false])
  for (const fn of w.land) fn()
  await settled()
  assert.deepEqual(w.kept, {})
})

test('without a connection every result waits, survives a reload, and goes out in the order it was recorded', async () => {
  const w = world()
  w.state.reachable = false
  w.unsent.add(result('late', 3))
  w.unsent.add(result('early', 1, { case: 'other' }))
  w.unsent.add(result('same-time', 3, { after: ['late'] }))
  await settled()
  assert.deepEqual([w.calls, w.unsent.stuck(), w.unsent.waiting().length], [[], true, 3])
  const page = w.make()
  w.state.reachable = true
  await page.send()
  await settled()
  assert.deepEqual([w.server, w.kept, page.stuck()], [['early', 'late', 'same-time'], {}, false])
})

test('an answer that got lost is asked for again, and the page tries by itself', async () => {
  const w = world()
  w.state.answer = network
  w.unsent.add(result('a', 1))
  await settled()
  assert.deepEqual([w.unsent.stuck(), w.timers.map(one => one.ms), Object.keys(w.kept).length], [true, [TRY_AGAIN_MS], 1])
  w.state.answer = null
  w.timers[0]!.fn()
  await settled()
  assert.deepEqual([w.calls, w.server, w.kept, w.timers], [['a', 'a'], ['a'], {}, []])
})

test('the wait between tries doubles up to five minutes, and starts again at ten seconds once a result gets through', async () => {
  const w = world()
  w.state.answer = network
  w.unsent.add(result('a', 1))
  await settled()
  const waits: number[] = []
  for (let i = 0; i < 7; i++) {
    waits.push(w.timers.at(-1)!.ms / 1000)
    w.timers.at(-1)!.fn()
    await settled()
  }
  assert.deepEqual([waits, w.timers.length, LONGEST_WAIT_MS], [[10, 20, 40, 80, 160, 300, 300], 1, 300_000])
  w.unsent.add(result('b', 2))
  await settled()
  assert.equal(w.calls.length, 9)
  w.state.answer = null
  await w.unsent.send()
  await settled()
  w.state.answer = network
  w.unsent.add(result('c', 3))
  await settled()
  assert.deepEqual([w.server.toSorted(), w.timers.map(one => one.ms)], [['a', 'b', 'c'], [TRY_AGAIN_MS]])
})

test('undo while the test case is still being saved takes the result away before it is sent', async () => {
  const w = world()
  let saved = () => {}
  w.state.saving = new Promise(resolve => { saved = resolve })
  w.unsent.add(result('a', 1))
  await settled()
  w.unsent.takeBack(result('a', 1), result('undo', 2, { status: 'untested', undoes: 'a' }))
  saved()
  await settled()
  assert.deepEqual([w.calls, w.kept, w.unsent.stuck()], [[], {}, false])
})

test('only an answer about the result itself ends the wait: signed out, another account, the Factory off, a busy server or one without this address do not', async () => {
  for (const [status, code] of [[401, 'signed_out'], [403, 'factory_off'], [409, 'not_saved'], [409, 'other_account'], [429, 'busy'], [503, 'unavailable'], [404, 'not_found']] as const) {
    const w = world()
    w.state.answer = () => new ApiError({ code, message: '', status })
    w.unsent.add(result('a', 1))
    await settled()
    assert.deepEqual([w.unsent.stuck(), w.refused.length, unsentIn(w.kept)[0]?.refused], [true, 0, null], code)
  }
})

test('a result the server keeps failing on waits alone with what depends on it, and the others go out', async () => {
  const w = world()
  const failing = new Set(['bad'])
  w.state.answer = () => failing.has(w.calls.at(-1)!) ? new ApiError({ code: 'internal', message: '', status: 500 }) : null as never
  w.state.reachable = false
  for (const one of [result('bad', 1), result('after-bad', 2, { after: ['bad'] }), result('undo', 3, { status: 'untested', undoes: 'after-bad' }), result('good', 4, { case: 'two' }), result('after-good', 5, { case: 'two', after: ['good'] })]) w.unsent.add(one)
  await settled()
  w.state.reachable = true
  await w.unsent.send()
  await settled()
  assert.deepEqual([w.calls, w.server, w.unsent.waiting().map(one => one.result.id), w.unsent.stuck(), w.refused], [['bad', 'good', 'after-good'], ['good', 'after-good'], ['bad', 'after-bad', 'undo'], true, []])
  failing.clear()
  w.timers[0]!.fn()
  await settled()
  assert.deepEqual([w.server.slice(2), w.kept, w.unsent.stuck()], [['bad', 'after-bad', 'undo'], {}, false])
})

test('a server that fails on everything is asked three times each round, and results it fails on never keep the rest from their turn', async () => {
  const w = world()
  w.state.answer = () => new ApiError({ code: 'internal', message: '', status: 500 })
  w.state.reachable = false
  for (let i = 0; i < 8; i++) w.unsent.add(result(`r${i}`, i, { case: `case-${i}` }))
  await settled()
  w.state.reachable = true
  for (let round = 1; round <= 3; round++) {
    await w.unsent.send()
    assert.deepEqual([w.calls.length, w.unsent.stuck()], [round * 3, true])
  }
  assert.equal(new Set(w.calls).size, 8)
})

test('a result refused because its run ended keeps its words, lets the others go, and goes out once the run is open', async () => {
  const w = world()
  w.state.answer = () => new ApiError({ code: 'run_ended', message: 'TR-4 has ended.', status: 409 })
  w.unsent.add(result('a', 1))
  await settled()
  w.state.answer = null
  w.unsent.add(result('b', 2, { run: 'two' }))
  await settled()
  const [one] = unsentIn(w.kept)
  assert.deepEqual([w.server, one?.refused, one?.result.note, w.refused.map(each => each.result.id)], [['b'], { code: 'run_ended', message: 'TR-4 has ended.' }, 'It went out.', ['a']])
  await w.unsent.retry('run')
  await settled()
  assert.deepEqual([w.server, w.kept], [['b', 'a'], {}])
})

test('a result whose run the person can’t open any more keeps its words and lets the others go', async () => {
  const w = world()
  w.state.gone = ['run']
  w.state.answer = () => w.calls.at(-1) === 'a' ? new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 }) : null as never
  w.unsent.add(result('a', 1))
  w.unsent.add(result('b', 2, { run: 'two' }))
  await settled()
  const [one] = unsentIn(w.kept)
  assert.deepEqual([w.server, one?.refused?.code, one?.result.note, w.unsent.waiting(), w.unsent.stuck()], [['b'], 'not_found', 'It went out.', [], false])
})

test('“not found” for a run the person still holds keeps the result waiting, and the others go out', async () => {
  const w = world()
  w.state.answer = () => w.calls.at(-1) === 'a' ? new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 }) : null as never
  w.unsent.add(result('a', 1))
  w.unsent.add(result('b', 2, { run: 'two' }))
  await settled()
  assert.deepEqual([w.server, w.unsent.waiting().map(one => one.result.id), w.refused, w.unsent.stuck()], [['b'], ['a'], [], true])
})

test('undo before a result was sent takes it away, and after a try it goes to the server behind it', async () => {
  const w = world()
  const undo = (of: string) => result(`undo-${of}`, 5, { status: 'untested', undoes: of, after: [of] })
  w.state.reachable = false
  w.unsent.add(result('a', 1))
  await settled()
  w.unsent.takeBack(result('a', 1), undo('a'))
  assert.deepEqual(w.kept, {})
  w.state.reachable = true
  w.state.answer = network
  w.unsent.add(result('b', 2))
  await settled()
  w.unsent.takeBack(result('b', 2), undo('b'))
  w.state.answer = null
  await w.unsent.send()
  await settled()
  assert.deepEqual([w.server, w.kept], [['b', 'undo-b'], {}])
})

test('an undo that comes too late is told and not kept', async () => {
  const w = world()
  w.unsent.add(result('a', 1))
  await settled()
  w.state.answer = () => new ApiError({ code: 'run_ended', message: '', status: 409 })
  w.unsent.takeBack(result('a', 1), result('undo', 2, { status: 'untested', undoes: 'a' }))
  await settled()
  assert.deepEqual([w.kept, w.refused.map(one => one.result.undoes)], [{}, ['a']])
})

test('a run with edits that aren’t saved yet holds its results back, and not those of another run', async () => {
  const w = world()
  w.state.ready = () => new ApiError({ code: 'not_saved', message: '', status: 409 })
  w.unsent.add(result('a', 1))
  w.unsent.add(result('b', 2, { run: 'two' }))
  await settled()
  assert.deepEqual([w.calls, w.unsent.stuck()], [['b'], true])
})

test('text under such a key that can’t be read is left alone', () => {
  assert.deepEqual(unsentIn({ 'factory:result-unsent:r:c:x': '{', 'factory:result:r:c': '{"status":"failed","note":"typed"}' }), [])
})
