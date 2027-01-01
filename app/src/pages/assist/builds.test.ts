import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentSession, ChatBuild, RunState, WorkAttempt, WorkOrder } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location

const { getState, startStore, update } = await import('../../lib/store.ts')
const { alsoStops, buildsOf, buildsSign, startedBuilds, stoppedWithChat, waitsForBuilds, waitsNow } = await import('./builds.ts')
const { BUILDS, goesOnLine, stoppedLine } = await import('./subagents.ts')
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
  assert.equal(says(made(1, 'lost')), null)
  assert.equal(says(made(1, 'done'), made(2, 'failed')), null)
  assert.equal(waitsNow(chat('running'), [], known(made(1, 'running'))), null)
  const { loose, groups } = workList({ sessions: [chat()], builds: known(made(1, 'running')), grouping: 'none' })
  assert.equal([...loose, ...groups.flatMap(({ items }) => items)][0]?.subtitle, 'Waiting for 1 build')
})

test('the sentences under the list say build, and name the work order that asks', () => {
  const state = known(made(1, 'running'), made(2, 'waits'))
  const read = { goesOn: 'when_done', ready: 0, until: null } as const
  assert.deepEqual(goesOnLine(read, waitsForBuilds(chat(), state), [], BUILDS), { lead: 'Waiting for 2 builds.', text: 'Legan goes on when they are done.' })
  const asks = known(made(1, 'waiting_input'), made(2, 'running'), made(3, 'queued'))
  assert.deepEqual(goesOnLine(read, waitsForBuilds(chat(), asks), [{ id: 'wo-1', name: 'WO-1' }], BUILDS), { lead: 'WO-1 needs your answer.', text: 'Legan goes on when that one and 2 others are done.' })
  assert.deepEqual(goesOnLine(null, null, [{ id: 'a', name: 'WO-1' }, { id: 'b', name: 'WO-2' }], BUILDS), { lead: '2 builds need your answer.', text: '' })
})

test('after a stop the chat says how many builds ended with it', () => {
  const state = known(made(1, 'stopped', {}, { withChat: true }), made(2, 'out', {}, { withChat: true }), made(3, 'stopped'))
  assert.equal(stoppedLine({}, null, stoppedWithChat('chat', state), BUILDS), 'You stopped Legan and 2 builds.')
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
