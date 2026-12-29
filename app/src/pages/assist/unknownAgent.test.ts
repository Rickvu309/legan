import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, AgentRun, AgentSession, Computer, SourceAnswer } from '../../../../shared/index.ts'
import { AGENTS, modelsOf, workTarget } from '../../lib/agent/computer.ts'
import { arrives, type Arriving } from '../../lib/remote/testing/arrives.test.ts'
import { getState } from '../../lib/store.ts'
import { waitingOf } from '../../lib/waiting/waiting.ts'
import { whyOf } from '../../lib/why/why.ts'
import { modelStill, sentTo } from './pick.ts'
import { agentsShown, chosenModel, modelRows, needsSetup, onComputer, picksModel, runModel, sentModel, touched } from './runModel.ts'
import { agentsWith, severalOf, toAnswer } from './workTarget.ts'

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
    assert.equal(agentsWith(workTarget(own, computers), QUILL).includes(QUILL), true, how)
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

test('choosing a computer keeps a saved agent this page doesn’t know, with its model', async () => {
  const saved = { agent: QUILL, model: 'quill-large' }
  await arrives({ before: BEFORE, now: [computer(SENT)] }, how => {
    const { computer: own, computers } = getState()
    const there = workTarget(own, computers, { machine: 'laptop' }).agentIds
    assert.deepEqual(onComputer(there, saved), saved, how)
    assert.deepEqual(onComputer([QUILL], saved), saved, how)
    assert.deepEqual(onComputer(there, { agent: 'claude', model: 'opus' }), { agent: 'claude', model: 'opus' }, how)
    assert.deepEqual(onComputer(there, { agent: 'codex', model: 'gpt-5' }), { agent: 'claude', model: null }, how)
    assert.deepEqual(onComputer([], { agent: 'codex', model: null }), { agent: 'codex', model: null }, how)
  })
})

test('new work sends the saved model of an agent this page doesn’t know as it is', async () => {
  for (const now of [[computer(SENT)], [computer(SENT), setting(QUILL)]]) {
    await arrives({ before: BEFORE, now }, how => {
      const { computer: own, computers } = getState()
      const found = workTarget(own, computers)
      const sent = (pick: { agent: AgentId; model: string | null }) => {
        const { agent, model } = runModel({ ...found, pick })
        return sentModel(found, agent, chosenModel(found.target, agent, model))
      }
      assert.equal(sent({ agent: QUILL, model: 'quill-large' }), 'quill-large', how)
      assert.equal(sent({ agent: QUILL, model: null }), null, how)
      assert.equal(sent({ agent: 'claude', model: 'opus' }), 'opus', how)
    })
  }
})

test('the menu shows the saved model of an agent this page doesn’t know, and the way to set one up when no other is ready', async () => {
  const names = (saved: string | null) => {
    const { computer: own, computers } = getState()
    const { target, agentIds } = workTarget(own, computers)
    return modelRows(target, QUILL, QUILL, chosenModel(target, QUILL, saved)).map(row => row.label).concat(agentsShown(agentIds, QUILL))
  }
  await arrives({ before: BEFORE, now: [computer(SENT)] }, how => {
    assert.deepEqual(names('quill-large'), ['quill-large', 'claude', QUILL], how)
    assert.deepEqual(names(null), ['Quill default', 'claude', QUILL], how)
  })
  await arrives({ before: BEFORE, now: [setting(QUILL)] }, how => {
    assert.deepEqual(names('quill-large'), ['quill-large', 'claude', QUILL], how)
    assert.deepEqual(names(null), ['Another agent’s default', 'claude', QUILL], how)
  })
  assert.deepEqual([[], [QUILL], ['claude' as AgentId, QUILL]].map(needsSetup), [true, true, false])
  assert.deepEqual(agentsShown([], QUILL), [])
  assert.deepEqual(agentsShown(['claude'], 'codex'), ['claude'])
})

test('an answer from the server that names an agent this page doesn’t know is what New chat, an issue and a conversation use', async () => {
  const names = { model: 'quill-large', label: 'quill-large' }
  for (const [now, usual] of [[[computer(SENT)], 'Quill default'], [[computer(LAPTOP)], 'Another agent’s default']] as const) {
    await arrives({ before: BEFORE, now: [...now, session(QUILL)] }, how => {
      const { computer: own, computers, agentSessions: [talk] } = getState()
      const answered = (model: string | null, ask: Partial<Parameters<typeof runModel>[0]> = {}) => {
        const found = workTarget(own, computers, toAnswer({ ...chosen, model }))
        const choice = runModel({ ...found, ...ask })
        const runs = chosenModel(found.target, choice.agent, choice.model)
        return { agent: choice.agent, model: sentModel(found, choice.agent, runs), label: runs.label }
      }
      assert.deepEqual(answered('quill-large'), { agent: QUILL, ...names }, how)
      assert.deepEqual(answered(null), { agent: QUILL, model: null, label: usual }, how)
      assert.deepEqual(answered('quill-large', { issue: { id: 'ADV-1' } }), { agent: QUILL, ...names }, how)
      assert.deepEqual(answered('quill-large', { session: talk }), { agent: QUILL, ...names }, how)
    })
  }
})

test('New chat, an issue and a conversation never show Claude Code in place of an agent this page doesn’t know, with Claude Code ready and with nothing ready', async () => {
  const signedOut = { ...SENT, agents: SENT.agents.map(one => one.id === 'claude' ? { ...one, problem: 'signed_out' as const } : one) }
  const laptops = { 'Claude Code ready': [SENT, ['claude', QUILL]], 'nothing ready': [signedOut, [QUILL]] } as const
  for (const [state, [laptop, shown]] of Object.entries(laptops)) {
    for (const [from, saved, answer] of [['the default', QUILL, undefined], ['the server', 'claude', toAnswer(chosen)]] as const) {
      await arrives({ before: BEFORE, now: [computer(laptop as Computer), session(QUILL), setting(saved)] }, how => {
        const { computer: own, computers, agentSessions: [talk] } = getState()
        const found = workTarget(own, computers, answer)
        const about = `${state}, from ${from}, ${how}`
        assert.deepEqual(found.agentIds, shown, about)
        for (const ask of [{}, { issue: { id: 'ADV-1' } }, { session: talk }]) {
          const { agent, model } = runModel({ ...found, ...ask })
          assert.equal(agent, QUILL, about)
          assert.equal(AGENTS[agent].label, 'Quill', about)
          assert.equal(chosenModel(found.target, agent, model).label, 'Quill default', about)
          assert.equal(sentModel(found, agent, chosenModel(found.target, agent, model)), null, about)
        }
      })
    }
  }
})

test('why a run went to an agent this page doesn’t know names that agent in every sentence', async () => {
  const ranFor = (reason: 'picked' | 'continues' | 'default_agent') => ({ agent: QUILL, choice: { kind: 'chat', source: 'quill/mark/one', label: 't•••@k•••.com', reason } }) as unknown as AgentRun
  await arrives({ before: BEFORE, now: [computer(SENT)] }, how => {
    for (const [reason, why] of [
      ['picked', 'You chose Quill.'],
      ['continues', 'It continued earlier work, so it kept Quill.'],
      ['default_agent', 'No account was set for issues, chats and tools, so Legan chose Quill.'],
    ] as const) assert.deepEqual(whyOf(ranFor(reason), { name: 'Laptop' }), { what: 'Quill, t•••@k•••.com on Laptop.', why }, how)
  })
  await arrives({ before: BEFORE, now: [computer(LAPTOP)] }, how => {
    assert.deepEqual(whyOf(ranFor('continues'), { name: 'Laptop' }), { what: 'Another agent, t•••@k•••.com on Laptop.', why: 'It continued earlier work, so it kept another agent.' }, how)
  })
})

test('a conversation offers no choice of model for an agent this page doesn’t know', () => {
  assert.equal(picksModel(['claude', QUILL], QUILL), false)
  assert.equal(picksModel(['claude', QUILL], 'claude'), true)
  assert.equal(picksModel(['claude'], 'codex'), false)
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
