import assert from 'node:assert/strict'
import test from 'node:test'
import { agentChoice, demoComputer, modelOf, modelsOf, workTarget } from '../../lib/agent/computer.ts'
import { hubPlaces } from '../../lib/hubs/hubs.ts'
import { runModel } from './runModel.ts'
import { factsOf, goesOnThroughHub, hubWhy, sessionComputer, severalOf, toAnswer } from './workTarget.ts'
import type { AgentAccount, AiSource, Computer, Hub, HubCaller, HubUse, ThisComputer } from '../../../../shared/index.ts'

const settings = (c: Partial<ThisComputer>) => c as ThisComputer
const claudeOnly = { id: 'mach_1', name: 'Studio Mac', status: 'online', agents: [{ id: 'claude', version: '2.1.347', model: 'sonnet' }] } as Computer

test('a synced computer offers only the agents it reports ready', () => {
  const { chosen, target, agentIds } = workTarget(settings({ agent: 'codex', enabled: { claude: true, codex: true } }), [claudeOnly])
  assert.equal(chosen!.id, 'mach_1')
  assert.deepEqual(agentIds, ['claude'])
  assert.equal(target.agents.claude!.model, 'sonnet')
})

test('an agent with a problem or switched off is not offered', () => {
  const record = { ...claudeOnly, agents: [...claudeOnly.agents, { id: 'codex', version: '0.177.3', problem: 'signed_out' }] } as Computer
  assert.deepEqual(workTarget(settings({ enabled: { claude: true, codex: true } }), [record]).agentIds, ['claude'])
  assert.deepEqual(workTarget(settings({ enabled: { claude: false } }), [claudeOnly]).agentIds, [])
})

test('no computer offers no agent', () => {
  assert.deepEqual(workTarget(settings({}), []).agentIds, [])
})

test('the demo computer, not synced, still offers both agents', () => {
  const { synced, agentIds } = workTarget(demoComputer(), undefined)
  assert.equal(synced, false)
  assert.deepEqual(agentIds, ['claude', 'codex'])
})

test('a run on this computer never names a Codex model it does not offer', () => {
  const computer = { ...demoComputer(), models: { codex: 'gpt-5-codex' } }
  assert.deepEqual(agentChoice(computer, 'codex'), { agent: 'codex', model: undefined })
  assert.deepEqual(agentChoice(computer, 'codex', 'gpt-6.2-sol'), { agent: 'codex', model: 'gpt-6.2-sol' })
  assert.deepEqual(agentChoice({ ...computer, models: { codex: 'gpt-6.2-sol' } }, 'codex', 'default'), { agent: 'codex', model: undefined })
})

const account = { id: 'agac_1', machine: 'mach_1', agent: 'claude', source: 'claude/mark/one', state: 'ready' } as AgentAccount
const gateway: AiSource = { id: 'asrc_one', machine: 'mach_1', agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }

test('the rule is asked again when an address changes', () => {
  const asks = (aiSources: AiSource[]) => factsOf({ computers: [claudeOnly], agentAccounts: [account], aiSources, computer: settings({}), agentSessions: [], issues: [], documents: [] }, {})
  const before = asks([gateway])
  assert.equal(asks([{ ...gateway }]), before)
  for (const changed of [[], [{ ...gateway, state: 'off' as const }], [{ ...gateway, model: 'small-model' }], [{ ...gateway, source: 'asrc_one/2' }], [{ ...gateway, name: 'Renamed' }]]) assert.notEqual(asks(changed), before)
})

test('one sign-in and one address of the same program are several, and an address that is off or of another program is not', () => {
  const several = (...aiSources: AiSource[]) => severalOf({ agentAccounts: [account], aiSources }, 'claude')
  assert.deepEqual([several(), several(gateway), several({ ...gateway, state: 'off' }), several({ ...gateway, agent: 'codex' })], [false, true, false, false])
})

const joined: HubCaller = { join: 'j1', machine: 'mach_1', name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }
const hub: Hub = { id: 'desk', machine: 'desk', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [joined] }

test('the rule is asked again when a hub goes off, its accounts change, or a computer joins or leaves, and not when it was only used', () => {
  const asks = (hubs: Hub[]) => factsOf({ computers: [claudeOnly], agentAccounts: [account], aiSources: [], hubs, computer: settings({}), agentSessions: [], issues: [], documents: [] }, {})
  const before = asks([hub])
  assert.equal(asks([{ ...hub, callers: [{ ...joined, lastUsedAt: '2026-12-24T10:00:00.000Z' }] }]), before)
  const changes: Partial<Hub>[] = [
    { on: false }, { accounts: [] }, { accounts: [{ ...hub.accounts[0]!, on: false }] }, { callers: [] }, { callers: [joined, { ...joined, join: 'j2', machine: 'mach_2' }] },
    { callers: [{ ...joined, state: 'offered' }] }, { callers: [{ ...joined, refusal: { by: 'hub', reason: 'tagged' } }] },
  ]
  for (const change of changes) assert.notEqual(asks([{ ...hub, ...change }]), before, JSON.stringify(change))
  assert.notEqual(asks([]), before)
})

test('one sign-in and one hub are several only for the agent that the hub has an account for, and only when a computer has joined the hub', () => {
  const codex = { ...account, id: 'agac_2', agent: 'codex', source: 'codex/mark/one' } as AgentAccount
  const several = (agent: 'claude' | 'codex', ...hubs: Hub[]) => severalOf({ agentAccounts: [account, codex], hubs }, agent)
  assert.deepEqual([several('claude'), several('claude', hub), several('codex', hub)], [false, true, false])
  const openai = { ...hub, accounts: [{ ...hub.accounts[0]!, form: 'responses' as const }] }
  assert.deepEqual([several('claude', openai), several('codex', openai)], [false, true])
  for (const callers of [[], [{ ...joined, state: 'offered' as const }]]) assert.equal(several('claude', { ...hub, callers }), false)
})

test('work that goes to an address shows the address’s model and no other, also on a computer that is signed out', () => {
  const signedOut = { ...claudeOnly, agents: [{ ...claudeOnly.agents[0]!, problem: 'signed_out' }] } as Computer
  const setting = settings({ agent: 'claude', enabled: { claude: true, codex: true }, models: { claude: 'opus' } })
  const { target, agentIds } = workTarget(setting, [signedOut], toAnswer({ agent: 'claude', source: 'asrc_one/1', model: 'big-model', machine: 'mach_1' }))
  assert.deepEqual([agentIds, modelsOf(target, 'claude').map(m => m.label), modelOf(target, 'claude').label], [['claude'], ['big-model'], 'big-model'])
  const usual = { target, agentIds }
  assert.equal(runModel({ ...usual, pick: { agent: 'claude', model: 'opus' } }).model, 'big-model')
  assert.equal(runModel({ ...usual, session: { agent: 'claude', model: 'opus', runs: [] } }).model, 'big-model')
  const signIn = workTarget(setting, [claudeOnly], toAnswer({ agent: 'claude', source: 'claude/mark/one', model: 'opus', machine: 'mach_1' }))
  assert.equal(modelsOf(signIn.target, 'claude').length, 3)
})

test('a hub that Legan chose for a chat says why and what it costs, and one with a local model only why', () => {
  const chosen = { agent: 'claude', source: 'claude/hub/desk', label: 'the hub on Desktop', model: null, machine: 'mach_1', account: null, reason: 'default_agent', because: 'your_default', hubBecause: 'no_sign_in_there' } as const
  const why = (accounts: Hub['accounts'], more = {}) => hubWhy({ ...chosen, ...more }, hubPlaces([{ ...hub, accounts }], [], [claudeOnly]), [claudeOnly])
  const [key] = hub.accounts as [Hub['accounts'][number]]
  const local = { ...key, id: 'local', kind: 'local' as const }
  const stands = 'Studio Mac has no connected Claude Code account, so this runs through the hub on Desktop.'
  assert.equal(why([key]), `${stands} It uses an API key, so your provider charges per use.`)
  assert.equal(why([key, local]), `${stands} When it uses an API key, your provider charges per use.`)
  assert.deepEqual([why([local]), why([{ ...key, on: false }]), why([{ ...key, form: 'responses' }])], [stands, stands, stands])
  assert.equal(why([key], { hubBecause: undefined }), null)
})

test('a chat that goes on through a hub says so before each message, also when the hub is the only account', () => {
  const goesOn = (source: string, reason: 'continues' | 'your_setting') => goesOnThroughHub({ source, reason })
  assert.deepEqual([goesOn('claude/hub/desk', 'continues'), goesOn('claude/hub/guest_1', 'continues')], [true, true])
  assert.deepEqual([goesOn('claude/mark/one', 'continues'), goesOn('claude/hub/desk', 'your_setting'), goesOnThroughHub(null)], [false, false, false])
})

const use: HubUse = { id: 'mach_1', machine: 'mach_1', mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }

test('the rule is asked again when the hub of another person changes, and it counts as one more account while it lets the computer in', () => {
  const asks = (hubUses: HubUse[]) => factsOf({ computers: [claudeOnly], agentAccounts: [account], aiSources: [], hubs: [], hubUses, computer: settings({}), agentSessions: [], issues: [], documents: [] }, {})
  for (const more of [{ state: 'silent' }, { mark: 'guest_2' }, { name: 'An' }, { forms: [] }, { limited: { until: '2999-01-01T12:00:00.000Z' } }] as Partial<HubUse>[]) assert.notEqual(asks([{ ...use, ...more }]), asks([use]), JSON.stringify(more))
  const several = (...hubUses: HubUse[]) => severalOf({ agentAccounts: [account], hubUses }, 'claude')
  assert.deepEqual([several(), several(use), several({ ...use, state: 'refused' })], [false, true, false])
})

test('work that goes through a hub names no model unless one was chosen, whatever the computer has set', () => {
  const setting = settings({ agent: 'claude', enabled: { claude: true, codex: true }, models: { claude: 'opus' } })
  const model = (chosen: Parameters<typeof toAnswer>[0]) => {
    const { target, agentIds } = workTarget(setting, [claudeOnly], toAnswer({ agent: 'claude', machine: 'mach_1', ...chosen }))
    return [runModel({ target, agentIds }).model, modelOf(target, 'claude').label]
  }
  assert.deepEqual(model({ source: 'claude/hub/desk', model: null }), [null, 'Claude Code default'])
  assert.deepEqual(model({ source: 'claude/hub/guest_1', model: null }), [null, 'Claude Code default'])
  const codex = workTarget(settings({ agent: 'codex', enabled: { claude: true, codex: true }, models: { codex: 'gpt-5.5' } }), [claudeOnly], toAnswer({ agent: 'codex', machine: 'mach_1', source: 'codex/hub/desk', model: null }))
  assert.equal(modelOf(codex.target, 'codex').label, 'Codex default')
  assert.deepEqual(model({ source: 'claude/hub/desk', model: 'haiku' }), ['haiku', 'Claude Haiku'])
  assert.deepEqual(model({ source: 'claude/mark/one', model: null }), ['sonnet', 'Claude Sonnet'])
})

test('session advice follows the run and never guesses a missing computer', () => {
  const desk = { ...claudeOnly, id: 'desk', os: 'Linux' }
  const state = { computer: settings({ machine: claudeOnly.id }), computers: [desk, claudeOnly] }
  assert.equal(sessionComputer(state, undefined), claudeOnly)
  assert.equal(sessionComputer(state, desk.id), desk)
  assert.equal(sessionComputer(state, 'gone'), undefined)
  assert.equal(sessionComputer(state, null), undefined)
  assert.equal(sessionComputer({ ...state, computer: settings({}) }, undefined), undefined)
})
