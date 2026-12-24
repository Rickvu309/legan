import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestResult } from '../../../../../shared/index.ts'
import { keepDrafts, storedDrafts } from '../../../lib/remote/drafts.ts'
import { ApiError } from '../../../lib/remote/api.ts'
import { TRY_AGAIN_MS, createUnsent, unsentIn, unsentKey, type Unsent } from './unsent.ts'

const result = (id: string, minute: number, extra: Partial<TestResult> = {}): TestResult => ({
  id, project: 'p', run: 'run', case: 'case', status: 'failed', step: null, note: 'It went out.', files: [], tested: { title: 'A case', preconditions: '', steps: [] }, after: [], recordedAt: `2027-01-10T08:0${minute}:00.000Z`, ...extra,
})
const network = () => new ApiError({ code: 'network', message: '', status: 0 })
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

function world(kept: Record<string, string> = {}) {
  const state = { reachable: true, answer: null as (() => ApiError) | null, lands: true, ready: null as (() => ApiError) | null }
  const server: string[] = []
  const calls: string[] = []
  const refused: Unsent[] = []
  const timers: { fn: () => void; ms: number }[] = []
  const land: (() => void)[] = []
  const make = () => createUnsent({
    kept: () => kept,
    keep: (key, text) => { if (text) kept[key] = text; else delete kept[key] },
    reachable: () => state.reachable,
    ready: async () => { if (state.ready) throw state.ready() },
    send: async one => {
      calls.push(one.id)
      const error = state.answer?.()
      if (error?.code !== 'network' && error) throw error
      if (!server.includes(one.id)) server.push(one.id)
      if (error) throw error
    },
    arrived: () => state.lands ? Promise.resolve() : new Promise<void>(resolve => { land.push(resolve) }),
    refused: one => { refused.push(one) },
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

test('only an answer about the result itself ends the wait: signed out, another account, the Factory off or a busy server do not', async () => {
  for (const [status, code] of [[401, 'signed_out'], [403, 'factory_off'], [409, 'not_saved'], [409, 'other_account'], [429, 'busy'], [503, 'unavailable']] as const) {
    const w = world()
    w.state.answer = () => new ApiError({ code, message: '', status })
    w.unsent.add(result('a', 1))
    await settled()
    assert.deepEqual([w.unsent.stuck(), w.refused.length, unsentIn(w.kept)[0]?.refused], [true, 0, null], code)
  }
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

test('a run with edits that aren’t saved yet holds its results back', async () => {
  const w = world()
  w.state.ready = network
  w.unsent.add(result('a', 1))
  await settled()
  assert.deepEqual([w.calls, w.unsent.stuck()], [[], true])
})

test('results that wait belong to one account, and a second one on the same browser neither sees nor sends them', async () => {
  const map = new Map<string, string>()
  const storage = { get length() { return map.size }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, text: string) => { map.set(key, text) }, removeItem: (key: string) => { map.delete(key) } }
  const open = (account: string) => {
    let state: { composerDrafts: Record<string, string> } = { composerDrafts: {} }
    const listeners = new Set<() => void>()
    const store = { getState: () => state, update: (next: object) => { state = { ...state, ...next }; for (const fn of listeners) fn() }, subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) } }
    const close = keepDrafts({ store, storage, account, page: {} })
    return { kept: () => state.composerDrafts, keep: (key: string, text: string) => store.update({ composerDrafts: { ...state.composerDrafts, [key]: text } }), close }
  }
  const mine = open('acct_1')
  mine.keep(unsentKey(result('a', 1)), JSON.stringify({ result: result('a', 1) }))
  mine.close()
  const theirs = open('acct_2')
  const w = world({ ...theirs.kept() })
  await w.unsent.send()
  theirs.close()
  assert.deepEqual([w.calls, unsentIn(theirs.kept()).length], [[], 0])
  assert.equal(unsentIn(storedDrafts(storage, 'acct_1')).length, 1)
  const back = world({ ...open('acct_1').kept() })
  await back.unsent.send()
  assert.deepEqual(back.server, ['a'])
})

test('text under such a key that can’t be read is left alone', () => {
  assert.deepEqual(unsentIn({ 'factory:result-unsent:r:c:x': '{', 'factory:result:r:c': '{"status":"failed","note":"typed"}' }), [])
})
