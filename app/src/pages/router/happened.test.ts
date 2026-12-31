import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import type { AgentRun, RunChoice } from '../../../../shared/index.ts'
import { happened } from './happened.ts'

const choice = (more: Partial<RunChoice> = {}): RunChoice => ({ kind: 'chat', source: 'claude/mark/one', label: 't•••@k•••.com', reason: 'your_setting', computer: 'your_default', ...more })
const run = (id: string, minute: number, more: Partial<AgentRun> = {}) => ({ id, session: `ses-${id}`, state: 'done', agent: 'claude', machine: 'desk', queuedReason: null, createdAt: `2026-12-24T10:${String(minute).padStart(2, '0')}:00.000Z`, choice: choice(), ...more }) as AgentRun
const shown = (runs: AgentRun[], more: Partial<Parameters<typeof happened>[0]> = {}) =>
  happened({ runs, sessions: runs.filter(one => !one.work).map(one => ({ id: one.session, title: `Job ${one.id}` })), computers: [{ id: 'desk', name: 'Desk' }], factory: true, ...more })

test('the newest job comes first, opens its session, and says why it ran there', () => {
  assert.deepEqual(shown([run('a', 1), run('b', 2, { state: 'failed' })]).map(one => [one.title, one.state, one.to]), [['Job b', 'Failed', '/work/ses-b'], ['Job a', 'Done', '/work/ses-a']])
  assert.equal(shown([run('a', 1)])[0]!.says, 'Claude Code, t•••@k•••.com on Desk. You set this account for issues, chats and tools. The computer was your default.')
})

test('the conversation has one row, its newest turn, in its place by time', () => {
  const turn = (id: string, minute: number) => run(id, minute, { choice: choice({ kind: 'thread', reason: 'default_agent' }) })
  const rows = shown([turn('t1', 1), run('a', 2), turn('t2', 3), run('b', 4)])
  assert.deepEqual(rows.map(one => [one.run, one.title, one.to]), [['b', 'Job b', '/work/ses-b'], ['t2', 'Conversation with Legan', null], ['a', 'Job a', '/work/ses-a']])
})

test('Factory work opens its work order, and only where the Factory is on', () => {
  const work = { action: 'build', order: 'o', key: 'WO-3', attempt: 1 } as const
  assert.deepEqual(shown([run('a', 1, { work })]).map(one => [one.title, one.to]), [['WO-3', '/work-order/WO-3']])
  assert.equal(shown([run('a', 1, { work })], { factory: false })[0]!.to, null)
})

test('a try of the checks has its own title, no session and no link', () => {
  const work = { action: 'checks', repository: 'acme/stock-room' } as unknown as NonNullable<AgentRun['work']>
  const [row] = shown([run('a', 1, { work, choice: choice({ kind: 'checks', label: null, reason: 'built_here', computer: 'built_here' }) })])
  assert.deepEqual([row!.title, row!.says, row!.to], ['Tried the checks of acme/stock-room', 'Checks on Desk. No AI account was used.', null])
})

test('a check of a work order names the order, and a try by hand names the repository', () => {
  const checks = (key: string | null) => run('check', 1, { choice: choice({ kind: 'checks', source: null, label: null, reason: 'built_here', computer: 'built_here' }), work: { action: 'checks', order: key && 'o', key, attempt: key ? 1 : null, repository: 'kestrel/catalogue' } as AgentRun['work'] })
  assert.equal(shown([checks('WO-1')])[0]!.title, 'Checks of WO-1')
  assert.equal(shown([checks(null)])[0]!.title, 'Tried the checks of kestrel/catalogue')
})

test('a job in line says what it waits for, and a job without a session has no link', () => {
  const [row] = shown([run('a', 1, { state: 'queued', machine: null, queuedReason: 'Waiting for Desk. 2 jobs are ahead.' })], { sessions: [] })
  assert.deepEqual([row!.title, row!.state, row!.says, row!.to], ['Untitled job', 'Waiting', 'Waiting for Desk. 2 jobs are ahead.', null])
})

test('a job’s tokens come last, after why it ran there', () => {
  const tokens = [{ model: 'opus', fresh: 600, cached: 11_800, written: 0, output: 31 }]
  assert.match(shown([run('a', 1, { tokens })])[0]!.says, /The computer was your default\. 12,431 tokens, 11,800 of them from the cache\.$/)
  assert.match(shown([run('a', 1, { agentSessionId: 'talk', endedAt: '2026-12-24T10:02:00.000Z' })], { since: '2026-12-24T10:00:00.000Z' })[0]!.says, /default\. Tokens not counted\.$/)
})

test('a removed computer is said only once the computers are here', () => {
  assert.match(shown([run('a', 1, { machine: 'gone' })])[0]!.says, /on a computer you removed\./)
  assert.doesNotMatch(shown([run('a', 1, { machine: 'gone' })], { computers: undefined })[0]!.says, /removed/)
})

test('a waiting job of the Factory names this page, in the words the Task app has for the same reason', () => {
  const { factoryAndTask, builds } = JSON.parse(readFileSync(join(import.meta.dirname, '../../../../server/src/modules/runs/testing/waitingReasons.json'), 'utf8')) as { factoryAndTask: [string, string][]; builds: string[] }
  const waiting = (queuedReason: string, more: Partial<AgentRun>) => run('a', 1, { state: 'queued', machine: null, queuedReason, ...more })
  const says = (queuedReason: string, more: Partial<AgentRun>) => shown([waiting(queuedReason, more)])[0]!.says
  const work = { action: 'build', order: 'o', key: 'WO-3', attempt: 1 } as const
  assert.ok(factoryAndTask.filter(([factory]) => factory.includes('Settings, Computers')).length > 9)
  assert.ok(builds.some(text => text.includes('Settings, Computers')))
  for (const more of [{ work }, { choice: choice({ kind: 'factory_chat' }) }, { work, choice: choice({ kind: 'build' }) }]) {
    for (const [factory, task] of factoryAndTask) assert.equal(says(factory, more), task)
    for (const text of builds) assert.doesNotMatch(says(text, more), /Settings/)
  }
  for (const [factory, task] of factoryAndTask) {
    const { choice: _, ...withoutChoice } = waiting(factory, {})
    assert.equal(shown([withoutChoice])[0]!.says, task)
    assert.equal(says(task, { choice: choice() }), task)
  }
})

test('a job in a state this page does not know says so', () => {
  assert.equal(shown([run('a', 1, { state: 'newer_state' as never })])[0]!.state, 'Unknown state')
})

test('a job that was asked to stop before contact was lost says when it stops, and promises nothing for a computer that is back or removed', () => {
  const says = (computers: Parameters<typeof happened>[0]['computers'], more: Partial<AgentRun> = {}) => {
    const [row] = shown([run('a', 1, { state: 'lost', lostWhile: 'stopping', stopRequested: true, ...more })], { computers })
    return [row!.state, row!.says.startsWith('It stops when Desk is back. Claude Code'), /stops/.test(row!.says)]
  }
  const desk = { id: 'desk', name: 'Desk' }
  assert.deepEqual(says([{ ...desk, status: 'offline' }]), ['Lost contact', true, true])
  assert.deepEqual(says([{ ...desk, status: 'offline' }], { state: 'stopping', lostWhile: null }), ['Stopping', true, true])
  assert.deepEqual(says([{ ...desk, status: 'offline' }], { lostWhile: 'running', stopRequested: false }), ['Lost contact', false, false])
  assert.deepEqual(says([{ ...desk, status: 'online' }]), ['Lost contact', false, false])
  assert.deepEqual(says([]), ['Lost contact', false, false])
})

test('What happened offers Stop job for running and queued chats and keeps the chat destination', () => {
  const rows = shown([
    run('active', 5, { state: 'running' }),
    run('waiting', 4, { state: 'queued', machine: null }),
    run('ending', 3, { state: 'stopping' }),
    run('finished', 2),
    run('stopped', 1, { state: 'stopped' }),
  ])
  assert.deepEqual(rows.filter(row => row.stops).map(row => [row.run, row.to]), [
    ['active', '/work/ses-active'],
    ['waiting', '/work/ses-waiting'],
  ])
})

test('a turn that Legan took back before it began is no job', () => {
  assert.deepEqual(shown([run('a', 1), run('b', 2, { state: 'stopped', reason: 'withdrawn' })]).map(one => one.run), ['a'])
})

test('a job that the order of accounts sent on says which account rested, by the name the person knows', () => {
  const order = { skipped: [{ source: 'claude/mark/one', until: new Date(2026, 11, 24, 16).toISOString() }] }
  const more = { names: new Map([['claude/mark/one', 'Claude']]), now: new Date(2026, 11, 24, 17) }
  assert.equal(shown([run('a', 1, { choice: choice({ label: 'DeepSeek', order }) })], more)[0]!.says, 'Claude Code, DeepSeek on Desk. Claude had reached its limit until 4:00 PM, and DeepSeek was next in your order. The computer was your default.')
})
