import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, AgentRun, AgentSession, Computer, SourceAnswer } from '../../../../shared/index.ts'
import { modelsOf, workTarget } from '../../lib/agent/computer.ts'
import { arrives, type Arriving } from '../../lib/remote/testing/arrives.test.ts'
import { getState } from '../../lib/store.ts'
import { waitingOf } from '../../lib/waiting/waiting.ts'
import { whyOf } from '../../lib/why/why.ts'
import { modelStill, sentTo } from './pick.ts'
import { runModel, touched } from './runModel.ts'
import { heldPick, severalOf, toAnswer } from './workTarget.ts'

const QUILL = 'quill' as AgentId
const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }],
}
const SENT = { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'quill', name: 'Quill', version: '1.0.0', model: null }] }
const at = '2026-12-24T10:00:00.000Z'
const computer = (data: Computer): Arriving => ({ collection: 'computers', id: data.id, data })
const session = (agent: AgentId): Arriving => ({ collection: 'agentSessions', id: 'ses_1', data: { id: 'ses_1', issue: null, document: null, project: null, title: 'Plan', createdAt: at, agent, sessionId: null, activities: [], plan: null, runs: [{ id: 'run_1', state: 'queued', startedAt: at, agent }] } satisfies AgentSession })
const run = (agent: AgentId, queuedCause: AgentRun['queuedCause'] = null): Arriving => ({ collection: 'agentRuns', id: 'run_1', data: { id: 'run_1', session: 'ses_1', state: 'queued', agent, machine: 'laptop', queuedCause } })
const setting = (agent: AgentId): Arriving => ({ collection: 'storeValues', id: 'computer', data: { value: { agent, models: { claude: 'opus' } } } })
const BEFORE = [computer(LAPTOP), session('claude'), run('claude'), setting('claude')]
const chosen = { agent: QUILL, model: null, machine: 'laptop', source: 'quill/mark/one', label: 't•••@k•••.com', reason: 'set_for_kind' } as unknown as NonNullable<SourceAnswer['chosen']>

test('the picker of a conversation another agent ran keeps that agent, and a model picked there stays with it', async () => {
  await arrives({ before: BEFORE, now: [computer(SENT), session(QUILL), run(QUILL)] }, how => {
    const { computer: own, computers, agentSessions: [talk] } = getState()
    const { target, agentIds } = workTarget(own, computers, toAnswer(chosen))
    assert.deepEqual(runModel({ target, agentIds, session: talk }), { agent: QUILL, model: null, from: 'session' }, how)
    assert.deepEqual(agentIds, ['claude', QUILL], how)
    assert.deepEqual(modelsOf(target, QUILL), [], how)
  })
})

test('a pick saved on an issue or in the box for new work is not changed to the first known agent', async () => {
  const build = { agent: QUILL, model: 'quill-large', at }
  await arrives({ before: BEFORE, now: [computer(SENT)] }, how => {
    const { computer: own, computers } = getState()
    const { target, agentIds } = workTarget(own, computers)
    assert.deepEqual(agentIds, ['claude'], how)
    assert.equal(runModel({ target, agentIds, issue: { id: 'ADV-1', build } }).agent, QUILL, how)
    assert.equal(runModel({ target, agentIds, pick: { agent: QUILL, model: null } }).agent, QUILL, how)
    assert.equal(runModel({ target, agentIds, issue: { id: 'ADV-1', build } }).model, 'quill-large', how)
    assert.deepEqual(touched(runModel({ target, agentIds, pick: { agent: QUILL, model: null } })), { agent: QUILL, model: null }, how)
    assert.deepEqual(heldPick({ agent: QUILL }, own, computers, []), { agent: QUILL }, how)
    assert.equal(runModel({ target, agentIds, issue: { id: 'ADV-1' } }).agent, 'claude', how)
  })
})

test('the saved default of another agent is what the picker shows, not Claude Code', async () => {
  await arrives({ before: BEFORE, now: [computer(SENT), setting(QUILL)] }, how => {
    const { computer: own, computers } = getState()
    const { target, agentIds } = workTarget(own, computers)
    assert.equal(runModel({ target, agentIds }).agent, QUILL, how)
    assert.equal(modelStill(target, QUILL, null), null, how)
    assert.equal(severalOf(getState(), QUILL), false, how)
  })
})

test('a run of another agent says that agent’s name while it waits and after', async () => {
  const waits = () => waitingOf(getState().agentSessions[0]!.runs[0], getState().agentRuns)?.label
  await arrives({ before: BEFORE, now: [computer(SENT), session(QUILL), run(QUILL, 'agent_not_ready')] }, how => {
    assert.equal(waits(), 'Waiting for Quill to be ready', how)
    assert.equal(whyOf(getState().agentRuns![0]!, { name: 'Laptop' }).what, 'Quill on Laptop.', how)
  })
  for (const [cause, says] of [['agent_not_ready', 'Waiting for the agent to be ready'], ['sign_in', 'Waiting for an account'], ['source_gone', 'Waiting for its account']] as const) {
    await arrives({ before: BEFORE, now: [session(QUILL), run(QUILL, cause)] }, how => assert.equal(waits(), says, `${cause}, ${how}`))
  }
})

test('a message sent to another account takes no model from an id that every object has', () => {
  const input = { requestId: 'req_1', agent: 'constructor' as AgentId, model: null, machineId: 'laptop' }
  assert.equal(sentTo(input, 'other/mark/one', undefined, { usual: {}, before: [] }, 'req_2').model, null)
})
