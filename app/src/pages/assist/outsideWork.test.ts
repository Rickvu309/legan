import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, Computer } from '../../../../shared/index.ts'
import { accountsOf, choicesFor } from '../../lib/accounts/accounts.ts'
import { followUpPick, startPick } from './pick.ts'
import { moveAccount, moveWork, pickFor, workPick } from './runModel.ts'
import { outsideWork } from './work/sendReason.ts'

const desk: Computer = {
  id: 'desk', name: 'Desk', os: 'Linux', status: 'online', runnerVersion: null, updateAvailable: false, lastSeenAt: null,
  agents: ['claude', 'codex', 'grok'].map(id => ({ id, name: id, version: '1', model: null })),
}
const account: AgentAccount = {
  id: 'one', agent: 'claude', machine: desk.id, label: 'Plan', method: 'claude.ai', source: 'claude/mark/one',
  plan: null, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null,
}
const listed = (agentAccounts: AgentAccount[], computer = desk) => accountsOf({ computers: [computer], agentAccounts })

test('only a ready account that can take outside text is offered for the next try', () => {
  const accounts = listed([
    { ...account, id: 'two', agent: 'codex', source: 'codex/mark/two', method: 'chatgpt' },
    { ...account, id: 'three', agent: 'grok', source: 'grok/mark/three', method: 'grok.com' },
    account,
  ])
  const action = outsideWork('not_held', accounts)!
  assert.equal(action.label, 'Run with Claude Code')
  assert.equal(action.chooseLabel, 'Choose Claude Code')
  assert.equal(action.place, null)
  assert.deepEqual(action.accounts.map(one => one.source), [account.source])
  assert.equal(action.account?.source, account.source)
  for (const reason of [null, undefined, 'sandbox', 'plan_limit', 'agent_not_chosen', 'other']) assert.equal(outsideWork(reason, accounts), null)
})

test('an offline computer, a signed out account and no account offer Router', () => {
  for (const accounts of [listed([account], { ...desk, status: 'offline' }), listed([{ ...account, state: 'signed_out' }]), []]) {
    const action = outsideWork('not_held', accounts)!
    assert.equal(action.account, null)
    assert.equal(action.help, 'To run this, get Claude Code ready on one of your computers.')
    assert.deepEqual(action.accounts, [])
  }
})

const shared = accountsOf({ computers: [desk], hubUses: [{ id: desk.id, machine: desk.id, mark: 'guest_1', name: 'Studio', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }] })

test('a shared hub keeps its agreement and its exact source for new work and follow-ups', () => {
  const accounts = shared
  const action = outsideWork('not_held', accounts)!
  assert.deepEqual(action.place, choicesFor('chat', accounts)[0])
  assert.equal(action.place?.description, 'Its owner pays')
  const target = action.account!
  assert.ok(target.hub?.guest)
  const touched = { agent: target.agent, source: target.source, model: null }
  assert.deepEqual(startPick(touched), { source: target.source, pickedAccount: true })
  assert.deepEqual(followUpPick({ agent: target.agent, asked: null, source: account.source! }, 'opus', touched), { source: target.source, pickedAccount: true })
})

const key: AgentAccount = { ...account, id: 'key', source: 'claude/mark/key', method: 'api_key' }
const second: AgentAccount = { ...account, id: 'second', source: 'claude/mark/second' }

const address = accountsOf({ computers: [desk], aiSources: [{ id: 'asrc_one', machine: desk.id, agent: 'claude', name: 'Workspace', kind: 'key', host: 'workspace.example', model: 'model', source: 'asrc_one/1', state: 'ready' }] })

test('a key or an address on its own shows its menu name and cost before the press', () => {
  for (const accounts of [listed([key]), address]) {
    const action = outsideWork('not_held', accounts)!
    assert.equal(action.account?.source, accounts[0]!.source)
    assert.equal(action.showMenu, false)
    assert.deepEqual(action.place, choicesFor('chat', accounts)[0])
    assert.equal(action.place?.description, accounts === address ? 'May be charged per use' : 'Charged per use')
  }
})

test('a sign-in through a custom address shows the address before the press', () => {
  const action = outsideWork('not_held', listed([{ ...account, address: { custom: true, host: 'workspace.example' } }]))!
  assert.equal(action.place?.label, 'Custom address workspace.example')
})

test('a person’s own key takes the button before a shared hub', () => {
  const action = outsideWork('not_held', [...shared, ...listed([key])], 'chat', key.source)!
  assert.equal(action.account?.source, key.source)
  assert.equal(action.showMenu, true)
})

test('a plain sign-in takes the button beside a key and an address', () => {
  const action = outsideWork('not_held', [...address, ...listed([key, account])])!
  assert.equal(action.account?.source, account.source)
  assert.equal(action.showMenu, true)
})

test('the usual plain sign-in takes the button unless another plan can replace the last account', () => {
  const plans = listed([account, second])
  assert.equal(outsideWork('not_held', plans, 'chat', null, second.source)?.account?.source, second.source)
  assert.equal(outsideWork('not_held', plans, 'chat', account.source, account.source)?.account?.source, second.source)
  assert.equal(outsideWork('not_held', plans, 'chat', null, key.source)?.account?.source, account.source)
})

test('choosing a source keeps an explicit choice of agent', () => {
  assert.deepEqual(startPick({ agent: 'grok', source: 'grok/mark/one', model: null, chosen: true }), { source: 'grok/mark/one', pickedAccount: true, chosen: true })
})

test('another plan takes the next try before the last account, but a key stays in the menu', () => {
  const retry = (entries: AgentAccount[]) => outsideWork('not_held', listed(entries), 'chat', account.source)!
  assert.equal(retry([account, second]).account?.source, second.source)
  assert.equal(retry([account, second]).showMenu, false)
  assert.equal(retry([account, key]).account?.source, account.source)
  assert.equal(retry([account, key]).showMenu, true)
  assert.equal(retry([account, second, key]).showMenu, true)
  assert.equal(outsideWork('not_held', listed([key, account]), 'chat', key.source)?.account?.source, account.source)
})

const token: AgentAccount = { ...account, id: 'token', source: 'claude/mark/token', method: 'oauth_token' }

test('a plan sign-in comes before a token even when the token is first and usual', () => {
  const action = outsideWork('not_held', listed([token, account]), 'chat', null, token.source)!
  assert.equal(action.account?.source, account.source)
  assert.equal(action.place, null)
})

test('a token or unread account on its own shows its menu name without adding a price', () => {
  for (const [method, name] of [['oauth_token', 'Token set on this computer'], ['unread', 'Account Legan can’t read']] as const) {
    const accounts = listed([{ ...token, method }])
    const action = outsideWork('not_held', accounts)!
    assert.equal(action.account?.source, token.source)
    assert.deepEqual(action.place, choicesFor('chat', accounts)[0])
    assert.equal(action.place?.label, `Claude Code, ${name}`)
    assert.equal(action.place?.description, undefined)
  }
})

test('a computer move keeps the chosen account for starts and follow-ups where it is ready', () => {
  const accounts = listed([account])
  const chosen = outsideWork('not_held', accounts)!.account!
  const pick = { agent: chosen.agent, source: chosen.source, model: null }
  const other = { ...account, id: 'other', machine: 'other' }
  const moved = moveAccount(pick, other.machine, ['claude', 'grok'], accounts, [account, other])
  const expected = { source: chosen.source, pickedAccount: true, machine: other.machine }
  assert.deepEqual(startPick(moved.selected), expected)
  assert.deepEqual(followUpPick({ agent: chosen.agent, asked: null, source: null }, null, moved.selected), expected)
  assert.deepEqual(moved.runWith, { agent: 'claude', model: null, machine: other.machine, pickedAgent: true })
})

test('Run with Claude Code keeps the chosen agent on a computer with a different sign-in', () => {
  const accounts = listed([account])
  const action = outsideWork('not_held', accounts)!
  assert.equal(action.label, 'Run with Claude Code')
  const chosen = action.account!
  const pick = { agent: chosen.agent, source: chosen.source, model: null }
  const agents = ['claude', 'grok'] as const
  const moved = moveAccount(pick, 'other', agents, accounts, [account, { ...second, machine: 'other' }])
  assert.equal(moved.selected, null)
  assert.deepEqual(pickFor({ pick: workPick(moved.runWith, 'grok', agents) }), { agent: 'claude', machine: 'other', model: null })
})

test('another computer without the chosen agent keeps the choice, there and on the return trip', () => {
  const accounts = listed([account])
  const chosen = outsideWork('not_held', accounts)!.account!
  const pick = { agent: chosen.agent, source: chosen.source, model: null }
  const agents = ['codex', 'grok'] as const
  const moved = moveAccount(pick, 'other', agents, accounts, [account])
  assert.equal(moved.selected, null)
  assert.equal(workPick(moved.runWith, 'grok', agents)?.agent, 'claude')
  assert.equal(workPick(moveWork(moved.runWith, desk.id), 'grok', ['claude', 'grok'])?.agent, 'claude')
})
