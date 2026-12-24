import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestCase, TestResult, TestRun, TestStatus } from '../../../../../shared/index.ts'
import { changedSince, countsOf, coverageOf, csvOf, lastOf, latestIds, nextToTest, readyAgain, resultIn, resultsOf, runState, waitingFor, whenOf, type Fix, type Orders } from './model.ts'
import { movedStep, pastedSteps, withLastEmpty } from './steps.ts'

const at = (minute: number) => `2027-01-10T08:${String(minute).padStart(2, '0')}:00.000Z`
const testCase = (id: string, extra: Partial<TestCase> = {}): TestCase => ({ id, key: id.toUpperCase(), project: 'p', title: `Case ${id}`, body: [], preconditions: '', steps: [], requirement: 'r', criterion: 'c1', labels: [], createdAt: at(0), ...extra })
const run = (id: string, cases: string[], extra: Partial<TestRun> = {}): TestRun => ({ id, key: id, project: 'p', title: id, body: [], cases, attempt: null, completedAt: null, createdAt: at(0), ...extra })
const result = (of: string, id: string, status: TestStatus, minute: number, extra: Partial<TestResult> = {}): TestResult => ({ id: `${of}:${id}:${minute}`, project: 'p', run: of, case: id, status, step: null, note: '', files: [], tested: { title: `Case ${id}`, preconditions: '', steps: [] }, by: 'me', recordedAt: at(minute), at: at(minute), ...extra })
const orders = (state: Fix['change']['state']): Orders => new Map([['w', { id: 'w', change: { state, pull: state === 'none' ? null : { number: 57, state } } } as Fix]])
const NO_ORDERS: Orders = new Map()

test('the newest result of a case counts, the earlier ones are kept, and clearing makes it untested again', () => {
  const release = run('one', ['a', 'b'])
  const list = [result('one', 'a', 'failed', 1), result('one', 'a', 'passed', 2), result('one', 'b', 'passed', 3), result('one', 'b', 'untested', 4)]
  const results = resultsOf(list)
  assert.equal(resultIn(results, 'one', 'a')?.status, 'passed')
  assert.equal(results.run('one').get('a')?.length, 2)
  assert.deepEqual(countsOf(release, results), { passed: 1, failed: 0, blocked: 0, skipped: 0, untested: 1 })
})

const unsent = (one: TestResult): TestResult => { const { at: _at, ...rest } = one; return rest }
const ahead = at(50)
const behind = at(1)
const now = (...list: TestResult[]) => resultIn(resultsOf(list), 'one', 'a')?.status

test('of two devices whose clocks disagree, the result the server got last counts, whichever clock is wrong', () => {
  const failed = (clock: string) => result('one', 'a', 'failed', 20, { id: 'f', recordedAt: clock, at: at(20) })
  const passed = (clock: string) => result('one', 'a', 'passed', 21, { id: 'p', recordedAt: clock, at: at(21) })
  assert.equal(now(failed(ahead), passed(behind)), 'passed')
  assert.equal(now(failed(behind), passed(ahead)), 'passed')
  assert.equal(now(passed(behind), failed(ahead)), 'passed')
})

test('a result recorded offline counts at once on its own device, and again once it is sent, whatever its clock says', () => {
  const failed = result('one', 'a', 'failed', 20, { id: 'f', recordedAt: ahead, at: at(20) })
  const offline = unsent(result('one', 'a', 'passed', 1, { id: 'p', recordedAt: behind, after: ['f'] }))
  assert.equal(now(failed, offline), 'passed')
  const meanwhile = result('one', 'a', 'blocked', 25, { id: 'b' })
  assert.equal(now(failed, meanwhile), 'blocked')
  assert.equal(now(failed, offline, meanwhile), 'passed')
  assert.equal(now(failed, { ...offline, at: at(30) }, meanwhile), 'passed')
})

test('two results sent in one go keep the order they were recorded in, and the history keeps every one', () => {
  const first = result('one', 'a', 'failed', 9, { id: 'z', at: at(30) })
  const second = result('one', 'a', 'passed', 2, { id: 'a', at: at(30), after: ['z'] })
  assert.deepEqual(resultsOf([first, second]).run('one').get('a')?.map(one => one.id), ['a', 'z'])
  assert.deepEqual(latestIds([first, second]), ['a'])
})

test('undo takes back the result it names and nothing else: an earlier failure counts again, and the history keeps all three', () => {
  const failed = result('one', 'a', 'failed', 1, { id: 'f' })
  const passed = result('one', 'a', 'passed', 2, { id: 'p', after: ['f'] })
  const undo = result('one', 'a', 'untested', 3, { id: 'u', after: ['p'], undoes: 'p' })
  assert.equal(now(failed, passed, undo), 'failed')
  assert.equal(now(passed, undo), undefined)
  assert.deepEqual(resultsOf([failed, passed, undo]).history('a').map(one => one.id), ['u', 'p', 'f'])
  assert.equal(lastOf(resultsOf([failed, passed, undo]), 'a')?.id, 'f')
  assert.equal(now(failed, passed, undo, result('one', 'a', 'blocked', 4, { after: ['u'] })), 'blocked')
  assert.equal(countsOf(run('one', ['a']), resultsOf([passed, undo])).untested, 1)
})

test('the time shown is the person’s, unless their clock runs ahead of the server', () => {
  const sent = result('one', 'a', 'passed', 30)
  assert.equal(whenOf({ ...sent, recordedAt: at(5) }), at(5))
  assert.equal(whenOf({ ...sent, recordedAt: at(50) }), at(30))
  assert.equal(whenOf(unsent({ ...sent, recordedAt: at(50) })), at(50))
})

test('a result recorded for a case that was never in the list of the run still shows', () => {
  assert.equal(countsOf(run('one', ['a']), resultsOf([result('one', 'b', 'failed', 1)])).failed, 1)
})

test('a run says all passed only when it ended and every case passed', () => {
  const ended = run('one', ['a', 'b'], { completedAt: at(9) })
  const state = (...list: TestResult[]) => runState(ended, countsOf(ended, resultsOf(list)))
  assert.equal(state(result('one', 'a', 'passed', 1)), 'ended')
  assert.equal(state(result('one', 'a', 'passed', 1), result('one', 'b', 'passed', 2)), 'passed')
  assert.equal(state(result('one', 'a', 'passed', 1), result('one', 'b', 'failed', 2)), 'failed')
  assert.equal(runState(run('one', ['a']), countsOf(run('one', ['a']), resultsOf([result('one', 'a', 'passed', 1)]))), 'running')
})

test('a failed case is ready to test again once its fix is merged, and stays failed', () => {
  const failed = result('one', 'a', 'failed', 1, { workOrder: 'w' })
  assert.equal(readyAgain(failed, orders('none')), false)
  assert.equal(readyAgain(failed, orders('merged')), true)
  assert.equal(resultIn(resultsOf([failed]), 'one', 'a')?.status, 'failed')
  assert.equal(readyAgain(result('one', 'a', 'failed', 2), orders('merged')), false)
})

test('until the fix is merged the case waits for its pull request, and a closed one promises nothing', () => {
  const failed = result('one', 'a', 'failed', 1, { workOrder: 'w' })
  assert.equal(waitingFor(failed, orders('open'))?.number, 57)
  assert.equal(readyAgain(failed, orders('open')), false)
  for (const state of ['none', 'merged', 'closed'] as const) assert.equal(waitingFor(failed, orders(state)), null)
  assert.equal(waitingFor(result('one', 'a', 'passed', 2, { workOrder: 'w' }), orders('open')), null)
})

test('the next case is the first untested one after this one, then round to the start, then what is ready to test again', () => {
  const release = run('one', ['a', 'b', 'c'])
  assert.equal(nextToTest(release, resultsOf([]), NO_ORDERS), 'a')
  assert.equal(nextToTest(release, resultsOf([result('one', 'b', 'passed', 1)]), NO_ORDERS, 'b'), 'c')
  assert.equal(nextToTest(release, resultsOf([result('one', 'c', 'passed', 1)]), NO_ORDERS, 'c'), 'a')
  const all = ['a', 'b', 'c'].map((id, i) => result('one', id, id === 'a' ? 'failed' : 'passed', i, id === 'a' ? { workOrder: 'w' } : {}))
  assert.equal(nextToTest(release, resultsOf(all), orders('merged')), 'a')
  assert.equal(nextToTest(release, resultsOf(all), orders('open')), null)
})

test('a criterion is passed only when every case that checks it passed last time', () => {
  const cases = [testCase('a'), testCase('b'), testCase('c', { criterion: 'c2' })]
  const requirement = { id: 'r', criteria: [{ id: 'c1', text: 'Paid.' }] }
  const state = (...list: TestResult[]) => coverageOf('c1', requirement, cases, resultsOf(list)).state
  assert.equal(coverageOf('c9', requirement, cases, resultsOf([])).state, 'none')
  assert.equal(state(result('one', 'a', 'passed', 1)), 'untested')
  assert.equal(state(result('one', 'a', 'passed', 1), result('one', 'b', 'passed', 2)), 'passed')
  assert.equal(state(result('one', 'a', 'passed', 1), result('two', 'a', 'failed', 3), result('one', 'b', 'passed', 2)), 'failed')
})

test('the last result of a case skips a run where it was cleared', () => {
  const results = resultsOf([result('one', 'a', 'passed', 1), result('two', 'a', 'failed', 2), result('two', 'a', 'untested', 3)])
  assert.equal(lastOf(results, 'a')?.run, 'one')
})

test('a case edited after a result is noticed, whatever the ids of its steps', () => {
  const one = result('one', 'a', 'passed', 1, { tested: { title: 'Case a', preconditions: '', steps: [{ id: 's1', action: 'Pay', expected: '' }] } })
  assert.equal(changedSince(one, testCase('a', { steps: [{ id: 's9', action: 'Pay', expected: '' }] })), false)
  assert.equal(changedSince(one, testCase('a', { steps: [{ id: 's1', action: 'Pay it', expected: '' }] })), true)
})

test('the CSV keeps commas, quotes and lines in one cell, and never starts a formula', () => {
  const cases = new Map([['a', testCase('a', { title: '=HYPERLINK("x")' })]])
  const text = csvOf(run('one', ['a']), resultsOf([result('one', 'a', 'failed', 1, { note: 'Sai số tiền, "24.500"\nlần hai', tested: { title: '=HYPERLINK("x")', preconditions: '', steps: [] } })]), cases, { status: { passed: 'Passed', failed: 'Failed', blocked: 'Blocked', skipped: 'Skipped', untested: 'Untested' }, person: () => 'Lan' })
  assert.ok(text.includes(`"'=HYPERLINK(""x"")"`))
  assert.ok(text.includes('"Sai số tiền, ""24.500""\nlần hai"'))
})

test('steps pasted from a document keep each expected result with its step', () => {
  let n = 0
  const steps = pastedSteps('1. Open the order.\n   Expected: It opens.\n2) Press Pay\n**Kết quả mong đợi:** Đã trả', () => `s${++n}`)
  assert.deepEqual(steps, [{ id: 's1', action: 'Open the order.', expected: 'It opens.' }, { id: 's2', action: 'Press Pay', expected: 'Đã trả' }])
  assert.deepEqual(movedStep(steps, 's2', -1)?.map(one => one.id), ['s2', 's1'])
  assert.equal(withLastEmpty(steps, () => 'new').length, 3)
})

const PAID = 'A client who has paid gets no reminder.'
const pair = testCase('a', { also: { requirement: 'q', criterion: 'c1' } })
const passed = (also?: string | null) => result('one', 'a', 'passed', 1, { tested: { title: 'Case a', preconditions: '', steps: [], ...(also !== undefined && { also }) } })
const first = (last: TestResult[], cases = [pair]) => coverageOf('c1', { id: 'r', criteria: [{ id: 'c1', text: 'One reminder.' }] }, cases, resultsOf(last)).state
const second = (last: TestResult[], text = PAID, cases = [pair]) => coverageOf('c1', { id: 'q', criteria: [{ id: 'c1', text }] }, cases, resultsOf(last)).state

test('a pass on a case with two criteria counts for both, and for the second only while its words are the same', () => {
  assert.deepEqual([first([]), second([])], ['untested', 'untested'])
  assert.deepEqual([first([passed(PAID)]), second([passed(PAID)])], ['passed', 'passed'])
  assert.deepEqual([first([passed(PAID)]), second([passed(PAID)], 'It is fast.')], ['passed', 'untested'])
  assert.equal(second([result('one', 'a', 'failed', 1)], 'It is fast.'), 'failed')
})

test('a second criterion added after a pass was not tested by it', () => {
  assert.deepEqual([first([passed()]), second([passed()]), second([passed(null)])], ['passed', 'untested', 'untested'])
})

test('a second criterion that went away leaves the first with its coverage', () => {
  assert.equal(first([passed(PAID)]), 'passed')
  assert.equal(coverageOf('c1', { id: 'q', criteria: [] }, [pair], resultsOf([passed(PAID)])).state, 'untested')
  assert.equal(coverageOf('c2', { id: 'q', criteria: [{ id: 'c2', text: 'Another.' }] }, [pair], resultsOf([passed(PAID)])).state, 'none')
})

test('a second link that can’t be read counts for nothing, and a second link alone never reads as the first', () => {
  for (const bad of ['x', 7, [], { requirement: 'q' }, { requirement: 1, criterion: 'c1' }]) {
    const cases = [testCase('a', { also: bad as never })]
    assert.deepEqual([first([passed(PAID)], cases), second([passed(PAID)], PAID, cases)], ['passed', 'none'])
  }
  assert.equal(second([passed()], PAID, [testCase('a', { requirement: null, criterion: null, also: { requirement: 'q', criterion: 'c1' } })]), 'untested')
})
