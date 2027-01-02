import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentRun, Computer, OrderAccount, SessionActivity } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { AGENT_IDS, AGENTS } from '../../lib/agent/computer.ts'
import { ACCOUNT_DEFAULT, atComputer, checkDestination, chooseAccount, destinationOf, firstDestination, mayHaveActed, moveModelLabel, movePlaces, suggestedName, subagentsLine, whyNoPlace } from './movePlaces.ts'

const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'Linux', status: 'online', lastSeenAt: null, runnerVersion: null, updateAvailable: false, agents: [{ id: 'claude', name: 'Claude Code', version: '1', model: null }], ...more,
})
const signIn = (machine: string, more: Partial<AgentAccount> = {}): AgentAccount => ({
  id: machine, machine, agent: 'claude', label: 'Plan', method: 'claude.ai', source: 'claude/mark/one', plan: null, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null, ...more,
})
const studio = computer('studio', 'Studio')
const office = computer('office', 'Office')
const works = { state: 'running', machine: 'studio', work: null } as unknown as AgentRun
const names = (computers: Computer[], agentAccounts: AgentAccount[], run = works) => movePlaces(run, accountsOf({ computers, agentAccounts }), { computers, agentAccounts }).map(({ name, accounts }) => [name, accounts.map(({ value }) => value)])
const both = [signIn('studio'), signIn('office')]

test('work that runs can move to each other computer that can take it, with the accounts that are ready there', () => {
  assert.deepEqual(names([studio, office], both), [['Office', ['claude/mark/one']]])
  assert.deepEqual(names([{ ...studio, status: 'offline' }, office], both, { ...works, state: 'lost' }), [['Office', ['claude/mark/one']]])
  assert.deepEqual(names([studio, office], [...both, signIn('office', { id: 'two', source: 'claude/mark/two' })]), [['Office', ['claude/mark/one', 'claude/mark/two']]])
})

test('nothing is offered for work that doesn’t run, for a build, or where no other computer can take it', () => {
  for (const more of [{ state: 'queued' }, { state: 'done' }, { state: 'stopping' }, { work: { action: 'build' } }, { machine: null }]) assert.deepEqual(names([studio, office], both, { ...works, ...more } as AgentRun), [])
  for (const more of [{ status: 'offline' }, { pausedAt: '2027-01-05T09:00:00.000Z' }, { os: 'Windows 11' }, { agents: [] }] as Partial<Computer>[]) assert.deepEqual(names([studio, { ...office, ...more }], both), [])
  assert.deepEqual(names([studio, office], [signIn('studio'), signIn('office', { state: 'signed_out' })]), [])
})

test('a command or a connected tool may have changed something outside, reading and writing here has not', () => {
  const used = (tool: string, detail = '') => [{ runId: 'run', action: { tool, detail, label: '', state: 'done' } }] as unknown as SessionActivity[]
  for (const [tool, detail] of [['Bash'], ['mcp__mail__send'], ['command_execution'], ['mcp_tool_call', 'mail']] as const) assert.equal(mayHaveActed(used(tool, detail), 'run'), true, tool)
  for (const [tool, detail] of [['Read'], ['Write'], ['WebSearch'], ['mcp__legan__find_records'], ['mcp_tool_call', 'legan']] as const) assert.equal(mayHaveActed(used(tool, detail), 'run'), false, tool)
  assert.equal(mayHaveActed(used('Bash'), 'another'), false)
})

test('an open dialog says why there is nothing to move, and that no computer can take it only when that is so', () => {
  const at = (state: AgentRun['state'], moving?: string) => whyNoPlace({ state, ...(moving && { moving: { state: moving, computer: 'Office', machine: 'office', agent: 'claude' } }) } as AgentRun)
  assert.deepEqual([at('done'), at('done', 'finished'), at('stopped'), at('stopped', 'canceled')], ['This is done, so there is nothing to move.', 'This is done, so there is nothing to move.', 'This was stopped, so there is nothing to move.', 'This was stopped, so there is nothing to move.'])
  assert.deepEqual([at('stopping', 'stopping'), at('stopping', 'starting'), at('stopped', 'moved')], ['This already moves to Office.', 'This already moves to Office.', 'This already moved to Office.'])
  assert.deepEqual([at('running'), at('lost'), at('running', 'canceled')], Array(3).fill('No other computer can take this now.'))
  assert.deepEqual([at('stopping'), at('failed'), at('waiting_input')], ['This is being stopped, so there is nothing to move.', 'This has ended, so there is nothing to move.', 'Legan asks you something. Answer it first.'])
})

test('one sub-agent or several: they go on where they are, and the answers come to the new place', () => {
  assert.equal(subagentsLine(1, 'Office'), '1 sub-agent of this chat still works. It goes on where it is, and this chat gets its answer at Office.')
  assert.equal(subagentsLine(2, 'Office'), '2 sub-agents of this chat still work. They go on where they are, and this chat gets their answers at Office.')
})

test('the line and the dialog distinguish computers with the same name in the same order', () => {
  const offer = { id: 'id', run: 'run', computer: 'Desk 1', machine: 'office', agent: 'claude', source: 'claude/mark/one' } as const
  const twins = [studio, computer('other', 'Desk'), computer('office', 'Desk')]
  assert.equal(suggestedName(offer, twins), 'Desk (2)')
  assert.equal(suggestedName(offer, twins), names(twins, both)[0]![0])
  assert.equal(suggestedName(offer, [studio]), offer.computer)
})

const plan = { agent: 'codex', value: 'codex/mark/two', label: 'Plan' } as const
const other = { agent: 'claude', value: 'claude/mark/one', label: 'Other' } as const
const places = ['office', 'laptop'].map(id => ({ id, name: id, accounts: [other, plan] }))
const offer = { id: 'offer', run: 'run', machine: 'office', computer: 'Office', source: plan.value, agent: plan.agent, model: 'luna' }
const inventory = (models: string[]) => ({ computers: places.map(({ id }) => computer(id, id, { agents: [{ id: plan.agent, name: 'Codex', version: '1', model: null, models }] })) })

for (const suggested of [false, true]) {
  const dialog = suggested ? 'a suggested' : 'an ordinary'
  for (const field of ['computer', 'account', 'model']) {
    test(`${dialog} move after changing the ${field} cannot replace a missing computer, account or model`, () => {
      const start = field === 'account' ? other : plan
      const initial = firstDestination(places, start.value, suggested ? { ...offer, source: start.value, agent: start.agent, model: '' } : undefined)!
      const changed = field === 'computer' ? atComputer(places[1], initial.preferred)!
        : field === 'account' ? atComputer(places[0], plan.value)! : { ...initial, model: 'sol', suggested: false }
      const ready = inventory(['luna', 'sol'])
      const remaining = places.filter(one => one.id !== changed.machine)
      const withoutAccount = places.map(one => one.id === changed.machine ? { ...one, accounts: one.accounts.filter(a => a.value !== changed.source) } : one)
      assert.ok(destinationOf(places, changed, ready))
      assert.equal(destinationOf(remaining, changed, ready), null)
      assert.equal(destinationOf(withoutAccount, changed, ready), null)
      const withModel = { ...changed, model: 'sol' }
      assert.deepEqual(destinationOf(places, withModel, ready)?.pick, { machine: changed.machine, source: plan.value, model: 'sol' })
      assert.equal(destinationOf(places, withModel, inventory(['luna'])), null)
      assert.equal(destinationOf(places, withModel, inventory([])), null)
    })
  }

  test(`${dialog} move uses only the address’s own model before and after choosing it`, () => {
    const address = { ...other, value: 'asrc_local/1' }
    const local = [{ id: 'office', name: 'Office', accounts: [other, address] }]
    const source = { id: 'local', machine: 'office', source: address.value, name: 'Local', agent: address.agent, model: 'local-only', state: 'ready', kind: 'local', host: 'localhost' } as const
    const choice = firstDestination(local, address.value, suggested ? { ...offer, source: address.value, agent: address.agent, model: '' } : undefined)!
    for (const model of ['', 'local-only']) {
      const chosen = destinationOf(local, { ...choice, model }, { aiSources: [{ ...source, machine: 'elsewhere', model: 'wrong' }, source] })
      assert.deepEqual(chosen?.models, [{ value: source.model, label: source.model }])
      assert.deepEqual(chosen?.pick, { machine: 'office', source: address.value, ...(model && { model }) })
    }
    assert.equal(destinationOf(local, { ...choice, model: 'opus' }, { aiSources: [source] }), null)
  })
}

test('the first move option describes the model the destination can use', () => {
  const account = { agent: 'codex', value: 'codex/mark/two' } as const
  const offered = [{ value: 'gpt-6-luna', label: 'Luna' }]
  const run = { agent: 'codex', requestedModel: 'gpt-6-luna', model: 'gpt-6-luna' } as const
  assert.equal(moveModelLabel(run, account, offered, 'other'), 'Keep the current model')
  assert.equal(moveModelLabel({ ...run, agent: 'claude' }, account, offered, 'gpt-6-luna'), 'Your usual model, Luna')
  assert.equal(moveModelLabel(run, account, [{ value: 'other', label: 'Other' }], 'other'), 'Use the account’s default model')
  assert.equal(moveModelLabel({ ...run, requestedModel: null }, account, offered, 'gpt-6-luna'), 'Use the account’s default model')
  assert.equal(moveModelLabel({ ...run, model: 'default' }, account, offered, 'other'), 'Use Luna')
  assert.equal(moveModelLabel(run, { ...account, value: 'asrc_local/1' }, offered, 'other'), 'Use the model set for this address')
})

test('a sign-in or address charged per use needs a choice when the current account is on a plan', () => {
  const facts = {
    computers: [studio, office],
    agentAccounts: [signIn('studio'), signIn('office', { source: 'claude/mark/key', method: 'api_key' })],
    aiSources: [{ id: 'gateway', source: 'asrc_gateway/1', agent: 'claude', machine: 'office', name: 'Gateway', host: 'gateway.example', kind: 'key', model: 'local', state: 'ready' } as const],
  }
  const accounts = accountsOf(facts)
  const options = movePlaces(works, accounts, facts)
  const here = options[0]!
  assert.equal(here.accounts.length, 2)
  assert.equal(firstDestination(options, other.value)?.source, null)
  for (const { value, label } of here.accounts) {
    assert.ok(label.endsWith(value === facts.aiSources[0]!.source ? '(may be charged per use)' : '(charged per use)'))
    assert.equal(atComputer(here, value)?.source, null)
    assert.equal(firstDestination(options, other.value, { ...offer, agent: 'claude', source: value })?.source, null)
    const selected = atComputer(here, value, true)
    assert.equal(destinationOf(options, selected, facts)?.pick.source, value)
  }
  const gateway = facts.aiSources[0]!
  const at = new Date(2027, 0, 1, 6)
  const restsUntil = new Date(2027, 0, 1, 6, 39).toISOString()
  const limited = movePlaces(works, accounts, facts, { at, accounts: [{ ...billing(gateway.source, true), restsUntil }] })
  assert.equal(limited[0]!.accounts.find(one => one.value === gateway.source)?.label, 'Claude Code, Gateway (may be charged per use, limit until 6:39 AM)')
  const paid = { source: 'claude/mark/key', agent: 'claude', costs: true, restsUntil: null, label: 'Key', computers: ['Studio'], state: 'ready' } as const
  const run = { ...works, choice: { source: paid.source, kind: 'chat', label: 'Key', reason: 'picked', computer: 'your_default' } } as const
  const alreadyPaid = movePlaces(run, accounts, facts, { accounts: [{ ...paid, computers: ['Studio'] }], at: new Date() })
  assert.equal(firstDestination(movePlaces(run, accounts, facts), paid.source)?.source, null)
  assert.equal(firstDestination(alreadyPaid, 'claude/mark/key')?.source, 'claude/mark/key')
})

test('the dialog prefers a free plan across computers and on the computer the person chooses', () => {
  const at = new Date(2026, 11, 18, 14)
  const reset = new Date(2026, 11, 18, 14, 10)
  const limits: { at: Date; accounts: OrderAccount[] } = { at, accounts: [{ source: other.value, agent: 'claude', label: 'Plan', state: 'ready', computers: ['Office'], costs: false, restsUntil: reset.toISOString() }] }
  const facts = { computers: [studio, office], agentAccounts: both }
  const options = movePlaces(works, accountsOf(facts), facts, limits)
  const full = options[0]!
  assert.match(full.accounts[0]!.label, /\(limit until 2:10 PM\)$/)
  assert.equal(firstDestination(options, other.value)?.source, other.value)
  const free = { id: 'laptop', name: 'Laptop', accounts: [plan] }
  const mixed = { ...full, accounts: [...full.accounts, plan] }
  assert.equal(firstDestination([full, free], other.value)?.machine, free.id)
  assert.equal(firstDestination([full, free], other.value, { ...offer, agent: other.agent, source: other.value })?.source, null)
  assert.equal(atComputer(mixed, other.value)?.source, plan.value)
  assert.equal(atComputer(mixed, other.value, true)?.source, other.value)
  const after = movePlaces(works, accountsOf(facts), facts, { ...limits, at: reset })
  assert.doesNotMatch(after[0]!.accounts[0]!.label, /limit/)
  assert.equal(firstDestination(after, other.value)?.machine, office.id)
})

test('changing computers does not repeat a paid choice or hide the preferred account', () => {
  const charged = { ...plan, needsChoice: true }
  const onlyPaid = { id: 'key', name: 'Key', accounts: [charged] }
  const mixed = { id: 'office', name: 'Office', accounts: [charged, other] }
  assert.equal(firstDestination([onlyPaid, mixed], plan.value)?.machine, mixed.id)
  const manual = atComputer(mixed, plan.value, true)!
  assert.equal(manual.source, plan.value)
  assert.equal(atComputer(onlyPaid, manual.preferred)?.source, null)
  assert.equal(atComputer(mixed, manual.preferred)?.source, other.value)
  assert.equal(destinationOf([mixed], atComputer(places[0], plan.value), {}), null)
})

const billing = (source: string, costs: boolean): OrderAccount => ({ source, costs, agent: 'claude', label: 'Account', state: 'ready', computers: ['Office'], restsUntil: null })

test('only a confirmed charge to this person permits a paid destination by default', () => {
  const key = 'claude/mark/key'
  const facts = { computers: [studio, office], agentAccounts: [signIn('office', { source: key, method: 'api_key' })] }
  for (const source of ['claude/hub/A', 'claude/hub/guest_abc', 'asrc_local/1']) {
    const run = { ...works, agent: 'claude', requestedModel: 'opus', choice: { source, kind: 'chat', label: 'Here', reason: 'picked', computer: 'your_default' } } as const
    assert.equal(moveModelLabel(run, other, [], 'haiku'), 'Your usual model, Claude Haiku')
    const limits = { at: new Date(), accounts: [billing(source, true), billing(key, true)] }
    const options = movePlaces(run, accountsOf(facts), facts, limits)
    assert.equal(firstDestination(options, source)?.source, source.startsWith('asrc_') ? key : null)
    assert.equal(firstDestination(movePlaces(run, accountsOf(facts), facts, { ...limits, stale: true }), source)?.source, null)
  }
})

test('unknown provider charges require a choice unless the server confirms there is no charge', () => {
  for (const details of [{ method: 'own_provider' }, { method: 'api_key', address: { host: 'ai.example', custom: true } }, { method: 'oauth_token', address: { host: 'ai.example', custom: true } }]) {
    const facts = { computers: [studio, office], agentAccounts: [signIn('office', details)] }
    for (const costs of [true, false, undefined]) {
      const limits = { at: new Date(), accounts: costs === undefined ? [] : [billing(other.value, costs)] }
      const options = movePlaces(works, accountsOf(facts), facts, limits)
      assert.equal(firstDestination(options, other.value)?.source, costs === false ? other.value : null)
      if (costs !== false) assert.match(options[0]!.accounts[0]!.label, /can’t see whether it costs money per use/)
    }
  }
})

test('a limit after midnight uses the day and local time', () => {
  const facts = { computers: [studio, office], agentAccounts: both }
  const limits = { at: new Date(2027, 0, 1, 14), accounts: [{ ...billing(other.value, false), restsUntil: new Date(2027, 0, 2, 13, 5).toISOString() }] }
  assert.match(movePlaces(works, accountsOf(facts), facts, limits)[0]!.accounts[0]!.label, /limit until tomorrow at 1:05 PM/)
})

for (const news of [{ limited: true }, { needsChoice: true }]) {
  test(`a new ${news.limited ? 'limit' : 'charge'} clears only automatic choices and preserves the suggested model`, () => {
    const changed = [{ ...places[0]!, accounts: [other, { ...plan, ...news }] }]
    const initial = firstDestination(places, plan.value, offer)!
    const held = checkDestination(changed, initial)!
    assert.equal(held.source, null)
    assert.equal(checkDestination(places, held)?.source, null)
    assert.equal(destinationOf(changed, initial, inventory(['luna'])), null)
    assert.equal(firstDestination(changed, other.value, offer)?.held, plan.value)
    const picked = chooseAccount(changed[0]!, plan.value, inventory(['luna']), held, offer)
    assert.deepEqual(destinationOf(changed, checkDestination(changed, picked), inventory(['luna']))?.pick, { machine: 'office', source: plan.value, model: 'luna' })
    assert.equal(destinationOf(changed, picked, inventory([])), null)
  })
}

test('a suggested account can be chosen after its model disappears, even at the plan limit', () => {
  for (const limited of [false, true]) {
    const office = { ...places[0]!, accounts: [other, { ...plan, limited }] }
    const before = limited ? firstDestination([office], other.value, offer)! : atComputer(office, other.value, true)!
    const known = inventory(['sol'])
    const chosen = chooseAccount(office, plan.value, known, before, offer)
    assert.match(chosen!.missingModel!, /suggested model/)
    assert.equal(chosen?.model, '')
    assert.deepEqual(destinationOf([office], chosen, known)?.pick, { machine: office.id, source: plan.value })
  }
})

test('a person can keep their own model when they choose the same account after a new limit', () => {
  const office = { ...places[0]!, accounts: [other, { ...plan, limited: true }] }
  const initial = firstDestination(places, plan.value, offer)!
  for (const model of ['sol', '']) {
    const held = checkDestination([office], { ...initial, model, suggested: false })!
    assert.equal(held.source, null)
    const picked = chooseAccount(office, plan.value, inventory(['luna', 'sol']), held, offer)
    assert.equal(picked?.model, model)
  }
})

test('after a person chooses a computer only its own accounts count as alternatives', () => {
  const office = { ...places[0]!, accounts: [{ ...plan, limited: true }] }
  const options = [office, places[1]!]
  const initial = atComputer(office, plan.value)!
  assert.equal(checkDestination(options, initial)?.source, null)
  const chosen = { ...initial, computerChosen: true }
  assert.equal(checkDestination(options, chosen)?.source, plan.value)
  assert.equal(destinationOf(options, chosen, inventory([]))?.pick.machine, office.id)
})

for (const agent of AGENT_IDS) test(`${agent}: an account without the chosen model asks for another one before the move, and comes after one that has it`, () => {
  const source = (name: string) => `${agent}/mark/${name}`
  const at = (id: string, models?: string[]) => computer(id, id, { agents: [{ id: agent, name: agent, version: '1', model: null, ...(models && { models }) }] })
  const [without, unknown, has] = [at('without', ['other']), at('unknown'), at('has', ['asked'])]
  const agentAccounts = [without, unknown, has].map(({ id }) => signIn(id, { id, agent, source: source(id), label: id }))
  const move = (computers: Computer[], choice: object = { modelChosen: true }) => movePlaces({ ...works, agent, requestedModel: 'asked', choice } as unknown as AgentRun, accountsOf({ computers, agentAccounts }), { computers, agentAccounts })
  const places = move([without, unknown, has])
  const reports = AGENTS[agent].reports
  assert.deepEqual(places.map(({ accounts }) => !!accounts[0]!.needsModel), [reports, false, false])
  assert.equal(firstDestination(places, null)?.machine, reports ? 'unknown' : 'without')
  assert.deepEqual(move([without], {}).map(({ accounts }) => !!accounts[0]!.needsModel), [false])
  if (!reports) return
  assert.match(places[0]!.accounts[0]!.notice ?? '', /^This account doesn’t have asked\.$/)
  const known = { computers: [without] }
  const choice = atComputer(places[0], null)!
  assert.equal(destinationOf(places, choice, known)?.waits, true)
  assert.deepEqual([destinationOf(places, { ...choice, model: 'other' }, known)?.waits, destinationOf(places, { ...choice, model: 'other' }, known)?.pick.model, destinationOf(places, { ...choice, model: ACCOUNT_DEFAULT }, known)?.pick.model], [undefined, 'other', null])
})
