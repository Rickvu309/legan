import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, Computer, ThisComputer } from '../../../../shared/index.ts'
import { agentChoice, demoComputer, workTarget } from '../../lib/agent/computer.ts'
import { choiceOn } from './modelChoice.ts'
import { moveWork, onComputer, pickFor, pickWorkModel, runModel, touched, workPick } from './runModel.ts'
import { toAnswer } from './workTarget.ts'
import { NEW_WORK, pickUsed, startPick } from './pick.ts'

const AGENTS = {
  claude: { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' },
  codex: { id: 'codex', name: 'Codex', version: '0.177.3', model: null },
  grok: { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null, models: ['model-one'] },
} satisfies Record<AgentId, Computer['agents'][number]>
const desk = (...ids: AgentId[]): Computer => ({
  id: 'desk', name: 'Desk', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false, agents: ids.map(id => AGENTS[id]),
})
const saved = (agent: AgentId, more: Partial<ThisComputer> = {}): ThisComputer => ({ ...demoComputer(), agents: {}, enabled: {}, models: {}, machine: 'desk', agent, ...more })
const NOT_CHOSEN = [
  { what: 'it is the only agent on the computer', usual: 'claude', on: desk('grok'), stays: 'claude' },
  { what: 'the default agent is missing', usual: 'codex', on: desk('grok'), stays: 'codex' },
  { what: 'the default agent is missing and another one is ready', usual: 'codex', on: desk('claude', 'grok'), stays: 'claude' },
  { what: 'the default agent is signed out', usual: 'claude', on: { ...desk('grok'), agents: [{ ...AGENTS.claude, problem: 'signed_out' }, AGENTS.grok] }, stays: 'claude' },
] satisfies { what: string; usual: AgentId; on: Computer; stays: AgentId }[]
const found = (usual: AgentId, on: Computer) => workTarget(saved(usual), [on])

test('a computer offers Grok Build, and the agent of the work stays the default one', () => {
  for (const { what, usual, on } of NOT_CHOSEN) {
    const { target, agentIds } = found(usual, on)
    assert.equal(target.agent, usual, what)
    assert.equal(agentIds.includes('grok'), true, what)
  }
  assert.equal(found('grok', desk('claude', 'grok')).target.agent, 'grok')
  assert.equal(workTarget(saved('claude'), [desk('grok')], toAnswer({ agent: 'grok', source: 'grok/mark/one', model: null, machine: 'desk' })).target.agent, 'grok')
})

test('new work gets Grok Build only when a person chose it for the work or made it the default', () => {
  for (const { what, usual, on, stays } of NOT_CHOSEN) {
    const { target, agentIds } = found(usual, on)
    const { agent, model } = runModel({ target, agentIds })
    assert.equal(agent, stays, what)
    assert.notEqual(model, 'model-one', what)
    assert.deepEqual(runModel({ target, agentIds, pick: { agent: 'grok', model: 'model-one' } }), { agent: 'grok', model: 'model-one', from: 'work' }, what)
  }
  assert.equal(runModel({ ...found('grok', desk('claude', 'grok')) }).agent, 'grok')
})

test('work whose agent is gone from the computer keeps its agent and does not go on with Grok Build', () => {
  const { target, agentIds } = found('claude', desk('grok'))
  const issueSession = { agent: 'codex' as const, runs: [{ agent: 'codex' as const, model: 'gpt-6-luna', startedAt: '2026-12-24T10:00:00.000Z' }] }
  assert.equal(runModel({ target, agentIds, issueSession }).agent, 'codex')
  assert.equal(runModel({ target, agentIds, pick: { agent: 'codex' } }).agent, 'codex')
})

test('the model menu does not fill in Grok Build, and keeps it to choose', () => {
  for (const { what, usual, on, stays } of NOT_CHOSEN) {
    const now = found(usual, on)
    const { agent, agentIds, offered } = choiceOn(now, null)
    assert.equal(agent, stays, what)
    assert.equal(offered, now.agentIds.includes(stays), what)
    assert.equal(agentIds.includes('grok'), true, what)
    assert.equal(choiceOn(now, { agent: 'grok', model: 'model-one' }).agent, 'grok', what)
  }
})

test('another computer for the work does not bring Grok Build with it', () => {
  const opus = { agent: 'claude' as const, model: 'opus' }
  assert.deepEqual(onComputer(['grok'], opus), opus)
  assert.deepEqual(onComputer(['codex', 'grok'], opus), { agent: 'codex', model: null })
  assert.deepEqual(onComputer(['claude', 'grok'], { agent: 'grok', model: 'model-one' }), { agent: 'grok', model: 'model-one' })
  assert.deepEqual(onComputer([], opus), opus)
})

test('work on this computer starts with Grok Build only when it is asked for or is the default', () => {
  const only = saved('claude', { agents: { grok: { version: '1.0.121', state: 'ready' } } })
  assert.equal(agentChoice(only, null), null)
  assert.equal(agentChoice(only, 'codex'), null)
  assert.equal(agentChoice(only, 'grok')?.agent, 'grok')
  assert.equal(agentChoice({ ...only, agent: 'grok' }, null)?.agent, 'grok')
})

test('moving from a Mac to Linux uses the default agent when it becomes available', () => {
  const mac = found('grok', desk('claude'))
  const fallback = runModel(mac)
  assert.equal(fallback.agent, 'claude')
  for (const linux of [desk('grok'), desk('claude', 'grok')]) {
    const there = found('grok', { ...linux, os: 'Linux' })
    const move = workPick(moveWork(undefined, linux.id), mac.target.agent, there.agentIds)
    assert.deepEqual(move, { agent: 'grok', model: null, machine: linux.id })
    assert.equal(runModel({ ...there, pick: move }).agent, 'grok')
  }
  const explicit = { agent: 'claude' as const, model: 'opus' }
  assert.deepEqual(onComputer(['claude', 'grok'], explicit), explicit)
})

for (const reload of [false, true]) for (const linux of [desk('claude', 'grok'), desk('grok')]) {
  test(`a computer pick follows the new default on Linux with ${linux.agents.length === 1 ? 'Grok Build alone' : 'both agents'} ${reload ? 'after reload' : 'on the same page'}`, () => {
    const mac = found('claude', desk('claude'))
    const first = moveWork(undefined, 'mac')
    assert.deepEqual(workPick(first, 'claude', mac.agentIds), { machine: 'mac', agent: 'claude', model: null })
    if (reload) pickUsed(NEW_WORK)
    const there = found('grok', { ...linux, os: 'Linux' })
    for (const saved of [reload ? JSON.parse(JSON.stringify(first)) : first, { machine: 'mac', agent: 'claude', model: 'opus' }]) {
      assert.equal(workPick(saved, 'grok', mac.agentIds)?.machine, 'mac')
      const next = moveWork(saved, 'linux')
      const pick = workPick(next, 'grok', there.agentIds)
      const expected = { agent: 'grok', model: null, machine: 'linux' }
      assert.deepEqual(pickFor({ pick }), expected)
      const sent = startPick(touched(runModel({ ...there, pick }), pick))
      assert.equal(sent?.agent, 'grok')
      assert.equal(sent?.machine, 'linux')
      assert.equal(sent?.chosen, undefined)
    }
  })
}

test('a model choice keeps its agent across computers and reloads without restoring a live click', () => {
  for (const agent of ['claude', 'grok'] as const) {
    const model = agent === 'claude' ? 'opus' : 'model-one'
    const usual = agent === 'claude' ? 'grok' : 'claude'
    const saved = pickWorkModel(agent, model, 'desk')
    const there = ['claude', 'grok'] as const
    assert.equal(pickFor({ pick: workPick(saved, usual, there) })?.chosen, agent === 'grok' ? true : undefined)
    pickUsed(NEW_WORK)
    const moved = moveWork(JSON.parse(JSON.stringify(saved)), 'linux')
    assert.deepEqual(pickFor({ pick: workPick(moved, usual, there) }), { agent, model, usualModel: false, machine: 'linux' })
  }
})

test('the side panel follows the default on a saved computer and leaves the old model behind', () => {
  const stored = { machine: 'desk', agent: 'claude', model: 'opus' }
  const target = found('grok', desk('claude', 'grok'))
  const pick = workPick(stored, 'grok', target.agentIds)
  assert.deepEqual(pickFor({ pick }), { agent: 'grok', model: null, machine: 'desk' })
  assert.equal(runModel({ ...target, pick }).agent, 'grok')
})

for (const route of [['Mac', 'another Mac', 'Linux'], ['Linux', 'Mac', 'Linux']]) {
  test(`moving from ${route.join(' to ')} keeps a chosen model and leaves an automatic fallback behind`, () => {
    for (const explicit of [false, true]) {
      let stored = explicit ? pickWorkModel('claude', 'opus') : undefined
      for (const machine of route) {
        const linux = machine === 'Linux'
        const computer = { ...(linux ? desk('claude', 'grok') : desk('claude')), id: machine, os: linux ? 'Linux' : 'macOS' }
        const target = found('grok', computer)
        stored = moveWork(stored, machine)
        const pick = workPick(stored, 'grok', target.agentIds)
        const agent = linux && !explicit ? 'grok' : 'claude'
        assert.deepEqual(pickFor({ pick }), { agent, machine, model: explicit ? 'opus' : null, ...(explicit && { usualModel: false }) })
        const sent = startPick(touched(runModel({ ...target, pick }), pick))
        assert.equal(sent?.agent, agent)
        assert.equal(sent?.machine, machine)
        assert.equal(sent?.chosen, undefined)
      }
      pickUsed(NEW_WORK)
    }
  })
}

test('an older model choice saved without a computer survives a move and reload', () => {
  const choice = { agent: 'codex', model: 'gpt-6.2-sol' }
  const there = ['claude', 'codex'] as const
  assert.deepEqual(workPick(choice, 'claude', there), choice)
  const moved = moveWork(choice, 'desk')
  assert.deepEqual(moved, { ...choice, machine: 'desk', pickedAgent: true })
  pickUsed(NEW_WORK)
  assert.deepEqual(pickFor({ pick: workPick(JSON.parse(JSON.stringify(moved)), 'claude', there) }), { ...choice, machine: 'desk' })
})

test('an older model saved with a computer follows the default after a move and reload', () => {
  const choice = { agent: 'codex', model: 'gpt-6.2-sol', machine: 'desk' }
  const there = ['claude', 'codex'] as const
  assert.deepEqual(workPick(choice, 'claude', there), { agent: 'claude', model: null, machine: 'desk' })
  const moved = moveWork(choice, 'other')
  assert.deepEqual(moved, { machine: 'other', model: null })
  pickUsed(NEW_WORK)
  assert.deepEqual(pickFor({ pick: workPick(JSON.parse(JSON.stringify(moved)), 'claude', there) }), { agent: 'claude', model: null, machine: 'other' })
})
