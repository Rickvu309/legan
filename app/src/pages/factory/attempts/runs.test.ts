import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentRun, AgentSession, RunState, SessionActivity } from '../../../../../shared/index.ts'
import { hasSteps, questionOf, runsOf, sessionOf } from './runs.ts'

const run = (id: string, attempt: number, state: RunState, more: Partial<AgentRun> = {}) => ({ id, state, createdAt: `2027-01-13T0${attempt}:00:00.000Z`, question: null, work: { action: 'build', order: 'o1', key: 'WO-1', attempt }, ...more }) as AgentRun
const said = (runId: string, type: SessionActivity['type'], more: Partial<SessionActivity> = {}): SessionActivity => ({ id: `${runId}-${type}-${more.signal ?? ''}`, runId, at: '', type, body: `${type} of ${runId}`, ...more })
const session = (runs: AgentRun[], activities: SessionActivity[]) => ({ id: 'wo-o1', plan: [{ text: 'One', state: 'pending' }], runs: runs.map(({ id, state }) => ({ id, state })), activities }) as unknown as AgentSession

test('an attempt owns the run it started with and the ones its answers started, oldest first', () => {
  const runs = [
    run('late', 2, 'running', { createdAt: '2027-01-13T02:30:00.000Z' }), run('other', 1, 'done'), run('first', 2, 'waiting_input'),
    run('pull', 2, 'done', { work: { action: 'deliver', order: 'o1', key: 'WO-1', attempt: 2 } }), run('elsewhere', 2, 'done', { work: { action: 'build', order: 'o2', key: 'WO-2', attempt: 2 } }),
  ]
  assert.deepEqual(runsOf({ order: 'o1', n: 2, run: 'late' }, runs).map(one => one.id), ['first', 'late'])
  assert.deepEqual(runsOf({ order: 'o1', n: 3, run: 'none' }, runs), [])
})

test('the shown session holds one attempt only, and its plan only while it is the last', () => {
  const runs = [run('a', 1, 'done'), run('b', 2, 'running')]
  const whole = session(runs, [said('a', 'thought'), said('b', 'prompt'), said('b', 'thought')])
  const first = sessionOf({ order: 'o1', n: 1, run: 'a' }, whole, [runs[0]!])
  const second = sessionOf({ order: 'o1', n: 2, run: 'b' }, whole, [runs[1]!])
  assert.deepEqual(first?.activities.map(one => one.runId), ['a'])
  assert.equal(first?.plan, null)
  assert.deepEqual(second?.activities.map(one => one.type), ['prompt', 'thought'])
  assert.equal(second?.plan?.length, 1)
  assert.notEqual(first?.id, second?.id)
  assert.equal(sessionOf({ order: 'o1', n: 3, run: 'c' }, whole, []), null)
})

test('a question stays in the run, and nobody is asked any more once the build is stopped', () => {
  const ask = said('a', 'elicitation')
  const typesOf = (runs: AgentRun[]) => sessionOf({ order: 'o1', n: 1, run: runs.at(-1)!.id }, session(runs, [said('a', 'thought'), ask]), runs)?.activities.map(one => one.type)
  const waiting = [run('a', 1, 'waiting_input')]
  assert.deepEqual(typesOf(waiting), ['thought', 'elicitation'])
  assert.deepEqual(typesOf([...waiting, run('b', 1, 'queued')]), ['thought', 'elicitation'])
  assert.deepEqual(typesOf([run('a', 1, 'stopped')]), ['thought', 'thought'])
  assert.equal(questionOf(session(waiting, [ask]), waiting), 'elicitation of a')
  assert.equal(questionOf(undefined, [run('a', 1, 'waiting_input', { question: 'Which one?' })]), 'Which one?')
  assert.equal(questionOf(session(waiting, [ask]), [...waiting, run('b', 1, 'queued')]), null)
})

test('a build stopped while it waits for an answer keeps the text above its question among its steps', () => {
  const kept = [said('a', 'thought'), said('a', 'response'), said('a', 'elicitation')]
  const typesOf = (state: RunState, more: SessionActivity[] = []) => sessionOf({ order: 'o1', n: 1, run: 'a' }, session([run('a', 1, state)], [...kept, ...more]), [run('a', 1, state)])?.activities.map(one => one.type)
  assert.deepEqual(typesOf('stopped'), ['thought', 'thought', 'thought'])
  assert.deepEqual(typesOf('stopped', [said('a', 'response', { signal: 'stop' })]), ['thought', 'thought', 'thought', 'response'])
  assert.deepEqual(typesOf('waiting_input'), ['thought', 'response', 'elicitation'])
})

test('a request or an ending on its own is not a step', () => {
  const runs = [run('a', 1, 'queued')]
  assert.equal(hasSteps(sessionOf({ order: 'o1', n: 1, run: 'a' }, session(runs, [said('a', 'prompt')]), runs)), false)
  assert.equal(hasSteps(sessionOf({ order: 'o1', n: 1, run: 'a' }, session(runs, [said('a', 'action')]), runs)), true)
  assert.equal(hasSteps(sessionOf({ order: 'o1', n: 1, run: 'a' }, session(runs, [said('a', 'error')]), runs)), false)
})
