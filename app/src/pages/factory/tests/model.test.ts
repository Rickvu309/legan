import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestCase, TestResult, TestRun, TestStatus } from '../../../../../shared/index.ts'
import { asRecorded, awaitsConfirm, changedSince, countsAs, countsOf, coverageOf, criteriaMoved, csvOf, lastOf, latestIds, nextToTest, passesToConfirm, readyAgain, resultIn, resultsOf, runState, standingsOf, waitingFor, whenOf, type Fix, type Orders } from './model.ts'
import { movedStep, pastedSteps, withLastEmpty } from './steps.ts'

const at = (minute: number) => `2027-01-10T08:${String(minute).padStart(2, '0')}:00.000Z`
const testCase = (id: string, extra: Partial<TestCase> = {}): TestCase => ({ id, key: id.toUpperCase(), project: 'p', title: `Case ${id}`, body: [], preconditions: '', steps: [], requirement: 'r', criterion: 'c1', labels: [], createdAt: at(0), ...extra })
const run = (id: string, cases: string[], extra: Partial<TestRun> = {}): TestRun => ({ id, key: id, project: 'p', title: id, body: [], cases, attempt: null, completedAt: null, createdAt: at(0), ...extra })
const result = (of: string, id: string, status: TestStatus, minute: number, extra: Partial<TestResult> = {}): TestResult => ({ id: `${of}:${id}:${minute}`, project: 'p', run: of, case: id, status, step: null, note: '', files: [], tested: { title: `Case ${id}`, preconditions: '', steps: [] }, by: 'me', recordedAt: at(minute), at: at(minute), ...extra })
const orders = (state: Fix['change']['state']): Orders => new Map([['w', { id: 'w', change: { state, pull: state === 'none' ? null : { number: 57, state } } } as Fix]])
const NO_ORDERS: Orders = new Map()
const NO_RUNS: ReadonlySet<string> = new Set()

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
  assert.equal(lastOf(resultsOf([failed, passed, undo]), 'a', NO_RUNS)?.id, 'f')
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
  for (const state of ['merged', 'closed'] as const) assert.equal(waitingFor(failed, orders(state)), null)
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
  const state = (...list: TestResult[]) => coverageOf('c1', { id: 'r' }, cases, standingsOf(resultsOf(list), [], [])).state
  assert.equal(coverageOf('c9', { id: 'r' }, cases, standingsOf(resultsOf([]), [], [])).state, 'none')
  assert.equal(state(result('one', 'a', 'passed', 1)), 'untested')
  assert.equal(state(result('one', 'a', 'passed', 1), result('one', 'b', 'passed', 2)), 'passed')
  assert.equal(state(result('one', 'a', 'passed', 1), result('two', 'a', 'failed', 3), result('one', 'b', 'passed', 2)), 'failed')
})

test('the last result of a case skips a run where it was cleared', () => {
  const results = resultsOf([result('one', 'a', 'passed', 1), result('two', 'a', 'failed', 2), result('two', 'a', 'untested', 3)])
  assert.equal(lastOf(results, 'a', NO_RUNS)?.run, 'one')
})

const requirement = (...texts: string[]) => ({ id: 'r', criteria: texts.map((text, i) => ({ id: `c${i + 1}`, text })) })
const tested = (criterion?: string | null) => ({ tested: { title: 'Case a', preconditions: '', steps: [], ...(criterion !== undefined && { criterion }) } })

test('a pass counts only for the text it was tested with: the case, its criterion, and the criterion it is linked to', () => {
  const standing = (now: TestCase, criteria: ReturnType<typeof requirement>, one: TestResult) => {
    const last = standingsOf(resultsOf([one]), [], [criteria])(now)
    return [last.result?.status, last.changed, countsAs(last), coverageOf('c1', { id: 'r' }, [now], standingsOf(resultsOf([one]), [], [criteria])).state]
  }
  const passed = result('one', 'a', 'passed', 1, tested('Paid'))
  assert.deepEqual(standing(testCase('a'), requirement('Paid'), passed), ['passed', false, 'passed', 'passed'])
  assert.deepEqual(standing(testCase('a', { title: 'Another title' }), requirement('Paid'), passed), ['passed', true, 'untested', 'untested'])
  assert.deepEqual(standing(testCase('a'), requirement('Paid today'), passed), ['passed', true, 'untested', 'untested'])
  assert.deepEqual(standing(testCase('a'), requirement(), passed), ['passed', true, 'untested', 'untested'])
  assert.deepEqual(standing(testCase('a', { criterion: 'c2' }), requirement('Paid', 'Void'), passed), ['passed', true, 'untested', 'none'])
  assert.deepEqual(standing(testCase('a', { requirement: null, criterion: null }), requirement('Paid'), passed), ['passed', true, 'untested', 'none'])
  assert.deepEqual(standing(testCase('a'), requirement('Paid'), result('one', 'a', 'passed', 1, tested(null))), ['passed', true, 'untested', 'untested'])
  assert.equal(countsOf(run('one', ['a']), resultsOf([passed])).passed, 1)
})

test('a failure, a block and a skip stay when the text changes', () => {
  for (const status of ['failed', 'blocked', 'skipped'] as const) {
    const last = standingsOf(resultsOf([result('one', 'a', status, 1, tested('Paid'))]), [], [requirement('Void')])(testCase('a', { title: 'Another title' }))
    assert.deepEqual([last.changed, countsAs(last)], [false, status])
  }
})

test('a result from before criteria were kept is compared by the text of its case alone', () => {
  const old = result('one', 'a', 'passed', 1, tested())
  const changed = (now: TestCase) => standingsOf(resultsOf([old]), [], [requirement('Anything')])(now).changed
  assert.deepEqual([changed(testCase('a')), changed(testCase('a', { preconditions: 'An invoice' }))], [false, true])
})

test('an archived run counts for nothing outside itself, and restoring it brings its result back', () => {
  const results = resultsOf([result('one', 'a', 'failed', 1), result('two', 'a', 'passed', 2)])
  const last = (archivedAt: string | null) => standingsOf(results, [run('one', ['a']), run('two', ['a'], { archivedAt })], [])(testCase('a', { criterion: null })).result?.status
  assert.deepEqual([last(at(9)), last(null)], ['failed', 'passed'])
  assert.equal(resultIn(results, 'two', 'a')?.status, 'passed')
})

test('a case edited after a result is noticed, whatever the ids of its steps', () => {
  const one = result('one', 'a', 'passed', 1, { tested: { title: 'Case a', preconditions: '', steps: [{ id: 's1', action: 'Pay', expected: '' }] } })
  assert.equal(changedSince(one, testCase('a', { steps: [{ id: 's9', action: 'Pay', expected: '' }] })), false)
  assert.equal(changedSince(one, testCase('a', { steps: [{ id: 's1', action: 'Pay it', expected: '' }] })), true)
})

test('the CSV keeps commas, quotes and lines in one cell, and never starts a formula', () => {
  const cases = new Map([['a', testCase('a', { title: '=HYPERLINK("x")' })]])
  const text = csvOf(run('one', ['a']), resultsOf([result('one', 'a', 'failed', 1, { note: 'Sai số tiền, "24.500"\nlần hai', tested: { title: '=HYPERLINK("x")', preconditions: '', steps: [] } })]), cases, { status: { passed: 'Passed', failed: 'Failed', blocked: 'Blocked', skipped: 'Skipped', untested: 'Untested' }, toConfirm: 'To confirm', person: () => 'Lan' })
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
const ONE = { id: 'r', criteria: [{ id: 'c1', text: 'One reminder.' }] }
const both = (last: TestResult[], text: string | null) => standingsOf(resultsOf(last), [], [ONE, { id: 'q', criteria: text === null ? [] : [{ id: 'c1', text }] }])
const first = (last: TestResult[], cases = [pair], text: string | null = PAID) => coverageOf('c1', { id: 'r' }, cases, both(last, text)).state
const second = (last: TestResult[], text: string | null = PAID, cases = [pair]) => coverageOf('c1', { id: 'q' }, cases, both(last, text)).state
const whole = (last: TestResult[], text: string | null = PAID) => countsAs(both(last, text)(pair))

test('a pass on a case with two criteria counts for both, and for the second only while its words are the same', () => {
  assert.deepEqual([first([]), second([])], ['untested', 'untested'])
  assert.deepEqual([first([passed(PAID)]), second([passed(PAID)])], ['passed', 'passed'])
  assert.deepEqual([first([passed(PAID)]), second([passed(PAID)], 'It is fast.')], ['passed', 'untested'])
  assert.equal(second([result('one', 'a', 'failed', 1)], 'It is fast.'), 'failed')
  assert.deepEqual([whole([passed(PAID)]), whole([passed(PAID)], 'It is fast.'), whole([passed(PAID)], null), whole([passed(null)], null)], ['passed', 'untested', 'untested', 'passed'])
})

test('a second criterion added after a pass was not tested by it', () => {
  assert.deepEqual([first([passed()]), second([passed()]), second([passed(null)])], ['passed', 'untested', 'untested'])
})

test('a result names each criterion that changed after it, and the words it was tested for', () => {
  const now = [ONE, { id: 'q', criteria: [{ id: 'c1', text: PAID }] }]
  const moved = (words: object) => criteriaMoved({ tested: { title: 'Case a', preconditions: '', steps: [], ...words } }, pair, now)
  assert.deepEqual(moved({ criterion: 'One reminder.', also: PAID }), [])
  assert.deepEqual(moved({ criterion: 'Two reminders.', also: 'It is fast.' }), [{ second: false, was: 'Two reminders.' }, { second: true, was: 'It is fast.' }])
  assert.deepEqual(moved({}), [{ second: true, was: null }])
})

test('a second criterion that went away leaves the first with its coverage', () => {
  assert.equal(first([passed(PAID)], [pair], null), 'passed')
  assert.equal(second([passed(PAID)], null), 'untested')
  assert.equal(coverageOf('c2', { id: 'q' }, [pair], both([passed(PAID)], PAID)).state, 'none')
})

test('a second link that can’t be read counts for nothing, and a second link alone never reads as the first', () => {
  for (const bad of ['x', 7, [], { requirement: 'q' }, { requirement: 1, criterion: 'c1' }]) {
    const cases = [testCase('a', { also: bad as never })]
    assert.deepEqual([first([passed(PAID)], cases), second([passed(PAID)], PAID, cases)], ['passed', 'none'])
  }
  assert.equal(second([passed()], PAID, [testCase('a', { requirement: null, criterion: null, also: { requirement: 'q', criterion: 'c1' } })]), 'untested')
})

const agent = { run: 'job', command: 'npm test', expected: 'No email.', exitCode: 0, log: 'file_1', durationMs: 900 }
const ran = (of: string, id: string, status: TestStatus, minute: number, extra: Partial<TestResult> = {}) => result(of, id, status, minute, { agent, ...extra })
const states = (list: TestResult[]) => {
  const results = resultsOf(list)
  const one = run('one', ['a'])
  return { counts: countsOf(one, results).passed, result: resultIn(results, 'one', 'a')?.status ?? null, waits: passesToConfirm(one, results).map(each => each.id) }
}

test('the server and the app read what a result counts for the same way', () => {
  const [app, server] = ['standing.ts', '../../../../server/src/modules/factory/standing.ts'].map(path => readFileSync(join(import.meta.dirname, '..', path), 'utf8'))
  assert.equal(app, server)
})

test('a pass of the agent counts for nothing until a person confirms it, and again for nothing when that is undone', () => {
  const pass = ran('one', 'a', 'passed', 1)
  const yes = result('one', 'a', 'passed', 2, { confirms: pass.id, after: [pass.id] })
  assert.deepEqual(states([pass]), { counts: 0, result: null, waits: [pass.id] })
  assert.deepEqual(states([pass, yes]), { counts: 1, result: 'passed', waits: [] })
  assert.deepEqual(states([pass, yes, result('one', 'a', 'untested', 3, { undoes: yes.id, after: [yes.id] })]), { counts: 0, result: null, waits: [pass.id] })
  assert.deepEqual(states([pass, result('one', 'a', 'untested', 3, { after: [pass.id] })]), { counts: 0, result: null, waits: [] })
})

test('a failure or a block of the agent counts at once, and its later pass doesn’t take that away', () => {
  for (const status of ['failed', 'blocked'] as const) {
    assert.equal(states([ran('one', 'a', status, 1)]).result, status)
    assert.deepEqual(states([ran('one', 'a', status, 1), ran('one', 'a', 'passed', 2)]), { counts: 0, result: status, waits: ['one:a:2'] })
  }
})

test('a run with passes that nobody confirmed doesn’t read as all passed, and its tests come up next', () => {
  const one = { ...run('one', ['a', 'b']), completedAt: at(9) }
  const results = resultsOf([result('one', 'a', 'passed', 1), ran('one', 'b', 'passed', 2)])
  assert.equal(runState(one, countsOf(one, results)), 'ended')
  assert.equal(nextToTest(run('one', ['a', 'b']), results, new Map()), 'b')
  const failedFirst = resultsOf([result('one', 'a', 'passed', 1), ran('one', 'b', 'failed', 2), ran('one', 'b', 'passed', 3)])
  assert.equal(nextToTest(run('one', ['a', 'b']), failedFirst, new Map()), 'b')
})

test('an earlier result of a person stands beside a pass that waits, and a criterion with only that pass counts as untested', () => {
  const testCase1 = testCase('a')
  const requirement = { id: 'r', criteria: [{ id: 'c1', text: 'One.' }] }
  const lastIn = (list: TestResult[], runs = [run('one', ['a']), run('two', ['a'])]) => standingsOf(resultsOf(list), runs, [requirement])(testCase1)
  const waits = ran('two', 'a', 'passed', 5)
  const only = lastIn([waits])
  assert.deepEqual([only.result, countsAs(only), awaitsConfirm(only)], [null, 'untested', true])
  for (const status of ['passed', 'failed'] as const) {
    const both = lastIn([result('one', 'a', status, 1), waits])
    assert.deepEqual([both.result?.status, countsAs(both), both.toConfirm?.id, awaitsConfirm(both)], [status, status, waits.id, false])
  }
  assert.equal(coverageOf('c1', requirement, [testCase1], testCase2 => lastIn([waits].filter(() => testCase2.id === 'a'))).state, 'untested')
  assert.equal(awaitsConfirm(lastIn([waits], [{ ...run('two', ['a']), archivedAt: at(9) }])), false)
  assert.equal(awaitsConfirm(asRecorded(null)), false)
})

test('the export says that a pass waits, and that the agent ran it', () => {
  const words = { status: { passed: 'Passed', failed: 'Failed', blocked: 'Blocked', skipped: 'Skipped', untested: 'Untested' }, toConfirm: 'Not confirmed', person: (one: TestResult) => one.agent ? 'Agent' : 'Lan' }
  const row = (list: TestResult[]) => csvOf(run('one', ['a']), resultsOf(list), new Map([['a', testCase('a')]]), words).split('\r\n')[1]
  assert.match(row([ran('one', 'a', 'passed', 1)]) ?? '', /,Not confirmed,,,Agent,/)
  assert.match(row([ran('one', 'a', 'passed', 1), result('one', 'a', 'passed', 2, { confirms: 'one:a:1' })]) ?? '', /,Passed,,,Lan,/)
})

test('a result this page does not know never counts as passed: not for a case, a criterion or a run', () => {
  const newer = 'newer_result' as TestStatus
  const results = resultsOf([result('one', 'a', 'passed', 1), result('one', 'b', newer, 2)])
  const [a, b] = [testCase('a'), testCase('b')]
  const ended = run('one', ['a', 'b'], { completedAt: at(9) })
  const counts = countsOf(ended, results)
  assert.equal(countsAs(asRecorded(resultIn(results, 'one', 'b'))), 'untested')
  assert.equal(coverageOf(b.criterion!, { id: 'r' }, [a, b], one => asRecorded(resultIn(results, 'one', one.id))).state, 'untested')
  assert.deepEqual([counts.passed, counts.untested, runState(ended, counts)], [1, 1, 'ended'])
})
