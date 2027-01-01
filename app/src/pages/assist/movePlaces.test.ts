import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentRun, Computer, SessionActivity } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { atComputer, destinationOf, firstDestination, mayHaveActed, movePlaces, suggestedName, subagentsLine, whyNoPlace } from './movePlaces.ts'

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
