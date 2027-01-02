import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QueuedCause } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import { CANT_START_MS, decide, FULL_MS, LIMIT_WAIT_MS, LOST_MS, PERSON_FIRST_MS, type Decision, type MainRun, type SubRun, type Told } from './decide.ts'

const now = new Date('2026-12-31T10:00:00Z')
const ago = (ms: number) => new Date(now.getTime() - ms)
const main = (more: Partial<MainRun> = {}): MainRun => ({ isOpen: true, state: 'done', goesOn: false, stopAsked: false, isWake: false, limitedWakes: [], withdrawnAt: null, waits: false, isAtLimit: false, until: null, endedAt: ago(500), isReported: true, isWaitTold: false, ...more })
let n = 0
const sub = (state: SubRun['state'], more: Partial<SubRun> = {}): SubRun => {
  const run = `run_${++n}` as RunId
  return { run, session: `sub-${n}`, state, isNewest: true, isAsked: true, each: false, cause: null, createdAt: ago(1000), lostAt: null, losses: 0, waitsSince: null, stoppedBy: null, question: state === 'waiting_input' ? 'main' : null, askedPerson: false, endedAt: ago(400), isReported: false, isHeld: false, told: [], ...more }
}
const look = (about: Partial<MainRun>, ...subs: SubRun[]): Decision => decide(main(about), subs, now)
const told = (what: Told['what'], counts: Told['counts'] = 'yes') => ({ told: [{ what, counts }] })
const whats = (decision: Decision) => decision.ready.map(({ what }) => what)
const brief = ({ start, withdraw, goesOn, ready }: Decision) => ({ start, withdraw, goesOn, ready: ready.length })

test('the main chat goes on when the last one ended, with all of them, and not before', () => {
  assert.deepEqual(brief(look({}, sub('done'), sub('running'))), { start: false, withdraw: false, goesOn: 'when_done', ready: 1 })
  const all = look({}, sub('done'), sub('done'), sub('stopped', { stoppedBy: 'person' }))
  assert.equal(all.start, true)
  assert.deepEqual(whats(all), ['done', 'done', 'stopped'])
})

test('it goes on at once when one failed, asks, is lost or can’t start, and gets what is ready', () => {
  for (const early of [sub('failed'), sub('waiting_input'), sub('lost', { lostAt: ago(LOST_MS) }), sub('queued', { cause: 'plan_limit', createdAt: ago(CANT_START_MS) })]) {
    const decision = look({}, early, sub('done'), sub('running'))
    assert.equal(decision.start, true, early.state)
    assert.equal(decision.ready.length, 2)
  }
})

test('one that is told to go on after each doesn’t wait for the others', () => {
  assert.equal(look({}, sub('done', { each: true }), sub('running')).start, true)
})

test('what was told stands, and the rest still comes later', () => {
  assert.deepEqual(brief(look({}, sub('failed', told('failed')), sub('running'))), { start: false, withdraw: false, goesOn: 'when_done', ready: 0 })
  assert.deepEqual(whats(look({}, sub('failed', told('failed')), sub('done'))), ['done'])
  assert.deepEqual(brief(look({}, sub('done', told('done')))), { start: false, withdraw: false, goesOn: null, ready: 0 })
})

test('lost contact that came back and ended is told again, with its answer', () => {
  assert.equal(look({}, sub('done', told('lost'))).start, true)
})

test('a sub-agent that asks isn’t over: the others wait for it', () => {
  assert.deepEqual(brief(look({}, sub('waiting_input', { ...told('asks'), askedPerson: true }), sub('done'))), { start: false, withdraw: false, goesOn: 'when_done', ready: 1 })
})

test('one that is lost or can’t start holds nothing back once it was told', () => {
  assert.equal(look({}, sub('lost', { lostAt: ago(LOST_MS), ...told('lost') }), sub('done')).start, true)
  assert.equal(look({}, sub('queued', { cause: 'sign_in', createdAt: ago(CANT_START_MS), ...told('cant_start') }), sub('done')).start, true)
})

const since = (ms: number) => look({}, sub('queued', { cause: 'chosen_offline', createdAt: ago(CANT_START_MS * 9), waitsSince: ago(ms) }))

test('“can’t start” counts from the moment something came in the way, not from the start', () => {
  assert.deepEqual([since(CANT_START_MS - 1).start, since(CANT_START_MS - 1).lookAt, since(CANT_START_MS).start], [false, new Date(now.getTime() + 1), true])
})

const FREE: ReadonlySet<QueuedCause> = new Set(['computer_full'])
const CAUSES: Record<QueuedCause, true> = { no_computer: true, all_offline: true, agent_not_ready: true, chosen_removed: true, chosen_offline: true, chosen_not_ready: true, still_held: true, all_paused: true, chosen_paused: true, sign_in: true, source_gone: true, hub_off: true, hub_limit: true, computer_full: true, plan_limit: true }

test('every cause to wait is told within 2 minutes, only a full computer after 10', () => {
  for (const cause of Object.keys(CAUSES) as QueuedCause[]) {
    const [ms, what] = FREE.has(cause) ? [FULL_MS, 'full'] : [CANT_START_MS, 'cant_start']
    assert.ok(FREE.has(cause) || ms + 15_000 <= 120_000)
    const early = look({}, sub('queued', { cause, createdAt: ago(ms - 1) }))
    assert.deepEqual([early.start, early.lookAt?.getTime()], [false, now.getTime() + 1], cause)
    const due = look({}, sub('queued', { cause, createdAt: ago(ms) }))
    assert.deepEqual([due.start, whats(due)], [true, [what]], cause)
    assert.equal(look({}, sub('queued', { cause, createdAt: ago(ms * 9), ...told(what as Told['what']) })).start, false, 'told once')
  }
})

test('contact that was lost for less than a minute starts nothing, and Legan looks again', () => {
  const decision = look({}, sub('lost', { lostAt: ago(LOST_MS - 1) }))
  assert.deepEqual([decision.start, decision.lookAt?.getTime(), decision.goesOn], [false, now.getTime() + 1, 'when_done'])
})

test('a main chat that works, asks, was stopped, is lost or closed starts nothing', () => {
  const table: Array<[Partial<MainRun>, Decision['goesOn']]> = [
    [{ state: 'running', goesOn: true }, null], [{ state: 'queued', goesOn: true }, null], [{ state: 'stopping', goesOn: true }, null], [{ state: 'lost', goesOn: true }, null],
    [{ state: 'waiting_input', goesOn: true }, null], [{ state: 'waiting_input' }, 'after_your_answer'], [{ state: 'stopped' }, 'with_your_message'], [{ state: 'lost' }, 'with_your_message'], [{ isOpen: false }, 'with_your_message'],
  ]
  for (const [about, goesOn] of table) assert.deepEqual(brief(look(about, sub('failed'))), { start: false, withdraw: false, goesOn, ready: 1 }, JSON.stringify(about))
})

test('a wake-up that failed starts no other until the person writes, and the page can say so', () => {
  assert.deepEqual(brief(look({ state: 'failed', isWake: true }, sub('done'), sub('running'))), { start: false, withdraw: false, goesOn: 'with_your_message', ready: 1 })
  assert.equal(look({ state: 'failed' }, sub('done')).start, true, 'a request of the person that failed is followed by one')
})

test('what a failed turn was given travels again but starts nothing', () => {
  assert.deepEqual(brief(look({ state: 'failed' }, sub('done', told('done', 'unread')))), { start: false, withdraw: false, goesOn: 'with_your_message', ready: 1 })
  assert.equal(look({}, sub('done', told('done', 'no'))).start, true)
})

test('at its plan limit the main chat waits for the end of the limit, then gets everything in one turn', () => {
  const until = new Date(now.getTime() + 5000)
  const subs = [sub('done'), sub('failed')]
  const waiting = look({ state: 'failed', isAtLimit: true, until, endedAt: ago(LIMIT_WAIT_MS) }, ...subs)
  assert.deepEqual([waiting.start, waiting.goesOn, waiting.until, waiting.lookAt], [false, 'at_limit_end', until, until])
  const over = decide(main({ state: 'failed', isWake: true, isAtLimit: true, until: ago(0), endedAt: ago(LIMIT_WAIT_MS) }), subs, now)
  assert.deepEqual(brief(over), { start: true, withdraw: false, goesOn: null, ready: 2 })
  assert.equal(look({ state: 'failed', isAtLimit: true }, ...subs).goesOn, 'with_your_message', 'nobody knows when it ends')
})

test('a wake-up that waits for its computer is taken back for something new, one that begins is not', () => {
  const waiting = { state: 'queued' as const, goesOn: true, isWake: true, waits: true }
  assert.deepEqual(brief(look(waiting, sub('failed'))), { start: true, withdraw: true, goesOn: null, ready: 1 })
  assert.equal(look({ ...waiting, waits: false }, sub('failed')).withdraw, false)
  assert.equal(look({ ...waiting, isWake: false }, sub('failed')).withdraw, false, 'a message of the person stays')
  assert.equal(look(waiting, sub('failed', told('failed'))).withdraw, false)
})

test('a message of the person to a sub-agent wakes nobody and is told with the next turn', () => {
  const own = sub('done', { isAsked: false })
  assert.deepEqual(brief(look({}, own)), { start: false, withdraw: false, goesOn: 'with_your_message', ready: 1 })
  assert.equal(look({}, sub('running', { isAsked: false }), sub('done')).start, true, 'the main chat doesn’t wait for it')
})

test('who stopped a sub-agent decides whether the main chat goes on', () => {
  assert.equal(look({}, sub('stopped', { stoppedBy: 'person' })).start, true)
  assert.deepEqual(brief(look({}, sub('stopped', { stoppedBy: 'with_main' }))), { start: false, withdraw: false, goesOn: 'with_your_message', ready: 1 })
  assert.equal(look({}, sub('stopped', { stoppedBy: 'main_agent' })).ready.length, 0)
})

test('an older answer that was never told is not lost, an older question is', () => {
  assert.deepEqual(whats(look({}, sub('done', { isNewest: false }), sub('waiting_input', { isNewest: false }), sub('done'))), ['done', 'done'])
})

test('what was held back from a turn with the web starts the next turn, whoever asked for it', () => {
  for (const held of [sub('done', { isHeld: true }), sub('done', { isHeld: true, isAsked: false }), sub('done', { isHeld: true, ...told('done', 'unread') })]) assert.equal(look({}, held, sub('running')).start, true)
  assert.equal(look({}, sub('done', { isHeld: true, ...told('done') })).start, false)
})

test('a question goes to the main chat first, then once to the person', () => {
  const asks = sub('waiting_input')
  assert.deepEqual([look({}, asks).start, look({}, asks).askPerson], [true, []])
  const open = { ...asks, ...told('asks') }
  assert.deepEqual(look({ state: 'running', goesOn: true }, open).askPerson, [], 'the main chat works on it')
  assert.deepEqual(look({ isWake: true }, open).askPerson, [asks.run], 'its turn ended without an answer')
  assert.deepEqual(look({ state: 'waiting_input' }, open).askPerson, [], 'the main chat asks the person itself')
  assert.deepEqual(look({ isWake: true }, { ...open, askedPerson: true }).askPerson, [])
})

test('a question goes to the person at once when the main chat can’t be woken', () => {
  const asks = sub('waiting_input')
  for (const about of [{ isOpen: false }, { state: 'stopped' }, { state: 'failed', isWake: true }, { isAtLimit: true }, { until: new Date(now.getTime() + 1) }, { state: 'queued', goesOn: true, waits: true }] as Partial<MainRun>[]) {
    assert.deepEqual(look(about, asks).askPerson, [asks.run], JSON.stringify(about))
  }
})

test('a question about rights goes to the person whatever the main chat does, and never wakes it', () => {
  const asks = sub('waiting_input', { question: 'person' })
  for (const about of [{}, { state: 'running', goesOn: true }, { state: 'waiting_input' }, { isOpen: false }] as Partial<MainRun>[]) {
    const decision = look(about, asks)
    assert.deepEqual([decision.start, decision.askPerson], [false, [asks.run]], JSON.stringify(about))
  }
})

test('it is reported only when nothing works and nothing is still to come', () => {
  const news = { isReported: false }
  const reports = (about: Partial<MainRun>, ...subs: SubRun[]) => look({ ...news, ...about }, ...subs).report
  assert.deepEqual([reports({}), reports({}, sub('done', told('done')))], [true, true])
  assert.deepEqual([reports({}, sub('running')), reports({ isOpen: false }, sub('running')), reports({ state: 'failed', isWake: true }, sub('running'))], [false, false, false])
  assert.deepEqual([reports({ state: 'running', goesOn: true }), reports({ state: 'waiting_input' }), reports({ state: 'stopped' }, sub('done'))], [false, false, false])
  assert.equal(reports({ until: new Date(now.getTime() + 1) }, sub('done')), false, 'a turn comes when the limit ends')
  assert.equal(look({}, sub('done', told('done'))).report, false, 'it was reported')
  const failed = { state: 'failed', isWake: true } as const
  assert.deepEqual([{}, { isReported: true }, { endedAt: ago(600) }, { stoppedBy: 'with_main' as const }, told('done', 'unread')].map(more => look(failed, sub('done', more)).report), [true, false, false, false, false])
})

test('a turn that the person asked to stop starts no other turn, whatever it ended as', () => {
  for (const state of ['done', 'failed', 'stopped', 'lost'] as const) {
    assert.deepEqual(brief(look({ state, stopAsked: true }, sub('done'), sub('failed'))), { start: false, withdraw: false, goesOn: 'with_your_message', ready: 2 }, state)
  }
  assert.equal(look({ stopAsked: true, isReported: false }, sub('done')).report, true)
})

const ended = (minutes: number) => sub('done', { endedAt: ago(minutes * 60_000) })
const limited = (wakes: readonly number[], endedMinutes: number, more: Partial<MainRun> = {}): Partial<MainRun> =>
  ({ state: 'failed', isWake: wakes.length > 0, isAtLimit: true, isReported: false, until: ago(60_000 * 60), limitedWakes: wakes.map(minutes => ago(minutes * 60_000)), endedAt: ago(endedMinutes * 60_000), ...more })

test('a turn after a plan limit waits at least 5 minutes and each next one twice as long, and after 3 failures with the same results the person is told', () => {
  for (const [wakes, wait] of [[[], 1], [[10], 2], [[30, 20], 4]] as const) {
    assert.equal(look(limited(wakes, 5 * wait - 1), ended(60)).start, false)
    assert.equal(look(limited(wakes, 5 * wait - 1), ended(60)).lookAt?.getTime(), now.getTime() + 60_000)
    assert.equal(look(limited(wakes, 5 * wait), ended(60)).start, true, `${wakes.length}`)
  }
  const over = look(limited([50, 40, 30], 25), ended(60))
  assert.deepEqual([over.start, over.report, over.goesOn, over.lookAt], [false, true, 'with_your_message', null])
  assert.equal(look(limited([50, 40, 30], 25, { isReported: true }), ended(60)).report, false)
  assert.equal(look(limited([50, 40, 30], 25), ended(60), ended(20)).start, true, 'a new result counts from the start')
  assert.equal(LIMIT_WAIT_MS, 300_000)
})

test('after the person took a wake-up back, their message goes first', () => {
  const first = look({ withdrawnAt: ago(PERSON_FIRST_MS - 1) }, sub('done'))
  assert.deepEqual([first.start, first.lookAt], [false, new Date(now.getTime() + 1)])
  assert.equal(look({ withdrawnAt: ago(PERSON_FIRST_MS) }, sub('done')).start, true)
})

test('a turn that starts for one sub-agent still brings another one’s question to the person', () => {
  const asks = sub('waiting_input', { question: 'person' })
  const decision = look({}, sub('failed'), asks)
  assert.deepEqual([decision.start, decision.askPerson], [true, [asks.run]])
})

test('nothing is looked at later for work that the main chat did not ask for', () => {
  assert.equal(look({}, sub('lost', { lostAt: ago(1), isAsked: false })).lookAt, null)
  assert.notEqual(look({}, sub('lost', { lostAt: ago(1) })).lookAt, null)
})

test('an unread result covered by Stop is no news after a failed wake even when nobody stopped the sub-agent', () => {
  const failed = { state: 'failed', isWake: true } as const
  assert.equal(look(failed, sub('done')).report, true)
  assert.equal(look(failed, sub('done', { mainStop: 'run_main' as RunId })).report, false)
})
