import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentSession, ChatBuild, RunState, WorkAttempt, WorkOrder } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location

const { getState, startStore, update } = await import('../../lib/store.ts')
const { alsoStops, buildsOf, buildsSign, chatsToRead, isGoing, startedBuilds, stoppedWithChat, waitsForBuilds, waitsNow } = await import('./builds.ts')
const { BUILDS, goesOnLine, nextLost, stoppedLine, waitsLabel } = await import('./subagents.ts')
const { workList } = await import('./workList.ts')

startStore([])
update({ subagentsHere: true })

const at = '2027-01-01T02:00:00.000Z'
const chat = (state: RunState = 'done', tool = 'mcp__legan__start_build'): AgentSession => ({
  id: 'chat', title: 'Build the reminders', issue: null, document: null, project: 'portal', creator: 'me', createdAt: at, agent: 'claude', sessionId: 'chat', plan: null,
  runs: [{ id: 'run', state, startedAt: at, agent: 'claude' }],
  activities: [{ id: 'ask', runId: 'run', at, type: 'prompt', body: 'Build it' }, { id: 'tool', runId: 'run', at, type: 'action', action: { tool, label: '', detail: '', state: 'done' } }, ...(state === 'done' ? [{ id: 'end', runId: 'run', at, type: 'response' as const, body: 'I started it.' }] : [])],
})
type Made = { build: ChatBuild; order: WorkOrder; attempt?: WorkAttempt }
const made = (n: number, state: RunState | 'waits' | 'refused' | 'out', more: Partial<WorkAttempt> = {}, build: Partial<ChatBuild> = {}): Made => {
  const order = `wo-${n}`
  const inLine = state === 'waits' || state === 'refused' || state === 'out'
  return {
    order: { id: order, key: `WO-${n}`, title: 'Remind', project: 'portal', line: state === 'waits' ? { press: 'p', at, why: { kind: 'reviews' } } : null } as unknown as WorkOrder,
    build: { order, attempt: inLine ? null : `${order}:1`, line: inLine ? state : null, stops: state === 'waits' || ['queued', 'running', 'waiting_input', 'lost'].includes(state) || !!more.moving, ...build },
    ...(!inLine && { attempt: { id: `${order}:1`, order, n: 1, project: 'portal', state, ...more } as WorkAttempt }),
  }
}
const known = (...all: Made[]) => ({ agentSessions: [], chatBuilds: { chat: all.map(one => one.build) }, workOrders: all.map(one => one.order), workAttempts: all.flatMap(one => one.attempt ?? []) }) as unknown as AppState
const moving = { moving: { state: 'starting', computer: 'Laptop' } } as unknown as Partial<WorkAttempt>

test('Stop counts what the server says it stops, until the page knows that one has ended', () => {
  const all = [made(1, 'running'), made(2, 'queued'), made(3, 'waiting_input'), made(4, 'lost'), made(5, 'waits'), made(6, 'stopped', moving), made(7, 'done'), made(8, 'failed'), made(9, 'out'), made(10, 'refused'), made(11, 'stopping')]
  assert.equal(all.filter(one => one.build.stops).length, 6)
  assert.equal(alsoStops(chat('running'), known(...all)), '6 builds')
  assert.equal(alsoStops(chat('running'), known(made(1, 'done', {}, { stops: true }), made(2, 'running'))), '1 build')
  assert.equal(alsoStops(chat('running'), known(made(1, 'lost', {}, { stops: false }))), null, 'a lost build that was asked to stop is not stopped twice')
  assert.equal(alsoStops(chat('running'), known()), null)
})

test('builds stay in sight when the person turns sub-agents off in Settings', () => {
  const before = getState().computer
  update({ computer: { ...before, subagents: { on: false } } })
  assert.equal(startedBuilds(chat()), true)
  assert.equal(alsoStops(chat('running'), known(made(1, 'running'))), '1 build')
  update({ computer: before })
})

test('a build is gone with its work order, and with its attempt', () => {
  const all = known(made(1, 'running'), made(2, 'waits'))
  assert.equal(buildsOf('chat', all).length, 2)
  assert.deepEqual(buildsOf('chat', { ...all, workOrders: all.workOrders!.slice(1) }).map(({ order }) => order), ['wo-2'])
  assert.deepEqual(buildsOf('chat', { ...all, workAttempts: [] }).map(({ order }) => order), ['wo-2'])
  assert.deepEqual(buildsOf('chat', { ...all, workOrders: all.workOrders!.map(one => ({ ...one, archivedAt: at })) }), [])
  assert.deepEqual(buildsOf('other', all), [])
})

test('what a chat waits for, in the list and under its builds', () => {
  const says = (...all: Made[]) => waitsNow(chat(), [], known(...all))?.label ?? null
  assert.equal(says(made(1, 'running'), made(2, 'waits'), made(3, 'done')), 'Waiting for 2 builds')
  assert.equal(says(made(1, 'waiting_input'), made(2, 'running')), 'A build needs your answer')
  assert.equal(says(made(1, 'stopping', {}, { stops: false })), 'Waiting for 1 build')
  assert.equal(says(made(1, 'stopped', moving), made(2, 'queued')), 'Waiting for 2 builds')
  assert.equal(says(made(1, 'out'), made(2, 'refused')), null)
  assert.equal(says(made(1, 'done'), made(2, 'failed')), null)
  assert.equal(waitsNow(chat('running'), [], known(made(1, 'running'))), null)
  const { loose, groups } = workList({ sessions: [chat()], builds: known(made(1, 'running')), grouping: 'none' })
  assert.equal([...loose, ...groups.flatMap(({ items }) => items)][0]?.subtitle, 'Waiting for 1 build')
})

test('a chat waits one minute for a build that lost contact, as for a sub-agent and as the server does', () => {
  const lostAt = Date.parse(at)
  const [early, over] = [lostAt + 59_999, lostAt + 60_000]
  const state = known(made(1, 'lost', {}, { lostAt: at }), made(2, 'running'))
  const alone = known(made(1, 'lost', {}, { lostAt: at }))
  const label = (now: number) => waitsLabel(waitsForBuilds(chat(), state, now)!, BUILDS)
  assert.deepEqual([label(early), label(over)], ['Waiting for 2 builds', 'Waiting for 1 build'])
  assert.deepEqual([waitsForBuilds(chat(), alone, early)?.count, waitsForBuilds(chat(), alone, over)], [1, null])
  assert.equal(alsoStops(chat('running'), alone), '1 build', 'Stop reaches it also later')
  assert.equal(waitsForBuilds(chat(), known(made(1, 'lost')), over)?.count, 1, 'it is lost just now, and the next read says since when')
  assert.deepEqual([nextLost([], early, alone.chatBuilds!['chat']), nextLost([], over, alone.chatBuilds!['chat']), nextLost([], early, known(made(1, 'running')).chatBuilds!['chat'])], [1, null, null])
})

test('while a build is stopping or has just lost contact, nothing says that the builds have ended or that Legan goes on', () => {
  const read = { goesOn: 'when_done', ready: 0, until: null } as const
  for (const state of [known(made(1, 'stopping', {}, { stops: false })), known(made(1, 'lost'))]) {
    assert.ok(buildsOf('chat', state).some(one => isGoing(one, state)))
    assert.deepEqual(goesOnLine(read, waitsForBuilds(chat(), state), [], BUILDS), { lead: 'Waiting for 1 build.', text: 'Legan goes on when it is done.' })
  }
})

test('the sentences under the list say build, and name the work order that asks', () => {
  const state = known(made(1, 'running'), made(2, 'waits'))
  const read = { goesOn: 'when_done', ready: 0, until: null } as const
  assert.deepEqual(goesOnLine(read, waitsForBuilds(chat(), state), [], BUILDS), { lead: 'Waiting for 2 builds.', text: 'Legan goes on when they are done.' })
  const asks = known(made(1, 'waiting_input'), made(2, 'running'), made(3, 'queued'))
  assert.deepEqual(goesOnLine(read, waitsForBuilds(chat(), asks), [{ id: 'wo-1', name: 'WO-1' }], BUILDS), { lead: 'WO-1 needs your answer.', text: 'Legan goes on when that one and 2 others are done.' })
  assert.deepEqual(goesOnLine(null, null, [{ id: 'a', name: 'WO-1' }, { id: 'b', name: 'WO-2' }], BUILDS), { lead: '2 builds need your answer.', text: '' })
})

test('after a stop the chat names the sub-agents and the builds that ended with it, as its button did', () => {
  const state = known(made(1, 'stopped', {}, { withChat: true }), made(2, 'out', {}, { withChat: true }), made(3, 'stopped'))
  const builds = stoppedWithChat('chat', state)
  assert.deepEqual([[0, 0], [0, builds], [1, builds], [2, 1]].map(([a, b]) => stoppedLine({}, null, a!, b)), ['You stopped Legan.', 'You stopped Legan and 2 builds.', 'You stopped Legan, 1 sub-agent and 2 builds.', 'You stopped Legan, 2 sub-agents and 1 build.'])
})

test('only an own chat that started a build is read, and again when a build of its project begins, moves, waits or ends', () => {
  assert.deepEqual([startedBuilds(chat()), startedBuilds(chat('done', 'mcp__legan__read_record'))], [true, false])
  const sign = (...all: Made[]) => buildsSign('portal', known(...all))
  const each = [sign(), sign(made(1, 'waits')), sign(made(1, 'queued')), sign(made(1, 'running')), sign(made(1, 'stopped', moving))]
  assert.equal(new Set(each).size, each.length)
  assert.equal(sign(made(1, 'done'), made(2, 'failed')), '', 'a project where nothing goes on asks for nothing')
  assert.equal(buildsSign('other', known(made(1, 'running'))), '')
  update({ subagentsHere: false })
  assert.equal(startedBuilds(chat()), false)
  update({ subagentsHere: true })
})

test('the chats whose builds are read are all that work and the newest ten that ended and came whole, and never one in the archive', () => {
  const one = (id: string, minute: number, state: RunState = 'done', more: Partial<AgentSession> = {}): AgentSession => {
    const base = chat(state)
    return { ...base, id, activities: base.activities.map(entry => ({ ...entry, at: at.replace('00:00', `${String(minute).padStart(2, '0')}:00`) })), ...more }
  }
  const all = [one('old', 1), one('works', 3, 'running'), one('queued', 2, 'queued'), one('away', 9, 'done', { archivedAt: at }), one('elsewhere', 8, 'done', { project: 'other' }), { ...one('short', 7), activities: one('short', 7).activities.slice(1, 2) }]
  const state = { ...known(made(1, 'running')), subagentsHere: true, agentSessions: all }
  assert.deepEqual(chatsToRead(state, 10), ['works', 'queued', 'old'])
  assert.deepEqual(chatsToRead({ ...state, agentSessions: [one('works', 0, 'running'), ...Array.from({ length: 12 }, (_, n) => one(`c${n}`, n + 1))] }, 10), ['works', ...[11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map(n => `c${n}`)])
  assert.deepEqual(chatsToRead({ ...state, subagentsHere: false }, 10), [])
})
