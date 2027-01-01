import assert from 'node:assert/strict'
import test from 'node:test'
import { modelName, workTarget } from '../../lib/agent/computer.ts'
import { choiceOn } from './modelChoice.ts'
import { startPick } from './pick.ts'
import { chosenModel, modelRows, moveWork, pickFor, pickWorkModel, runModel, sentModel, touched, workPick } from './runModel.ts'
import { agentsWith, thereFor, toAnswer } from './workTarget.ts'
import type { AgentId, Computer, ThisComputer } from '../../../../shared/index.ts'

const MODEL = { grok: 'model-one', codex: 'gpt-6.2-sol' } as const
const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' } as const
const setting = (agent: AgentId): ThisComputer => ({ agent, agents: {}, enabled: {}, models: {}, machine: 'desk' }) as unknown as ThisComputer
const desk = (more: Partial<Computer>, ...agents: Computer['agents']) => ({ id: 'desk', name: 'Desk', os: 'Linux', status: 'online', lastSeenAt: '2026-12-29T08:00:00.000Z', agents: [CLAUDE, ...agents], ...more }) as Computer
const again = <T>(value: T): T => JSON.parse(JSON.stringify(value))

for (const agent of ['grok', 'codex'] as const) {
  const model = MODEL[agent]
  const ready = { id: agent, name: agent, version: '1.0.121', model: null, models: [model] }
  const away = {
    'ready': desk({}, ready),
    'being checked': desk({}, { id: agent, name: agent, version: '1.0.121', model: null, problem: 'unchecked' }),
    'on a computer that just went offline': desk({ status: 'offline' }, ready),
    'on a computer that has not reported yet': desk({ lastSeenAt: null, agents: [] }),
    'signed out': desk({}, { ...ready, models: undefined, problem: 'signed_out' } as Computer['agents'][number]),
    'not installed any more': desk({}),
  }
  for (const [state, computer] of Object.entries(away)) {
    const own = setting('claude')
    const shown = (saved: ReturnType<typeof pickWorkModel>) => {
      const pick = workPick(saved, 'claude', thereFor(own, [computer], saved.machine, 'claude'))
      const found = workTarget(own, [computer], toAnswer(null, pick?.machine))
      const agentIds = agentsWith(found, pick?.agent)
      const choice = runModel({ target: found.target, agentIds, pick })
      const runs = chosenModel(found.target, choice.agent, choice.model)
      return { button: [choice.agent, runs.value], marked: modelRows(found.target, choice.agent, choice.agent, runs).filter(row => row.value === runs.value).map(row => row.label), sent: startPick(touched(choice, pick)), model: sentModel({ target: found.target, agentIds }, choice.agent, runs), chip: choiceOn({ ...found, agentIds }, pick).agent }
    }

    test(`${agent} picked for new work stays on the button and is what Send starts while it is ${state}, also after a reload`, () => {
      for (const machine of [undefined, 'desk']) for (const saved of [pickWorkModel(agent, model, machine), again(pickWorkModel(agent, model, machine))]) {
        const { button, sent, model: named, chip } = shown(saved)
        assert.deepEqual([button, named, chip], [[agent, model], model, agent])
        assert.deepEqual([sent?.agent, sent?.model, sent?.machine], [agent, model, machine])
      }
    })

    test(`the open model menu marks the ${agent} model picked for new work once while the agent is ${state}`, () => {
      const { button, marked } = shown(pickWorkModel(agent, model, 'desk'))
      assert.deepEqual(marked, [modelName(button[1], agent)])
    })

    test(`${agent} picked for one issue stays there while it is ${state}, and another issue keeps its own`, () => {
      const { target, agentIds } = workTarget(own, [computer])
      const issue = { id: 'ADV-1', build: { agent, model, at: '2026-12-29T08:00:00.000Z' } }
      const choice = runModel({ target, agentIds, issue })
      assert.deepEqual([choice.agent, choice.model, choice.from], [agent, model, 'build'])
      assert.equal(pickFor({ issue })?.agent, agent)
      assert.equal(runModel({ target, agentIds, issue: { id: 'ADV-2' } }).agent, 'claude')
      assert.equal(pickFor({ issue: { id: 'ADV-2' } }), null)
    })
  }

  test(`moving work to a computer without ${agent} keeps the pick there and on the way back`, () => {
    let saved = pickWorkModel(agent, model, 'desk')
    for (const [machine, there] of [['other', ['claude']], ['desk', ['claude', agent]]] as [string, AgentId[]][]) {
      saved = moveWork(again(saved), machine)
      const pick = workPick(saved, 'claude', there)
      assert.deepEqual([pick?.agent, pick?.model, pick?.machine], [agent, model, machine])
    }
  })

  test(`${agent} as the agent set for this work stays after a switch of the computer while it is being checked there`, () => {
    const own = setting(agent)
    const moved = moveWork(undefined, 'desk')
    for (const [state, expected] of [['being checked', agent], ['on a computer that has not reported yet', agent], ['ready', agent], ['not installed any more', 'claude']] as const) {
      const there = thereFor(own, [away[state]], 'desk', agent)
      assert.equal(workPick(moved, agent, there, null)?.agent, expected, state)
    }
  })

  test(`a new chat names ${agent} when the server says the work goes to it, also while it waits`, () => {
    const found = workTarget(setting(agent), [away['signed out']], toAnswer({ agent, source: null, model: null, machine: 'desk' }))
    assert.equal(runModel({ target: found.target, agentIds: agentsWith(found, null, agent) }).agent, agent)
  })
}
