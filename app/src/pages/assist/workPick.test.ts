import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import type { AgentAccount, AgentId, Computer, SourceSetting, ThisComputer, WorkRunWith } from '../../../../shared/index.ts'

Object.assign(createRequire(import.meta.url)('react') as object, { useSyncExternalStore: (_: unknown, read: () => unknown) => read() })

const { demoComputer, workTarget } = await import('../../lib/agent/computer.ts')
const { getState, update } = await import('../../lib/store.ts')
const { chooseAccount, moveWork, onListed, pickFor, runModel, touched, chosenModel } = await import('./runModel.ts')
const { accountsOf } = await import('../../lib/accounts/accounts.ts')
const { outsideWork } = await import('./work/sendReason.ts')
const { startPick } = await import('./pick.ts')
const { useWorkPick: readWorkPick, toAnswer } = await import('./workTarget.ts')

const codex: SourceSetting = { agent: 'codex', model: 'gpt-6.2-sol', source: 'codex/mark/one' }
const claude: SourceSetting = { agent: 'claude', model: 'haiku', source: 'claude/mark/one' }
const machine = 'other'
const moved = moveWork(undefined, machine)
const set = (settings: Partial<ThisComputer>, runWith: WorkRunWith = moved, agents: AgentId[] = ['claude', 'codex', 'grok']) => {
  const computer = { ...demoComputer(), agent: 'claude' as const, enabled: {}, models: {}, ...settings }
  const other = { id: machine, name: 'Other', os: 'Linux', status: 'online', agents: agents.map(id => ({ id, version: '1', model: null, models: id === 'codex' ? ['gpt-6.2-sol'] : [] })) } as Computer
  update({ computer, computers: [other], workView: { ...getState()?.workView, runWith }, hubs: [], hubUses: [] })
}
const sent = (kind: 'chat' | 'document' | 'factory_chat') => pickFor({ pick: readWorkPick(kind) })

for (const kind of ['chat', 'document', 'factory_chat'] as const) {
  for (const reload of [false, true]) test(`switching computers keeps the agent and model set for ${kind} ${reload ? 'after reload' : 'on the same page'}`, () => {
    const route = kind === 'factory_chat' ? claude : codex
    const agent = kind === 'factory_chat' ? 'codex' : 'claude'
    set({ agent, routes: { [kind]: route } }, reload ? JSON.parse(JSON.stringify(moved)) : moved)
    assert.deepEqual(sent(kind), { agent: route.agent, model: route.model, usualModel: true, machine })
    const { computer, computers } = getState()
    const pick = readWorkPick(kind)
    const choice = runModel({ ...workTarget(computer, computers, { machine }), pick })
    assert.deepEqual(startPick(touched(choice, pick)), { agent: route.agent, model: route.model, usualModel: true, machine })
    assert.equal(getState().workView.runWith?.agent, undefined)
    assert.equal(sent(kind === 'chat' ? 'document' : 'chat')?.agent, agent)
  })
}

test('Factory keeps the computer and uses an able agent when the default and the setting cannot do Factory chats', () => {
  for (const routes of [{}, { factory_chat: codex }]) {
    set({ agent: 'codex', models: { claude: 'opus' }, routes })
    assert.deepEqual(sent('factory_chat'), { agent: 'claude', model: 'opus', usualModel: true, machine })
  }
})

test('a computer switch keeps the default model without a route and ignores an ended guest hub', () => {
  for (const routes of [{}, { chat: { ...claude, source: 'claude/hub/guest_one' } }]) {
    set({ agent: 'codex', models: { codex: codex.model! }, routes })
    assert.deepEqual(sent('chat'), { agent: 'codex', model: codex.model, usualModel: true, machine })
  }
})

test('a computer without the configured agent uses the available agent without the other model', () => {
  set({ routes: { chat: codex }, models: { claude: 'opus' } }, moved, ['claude', 'grok'])
  assert.deepEqual(sent('chat'), { agent: 'claude', model: null, machine })
})

test('a model picked by hand still wins over the chat setting after a switch and reload', () => {
  const saved = moveWork({ agent: 'claude', model: 'haiku', pickedAgent: true }, machine)
  set({ routes: { chat: codex } }, JSON.parse(JSON.stringify(saved)))
  assert.deepEqual(sent('chat'), { agent: 'claude', model: 'haiku', machine })
})

test('a chat set to an unfamiliar agent does not silently change provider', () => {
  const agent = 'quill' as AgentId
  set({ routes: { chat: { agent, source: null, model: 'large' } } })
  assert.deepEqual(sent('chat'), { agent, model: 'large', usualModel: true, machine })
})

test('changing the chat setting after switching computers changes the next pick without touching the saved computer', () => {
  set({ routes: { chat: claude } })
  assert.equal(sent('chat')?.agent, 'claude')
  update({ computer: { ...getState().computer, routes: { chat: codex } } })
  assert.deepEqual(sent('chat'), { agent: 'codex', model: codex.model, usualModel: true, machine })
  assert.deepEqual(getState().workView.runWith, { machine, model: null })
})

test('with an outside file the model and the start both name Codex while waiting and after a refusal', () => {
  set({ agent: 'codex', routes: {} })
  const { computer, computers } = getState()
  const pick = readWorkPick('chat')
  for (const chosen of [{ agent: 'claude' as const, machine: 'before' }, null]) {
    const found = workTarget(computer, computers, toAnswer(chosen, pick?.machine))
    const choice = runModel({ ...found, pick })
    assert.equal(chosenModel(found.target, choice.agent, choice.model).label, 'Codex default')
    assert.deepEqual(startPick(touched(choice, pick)), { agent: 'codex', model: 'default', usualModel: true, machine })
  }
})

for (const both of [true, false]) test(`choosing Claude Code for an outside file ${both ? 'keeps the switched computer when both have the account' : 'leaves placement to the server when only the first computer has the account'}`, () => {
  set({ agent: 'codex' })
  const other = getState().computers![0]!
  const first = { ...other, id: 'first', name: 'First' }
  const signIn: AgentAccount = {
    id: 'one', agent: 'claude', machine: first.id, label: 'Plan', method: 'claude.ai', source: 'claude/mark/one',
    plan: null, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null,
  }
  const computers = [first, other]
  const agentAccounts = both ? [signIn, { ...signIn, id: 'two', machine }] : [signIn]
  const computer = { ...getState().computer, machine: first.id }
  update({ computer, computers, agentAccounts })
  const listed = accountsOf({ computers, agentAccounts })
  const { agent, source } = outsideWork('not_held', listed)!.account!
  const stored = readWorkPick('chat')
  const selected = chooseAccount({ agent, source, model: null }, stored?.machine, id => workTarget(computer, computers, { machine: id }).agentIds, listed, agentAccounts)
  assert.deepEqual(startPick(selected), { source, pickedAccount: true, ...(both && { machine }) })
})

test('a computer that left the list is no longer picked for new work, and the agent and model picked by hand stay', () => {
  const away = (saved: WorkRunWith) => {
    set({ agent: 'codex' }, saved)
    const left = { ...getState().computers![0]!, id: 'left', name: 'Laptop' }
    update({ computers: [left] })
    return sent('chat')
  }
  assert.equal(away(moved), null)
  assert.deepEqual(away({ agent: 'claude', model: 'haiku', machine, pickedAgent: true }), { agent: 'claude', model: 'haiku' })
  assert.equal(away({ agent: 'claude', model: 'haiku', machine }), null)
  assert.deepEqual(getState().workView.runWith, { agent: 'claude', model: 'haiku', machine })
})

test('a picked computer stays picked until the list of computers has loaded', () => {
  set({})
  update({ computers: undefined })
  assert.equal(sent('chat')?.machine, machine)
})

test('an account chosen on the open page goes without the computer that left the list', () => {
  const held = { agent: 'claude' as const, source: 'claude/mark/one', model: null, machine }
  assert.deepEqual(startPick(onListed(held, [{ id: 'left' }])), { source: held.source, pickedAccount: true })
  for (const listed of [undefined, [{ id: machine }]]) assert.deepEqual(startPick(onListed(held, listed)), { source: held.source, pickedAccount: true, machine })
})
