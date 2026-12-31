import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS, nameOf } from '../../platform/agents/agentList.ts'
import type { Choices } from './computersText.ts'
import { findAi, type WantedAi } from './wantedAi.ts'
import { shortTitle, subagentNamed } from './shortNames.ts'

type Computer = Choices[number]
type Choice = Computer['agents'][number]

const choice = (agent: AgentId, over: Partial<Choice> = {}): Choice => ({ agent, source: `${agent}/mark/1`, own: 'agac_1/1', kind: 'account', name: null, costs: false, models: [], state: 'ready', windows: [], fullUntil: null, ...over })
const gateway = (over: Partial<Choice> = {}): Choice => choice('claude', { source: 'asrc_1/1', kind: 'local', name: 'Gateway', models: ['qwen-coder'], ...over })
const computer = (name: string, agents: Choice[], over: Partial<Computer> = {}): Computer => ({ id: `mach_${name}`, name, state: 'ready', places: 2, load: { taken: 0, waiting: 0 }, agents, ...over })
const codex = (over: Partial<Choice> = {}) => choice('codex', { models: ['gpt-one', 'gpt-two'], ...over })

const STUDIO = computer('Studio', [choice('claude'), codex(), gateway()])
const LAPTOP = computer('Laptop', [choice('claude'), codex({ state: 'agent_missing', source: null, models: [] })])
const ALL = [STUDIO, LAPTOP, computer('Old', [choice('claude')], { state: 'offline' }), computer('Rest', [choice('claude')], { state: 'paused' })]

const pick = (wanted: WantedAi, all: Choices = ALL) => {
  const found = findAi(all, wanted)
  assert.ok('pick' in found, JSON.stringify(found))
  return found.pick
}
const refused = (wanted: WantedAi, all: Choices = ALL) => {
  const found = findAi(all, wanted)
  assert.ok('refused' in found, JSON.stringify(found))
  return found.refused
}

test('no wish leaves the choice to Legan, also without a computer', () => {
  assert.deepEqual([pick({}), pick({}, [])], [{}, {}])
})

test('an agent, a model and a computer are found by name in any case', () => {
  for (const id of AGENT_IDS) for (const name of [id, nameOf(id), AGENTS[id].maker.toUpperCase(), `${nameOf(id)} account`]) assert.deepEqual(pick({ agent: name }, [computer('Desk', [choice(id)])]), { agent: id })
  assert.deepEqual(pick({ agent: 'Codex', model: 'GPT-One', computer: 'studio' }), { agent: 'codex', model: 'gpt-one', machine: 'mach_Studio' })
  assert.deepEqual(pick({ model: 'gpt-two' }), { agent: 'codex', model: 'gpt-two' })
  assert.deepEqual(pick({ computer: 'Laptop' }), { machine: 'mach_Laptop' })
})

test('an own address is found by its name and by its model, and keeps the model it has', () => {
  for (const wanted of [{ agent: 'gateway' }, { model: 'qwen-coder' }, { agent: 'Gateway', model: 'qwen-coder' }]) assert.deepEqual(pick(wanted), { source: 'asrc_1/1' })
  assert.deepEqual(pick({ agent: 'Gateway', computer: 'Studio' }), { source: 'asrc_1/1', machine: 'mach_Studio' })
})

test('an agent that takes any model gets a name Legan doesn’t know only when it is named itself', () => {
  assert.deepEqual(pick({ agent: 'claude', model: 'claude-next' }), { agent: 'claude', model: 'claude-next' })
  assert.equal(refused({ model: 'claude-next' }), 'None of the person’s computers has a model named "claude-next". Call list_computers for all of them.')
  assert.equal(refused({ agent: 'codex', model: 'gpt-three' }, [STUDIO]), 'None of the person’s computers has a model named "gpt-three" for Codex. Names like it: gpt-one, gpt-two. Call list_computers for all of them.')
  assert.equal(refused({ agent: 'Gateway', model: 'qwen-nope' }, [computer('Desk', [gateway({ models: [] })])]), 'None of the person’s computers has a model named "qwen-nope". Call list_computers for all of them.')
})

test('a name that fits two things is never picked in silence, and each name in the refusal works', () => {
  const both = [computer('Desk', [codex(), gateway({ name: 'Codex' })])]
  assert.equal(refused({ agent: 'codex' }, both), '"codex" fits more than one thing. Give one of these: "Codex account" as agent for the agent Codex; "Claude Code with Codex, an own address" as agent for Claude Code with “Codex”, an own address.')
  assert.deepEqual([pick({ agent: 'Codex account' }, both), pick({ agent: 'Claude Code with Codex, an own address' }, both)], [{ agent: 'codex' }, { source: 'asrc_1/1' }])

  const model = [computer('Desk', [codex({ models: ['gateway'] }), gateway()])]
  assert.match(refused({ agent: 'gateway' }, model), /fits more than one thing.*"Claude Code with Gateway, an own address" as agent.*"gateway" as model and "Codex" as agent for a model of Codex/)
  assert.deepEqual(pick({ agent: 'Codex', model: 'gateway' }, model), { agent: 'codex', model: 'gateway' })

  const twice = [computer('Desk', [codex(), gateway({ models: ['gpt-one'] })])]
  assert.equal(refused({ model: 'gpt-one' }, twice), '"gpt-one" is a model of Codex and Claude Code with “Gateway”, an own address. Say which one you mean, as agent: "Codex" or "Claude Code with Gateway, an own address".')
  assert.deepEqual([pick({ agent: 'Codex', model: 'gpt-one' }, twice), pick({ agent: 'Claude Code with Gateway, an own address', model: 'gpt-one' }, twice)], [{ agent: 'codex', model: 'gpt-one' }, { source: 'asrc_1/1' }])

  const two = [computer('Desk', [gateway()]), computer('Lab', [gateway({ source: 'asrc_2/1' })])]
  assert.equal(refused({ agent: 'Gateway' }, two), 'Claude Code with “Gateway”, an own address is on “Desk” and “Lab”. Name the computer too.')
  assert.deepEqual(pick({ agent: 'Gateway', computer: 'Lab' }, two), { source: 'asrc_2/1', machine: 'mach_Lab' })

  const twins = [computer('Mac', [codex()], { id: 'a' }), computer('Mac', [codex()], { id: 'b' })]
  assert.equal(refused({ computer: 'mac' }, twins), '"mac" fits 2 computers. Name one of them: “Mac 1” and “Mac 2”.')
  assert.deepEqual(pick({ computer: 'Mac 2' }, twins), { machine: 'b' })
})

test('what is given in the wrong place is named with its right place', () => {
  assert.equal(refused({ agent: 'gpt-one' }), '"gpt-one" is a model of Codex, not an agent. Give it as model.')
  assert.equal(refused({ agent: 'Claude Code', model: 'gpt-one' }), '"gpt-one" is a model of Codex, not of Claude Code. Name that one, or leave the model out.')
  assert.equal(refused({ agent: 'gemini' }), 'Legan knows no agent named "gemini". It knows Claude Code, Codex, Grok Build.')
})

test('the name of an address or an agent given as model is refused with what it is and how to give it', () => {
  const address = 'Claude Code with “Gateway”, an own address, not a model. Give it as agent, and leave the model out.'
  assert.equal(refused({ model: 'gateway' }), `"gateway" is ${address}`)
  assert.equal(refused({ agent: 'Codex', model: 'Gateway' }), `"Gateway" is ${address}`)
  assert.equal(refused({ model: 'Codex' }), '"Codex" is the agent Codex, not a model. Give it as agent, and leave the model out.')
  assert.equal(refused({ model: 'codex' }, [computer('Desk', [codex(), gateway({ name: 'Codex' })])]), '"codex" is not a model, and fits more than one thing. Leave the model out. Give one of these: "Codex account" as agent for the agent Codex; "Claude Code with Codex, an own address" as agent for Claude Code with “Codex”, an own address.')
  assert.deepEqual(pick({ model: 'gateway' }, [computer('Desk', [codex({ models: ['gateway'] }), gateway()])]), { agent: 'codex', model: 'gateway' })
})

test('a computer that is off, paused or unknown, and an agent that is not ready there, each have their own sentence', () => {
  assert.equal(refused({ computer: 'Old' }), '“Old” is offline. Leave the computer out and Legan takes one that is on, or ask the person to turn it on.')
  assert.equal(refused({ computer: 'Rest' }), '“Rest” is paused. Leave the computer out, or ask the person to resume it in Router.')
  assert.equal(refused({ computer: 'Lab' }), 'The person has no computer named "Lab". Their computers: “Studio”, “Laptop”, “Old” and “Rest”.')
  assert.equal(refused({ computer: 'Lab' }, []), 'The person has no computer connected to Legan. They can connect one in Router.')
  assert.equal(refused({ agent: 'codex', computer: 'Laptop' }), 'Codex can’t work on “Laptop” now: not installed there. It is ready on “Studio”. Name that one, or leave the computer out.')
  assert.equal(refused({ agent: 'codex', model: 'gpt-one', computer: 'Laptop' }), 'Codex with the model "gpt-one" isn’t on “Laptop”. It is ready on “Studio”. Name that one, or leave the computer out.')
  assert.equal(refused({ agent: 'codex' }, [computer('Desk', [codex({ state: 'agent_outdated' })])]), 'Codex can’t work on “Desk” now: too old there, so the person has to update it. Choose another agent.')
  assert.match(refused({ agent: 'codex' }, [computer('Desk', [codex({ state: 'outside_text' })])]), /^Codex can’t work for this chat, because this chat holds a file or text from someone else/)
  assert.equal(refused({ agent: 'grok' }), 'Grok Build is on none of the person’s computers. Choose another agent.')
})

test('sub-agents have short names in the order of their start, and an unknown one gives those there are', () => {
  const all = ['Compare prices', 'Read the “contract”'].map((title, i) => ({ session: `sub-${i}`, title, clean: true, number: i + 1 }))
  assert.deepEqual([subagentNamed(all, 'a2', 3), subagentNamed(all, ' A1 ', 3)], [{ found: all[1] }, { found: all[0] }])
  for (const asked of ['A3', 'A0', 'A01', 'sub-0', '']) assert.deepEqual(subagentNamed(all, asked, 3), { refused: `This chat has no sub-agent named ${JSON.stringify(asked)}. It has A1 “Compare prices” and A2 “Read the contract”. If the person deleted its chat and the work is still needed, start a new sub-agent with a new key.` })
  assert.deepEqual(subagentNamed(all.map(one => ({ ...one, clean: false })), 'A3', 3), { refused: 'This chat has no sub-agent named "A3". It has A1 and A2. If the person deleted its chat and the work is still needed, start a new sub-agent with a new key.' })
  assert.deepEqual(subagentNamed([], 'A1', 3), { refused: 'This chat has no sub-agent. If the person deleted its chat and the work is still needed, start a new sub-agent with a new key.' })
  assert.match(JSON.stringify(subagentNamed([{ ...all[1]!, number: 2 }], 'A1', 3)), /no sub-agent named.*It has A2/)
  assert.deepEqual(subagentNamed([], 'A1', 0), { refused: 'This chat has no sub-agent.' })
  for (const asked of ['A3', 'chat', 'A0']) assert.deepEqual(subagentNamed(all, asked, 2), { refused: `This chat has no sub-agent named "${asked}". It has A1 “Compare prices” and A2 “Read the contract”.` })
  assert.deepEqual(subagentNamed([all[1]!], 'A3', 2), { refused: 'This chat has no sub-agent named "A3". It has A2 “Read the contract”.' })
  assert.equal(shortTitle('t'.repeat(200)).length, 82)
})
