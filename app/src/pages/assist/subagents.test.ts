import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentRun, AgentSession, Computer, MessageWriter, RunState, SessionActivity, SubagentWaiting, SubagentsOfChat } from '../../../../shared/index.ts'
import { goesOnLine, mayStop, nextLost, stateWords, stillWorks, stoppedLine, stopsAlso, subagentsOf, usedLine, waitsFor, waitsLabel } from './subagents.ts'
import { foldOf, workList } from './workList.ts'

type Turn = { state: RunState; by?: MessageWriter | null }

const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()
const FROM: MessageWriter = { by: 'agent', chat: 'main' }
const END: Partial<Record<RunState, Pick<SessionActivity, 'type' | 'signal'>>> = { done: { type: 'response' }, waiting_input: { type: 'elicitation' }, failed: { type: 'error' }, stopped: { type: 'response', signal: 'stop' } }
const chat = (id: string, turns: readonly Turn[], fields: Partial<AgentSession> = {}): AgentSession => ({
  id, title: id, issue: null, document: null, project: null, creator: 'me', createdAt: at(0), agent: 'claude', sessionId: id, plan: null,
  runs: turns.map(({ state }, i) => ({ id: `${id}-${i}`, state, startedAt: at(i), agent: 'claude', ...(state === 'done' && { endedAt: at(i) }) })),
  activities: turns.flatMap(({ state, by }, i): SessionActivity[] => [
    ...(by === null ? [] : [{ id: `${id}-${i}-ask`, runId: `${id}-${i}`, at: at(i), type: 'prompt' as const, body: 'Do it', ...(by && { by }) }]),
    ...(END[state] ? [{ id: `${id}-${i}-end`, runId: `${id}-${i}`, at: at(i), body: 'So it is.', ...END[state] }] : []),
  ]),
  ...fields,
})
const sub = (id: string, state: RunState, ...more: Turn[]) => chat(id, [{ state: more.length ? 'done' : state, by: FROM }, ...more], { parent: 'main' })
const main = (state: RunState = 'done') => chat('main', [{ state }])

test('what a chat waits for, from the chats alone', () => {
  const asked = chat('s', [{ state: 'waiting_input', by: FROM }, { state: 'running' }])
  const rows: [string, AgentSession, AgentSession[], string | null][] = [
    ['no sub-agent', main(), [], null],
    ['two work', main(), [sub('a', 'running'), sub('b', 'queued'), sub('c', 'done')], 'Waiting for 2 sub-agents'],
    ['one is stopping', main(), [sub('a', 'stopping')], 'Waiting for 1 sub-agent'],
    ['one asks', main(), [sub('a', 'waiting_input'), sub('b', 'running')], 'A sub-agent needs your answer'],
    ['all have ended', main(), [sub('a', 'done'), sub('b', 'failed'), sub('c', 'stopped')], null],
    ['one is lost', main(), [sub('a', 'lost')], null],
    ['the chat still works', main('running'), [sub('a', 'running')], null],
    ['the chat asks the person', main('waiting_input'), [sub('a', 'running')], null],
    ['the chat was stopped', main('stopped'), [sub('a', 'running')], null],
    ['the chat failed', main('failed'), [sub('a', 'running')], null],
    ['the person wrote to the sub-agent after its answer', main(), [sub('a', 'done', { state: 'running' })], null],
    ['the person answered its question', main(), [asked], 'Waiting for 1 sub-agent'],
    ['it went on by itself after a restart', main(), [chat('a', [{ state: 'failed', by: FROM }, { state: 'running', by: { by: 'legan', chat: 'main' } }])], 'Waiting for 1 sub-agent'],
    ['its turn ran again', main(), [sub('a', 'done', { state: 'running', by: null })], 'Waiting for 1 sub-agent'],
  ]
  for (const [name, chatOf, subagents, expected] of rows) {
    const waits = waitsFor(chatOf, subagents)
    assert.equal(waits && waitsLabel(waits), expected, name)
  }
  assert.equal(stopsAlso([sub('a', 'running'), sub('b', 'stopping'), sub('c', 'waiting_input'), sub('d', 'done')], {}), 2)
})

const LOST = Date.UTC(2026, 11, 18, 10)
const lostSub = (at = LOST) => { const one = sub('a', 'lost'); return { ...one, runs: one.runs.map(run => ({ ...run, lostAt: new Date(at).toISOString() })) } }
const stops = (stopRequested = false) => ({ agentRuns: [{ id: 'a-0', machine: 'studio', stopRequested }] as AgentRun[], computers: [{ id: 'studio' }] as Computer[] })

test('a sub-agent that lost contact can be stopped until it was asked to, as in its own chat', () => {
  assert.deepEqual([mayStop(lostSub(), stops()), stopsAlso([lostSub(), sub('b', 'running')], stops())], [true, 2])
  assert.deepEqual([mayStop(lostSub(), stops(true)), stopsAlso([lostSub()], stops(true))], [false, 0])
  assert.equal(mayStop(lostSub(), {}), false, 'its computer is gone')
})

test('a sub-agent that is lost since yesterday can still be stopped, but it no longer works', () => {
  const now = Date.now()
  const row = (lostAt: number) => {
    const one = lostSub(lostAt)
    const list = workList({ sessions: [main(), one], ...stops() }).loose[0]!
    return { stops: mayStop(one, stops()), works: stillWorks(one), waits: waitsFor(main(), [one])?.count ?? 0, folded: foldOf(list.children)?.startsFolded, line: list.subtitle }
  }
  assert.deepEqual(row(now - 24 * 3600e3), { stops: true, works: false, waits: 0, folded: true, line: 'So it is.' })
  assert.deepEqual(row(now), { stops: true, works: true, waits: 1, folded: false, line: 'Waiting for 1 sub-agent' })
})

test('a chat waits one minute for a sub-agent that lost contact, as the server does', () => {
  const [early, over] = [LOST + 59_999, LOST + 60_000]
  assert.deepEqual([waitsFor(main(), [lostSub()], early)?.count, waitsFor(main(), [lostSub()], over)], [1, null])
  assert.equal(waitsFor(main(), [lostSub(), sub('b', 'running')], over)?.count, 1)
  assert.deepEqual([nextLost([sub('b', 'running'), lostSub()], early), nextLost([lostSub()], over), nextLost([sub('b', 'done')], early)], [1, null, null])
})

test('the sub-agents of a chat stay its own after they were taken out from under it', () => {
  const sessions = [chat('main', [{ state: 'done' }]), sub('b', 'done'), { ...sub('a', 'done'), parent: null, createdAt: at(-5) }, chat('own', [{ state: 'done' }], { parent: 'main' })]
  assert.deepEqual(subagentsOf(sessions, 'main').map(({ id }) => id), ['a', 'b'])
  assert.deepEqual(subagentsOf(sessions, 'b'), [])
})

const read = (more: Partial<SubagentsOfChat>): SubagentsOfChat => ({ subagents: [], ready: 0, goesOn: null, until: null, used: { all: 0, cached: 0, notCounted: 0 }, webEnded: null, ...more })
const waiting = (count: number) => ({ count, asks: false, ids: Array.from({ length: count }, (_, i) => `s${i}`) })
const asks = (...ids: string[]) => ids.map(id => ({ id, name: `Seats ${id}` }))
const said = (more: Partial<SubagentsOfChat> | null, count = 0, asking: ReturnType<typeof asks> = []) => {
  const line = goesOnLine(more && read(more), count ? waiting(count) : null, asking)
  return line && [line.lead, line.text].filter(Boolean).join(' ')
}

test('the line under the sub-agents says when Legan goes on, and no time that nobody knows', () => {
  assert.equal(said({ goesOn: 'when_done' }, 2), 'Waiting for 2 sub-agents. Legan goes on when they are done.')
  assert.equal(said({ goesOn: 'when_done' }, 1), 'Waiting for 1 sub-agent. Legan goes on when it is done.')
  assert.equal(said({ goesOn: 'when_done' }), 'Legan goes on by itself.')
  assert.equal(said({ goesOn: 'after_your_answer' }), 'Legan goes on after your answer.')
  assert.match(said({ goesOn: 'at_limit_end', until: at(30) }) ?? '', /^Waiting for the AI account\. Legan goes on at \d+:30.[AP]M\.$/)
  assert.equal(said({ goesOn: 'at_limit_end' }), 'Waiting for the AI account. Legan goes on when its limit starts again.')
  assert.equal(said({ goesOn: 'with_your_message', ready: 1 }), '1 result is ready. Legan gets it with your next message.')
  assert.equal(said({ goesOn: 'with_your_message', ready: 2 }), '2 results are ready. Legan gets them with your next message.')
  assert.equal(said({ goesOn: 'with_your_message' }), 'Legan goes on with your next message.')
  assert.equal(said({}), null)
  assert.equal(said(null, 2), 'Waiting for 2 sub-agents.', 'the server did not answer')
  assert.equal(said(null), null)
})

test('a question for the person comes first, then what Legan still waits for', () => {
  assert.equal(said({ goesOn: 'when_done' }, 1, asks('s0')), '“Seats s0” needs your answer. Legan goes on when it is done.')
  assert.equal(said({ goesOn: 'when_done' }, 2, asks('s0')), '“Seats s0” needs your answer. Legan goes on when that one and 1 other are done.')
  assert.equal(said({ goesOn: 'when_done' }, 3, asks('s0')), '“Seats s0” needs your answer. Legan goes on when that one and 2 others are done.')
  assert.equal(said({ goesOn: 'when_done' }, 2, asks('s0', 's1')), '2 sub-agents need your answer. Legan goes on when they are done.')
  assert.equal(said({ goesOn: 'when_done' }, 3, asks('s0', 's1')), '2 sub-agents need your answer. Legan goes on when these and 1 other are done.')
  assert.equal(said({ goesOn: 'when_done' }, 2, asks('own')), '“Seats own” needs your answer. Legan goes on when 2 sub-agents are done.', 'Legan does not wait for the one that asks')
  assert.equal(said({ goesOn: 'with_your_message', ready: 1 }, 0, asks('s0')), '“Seats s0” needs your answer. 1 result is ready. Legan gets it with your next message.')
  assert.equal(said({}, 0, asks('s0')), '“Seats s0” needs your answer.')
  assert.equal(said(null, 2, asks('s0')), '“Seats s0” needs your answer.')
})

test('each row says its state in one form of words', () => {
  const row = (state: RunState, its?: SubagentWaiting['state'], waiting: Parameters<typeof stateWords>[1] = null) => stateWords(sub('a', state), waiting, its && { session: 'a', state: its })
  assert.deepEqual([row('running'), row('queued'), row('stopping'), row('lost'), row('done'), row('failed'), row('stopped')], ['Working', 'Starting', 'Stopping', 'Lost contact', 'Done', 'Failed. So it is.', 'Stopped'])
  const failed = (body: string) => { const one = sub('a', 'failed'); return stateWords({ ...one, activities: one.activities.map(a => ({ ...a, body })) }, null, undefined) }
  assert.equal(failed('The run failed.'), 'Failed', 'a reason that says nothing more is left out')
  const lost = sub('a', 'lost')
  assert.equal(stateWords({ ...lost, activities: [...lost.activities, { id: 'end', runId: 'a-0', at: at(1), type: 'error', signal: 'lost', body: 'Legan stopped hearing from this computer.' }] }, null, undefined), 'Lost contact. Legan stopped hearing from this computer.')
  assert.deepEqual([row('waiting_input', 'asks_main'), row('waiting_input', 'asks_you'), row('waiting_input')], ['Asks the main chat', 'Needs your answer', 'Needs input'])
  assert.equal(row('queued', 'waits_for_place', { label: 'Waiting for its turn', reason: 'Waiting for “Studio”. This is next.' }), 'Waiting for its turn')
  assert.equal(row('queued', 'cant_start', { label: 'Waiting for its computer to come online', reason: '“Studio” is offline.' }), 'Waiting for its computer to come online. “Studio” is offline.')
})

test('the tokens of a request are said without a price, and that some are missing', () => {
  assert.equal(usedLine({ all: 1_240_000, cached: 900_000, notCounted: 0 }, false), 'This request used 1,240,000 tokens so far, 900,000 of them from the cache.')
  assert.equal(usedLine({ all: 0, cached: 0, notCounted: 0, others: 1 }, false), 'Other chats are not counted.')
  assert.equal(usedLine({ all: 11, cached: 0, notCounted: 0, others: 2 }, true), 'This request used 11 tokens. Other chats are not counted.')
  assert.equal(usedLine({ all: 1200, cached: 0, notCounted: 1 }, true), 'This request used 1,200 tokens. Not all are counted.')
  assert.equal(usedLine({ all: 0, cached: 0, notCounted: 2 }, true), 'The tokens of this request are not counted.')
  assert.equal(usedLine({ all: 0, cached: 0, notCounted: 0 }, true), '')
})

test('a stopped turn says who stopped it, and nobody is named when nobody is known', () => {
  const by = (stoppedBy: string | null) => ({ subagent: { stoppedBy } })
  assert.equal(stoppedLine({}, null, 0), 'You stopped Legan.')
  assert.equal(stoppedLine({}, { main: read({}) }, 2), 'You stopped Legan and 2 sub-agents.')
  assert.equal(stoppedLine({}, by('with_main'), 0), 'Stopped together with its main chat.')
  assert.equal(stoppedLine({}, by('main_agent'), 0), 'Its main chat stopped it.')
  assert.equal(stoppedLine({}, by('person'), 0), 'You stopped Legan.')
  assert.equal(stoppedLine({ interrupted: true }, by(null), 0), 'Stopped before finishing.')
})

test('in the list a waiting chat says so, its ended sub-agents are quiet and folded, and they follow it into Done', () => {
  const list = (chatOf: AgentSession, ...subagents: AgentSession[]) => workList({ sessions: [chatOf, ...subagents] })
  const open = list(main(), sub('a', 'running'), sub('b', 'done')).loose[0]!
  assert.deepEqual([open.status, open.subtitle, open.statusLabel], ['waiting', 'Waiting for 1 sub-agent', 'Waiting for 1 sub-agent'])
  assert.deepEqual(foldOf(open.children), { startsFolded: false, childrenName: '2 sub-agents' })
  assert.deepEqual(open.children.map(({ id, unread }) => [id, unread]).toSorted(), [['a', false], ['b', false]])
  const over = list(main(), sub('a', 'done'), sub('b', 'failed')).loose[0]!
  assert.deepEqual([over.unread, foldOf(over.children)], [true, { startsFolded: true, childrenName: '2 sub-agents' }])
  const asks = list(main(), sub('a', 'waiting_input')).loose[0]!
  assert.deepEqual([asks.status, asks.subtitle, asks.children[0]!.unread], ['needs-review', 'A sub-agent needs your answer', true])
  const done = list({ ...main(), doneAt: at(30) }, sub('a', 'done'), sub('b', 'running'))
  assert.deepEqual([done.done.map(one => [one.id, one.children.map(({ id }) => id)]), done.loose.map(one => [one.id, one.faded, one.children.map(({ id }) => id)])], [[['main', ['a']]], [['main', true, ['b']]]])
  assert.equal(foldOf(list(main(), chat('own', [{ state: 'done' }], { parent: 'main' })).loose[0]!.children), null, 'other chats under a chat fold as before')
})
