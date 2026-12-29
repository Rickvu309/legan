import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentAccount, AgentId, ListedAgent, WorkSpec } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { newId, type MachineId } from '../../platform/index.ts'
import { agentBlock, tooOldFor, tooOldToLend, workAvailability, workTargets } from './availability.ts'
import { LATEST_RUNNER_VERSION } from './install.ts'
import { ownPlaces, withAddresses, type OwnSource } from './own-sources.ts'
import type { Computer } from './store.ts'
import { oneBefore } from './testing/install.ts'

const ASKED = ['claude', 'codex', undefined, 'third'] as unknown as readonly AgentId[]
const answers = <T>(place: (agent: AgentId) => T): T[] => ASKED.map(place)

const NEW = '99.0.0'
const program = (id: string, version = NEW, problem?: string) => ({ id, name: id, version, model: null, ...(problem && { problem }) })
const computer = (over: Partial<Computer> = {}): Computer => ({
  id: newId('mach'), owner: newId('acct'), name: 'Studio', os: 'macOS 26.1', status: 'online', detailsOld: false, lastSeenAt: null, lookedAt: null, pausedAt: null,
  agents: ['claude', 'codex', 'third'].map(id => program(id)), repos: [], commands: true, proxy: null, github: null, runnerVersion: LATEST_RUNNER_VERSION, updateAvailable: false, atOnce: 2, ...over,
})

test('a Legan that is too old lends no account of Codex, and none lends one of an agent that is not listed', () => {
  assert.deepEqual(answers(agent => tooOldToLend(agent, '0.2.1')), [false, true, true, true])
  assert.deepEqual(answers(agent => tooOldToLend(agent, null)), [false, true, true, true])
  assert.deepEqual(answers(agent => tooOldToLend(agent, LATEST_RUNNER_VERSION)), [false, false, true, true])
})

test('a build starts with a listed agent only, and each one has its own needs', () => {
  const refused = (over: Partial<Computer> = {}) => answers(agent => agentBlock(agent, computer(over))?.reason ?? null)
  assert.deepEqual(refused(), [null, null, 'agent_not_for_builds', 'agent_not_for_builds'])
  assert.deepEqual(refused({ agents: ['claude', 'codex', 'third'].map(id => program(id, '2.1.340')) }), ['agent_outdated', null, 'agent_not_for_builds', 'agent_not_for_builds'])
  assert.deepEqual(refused({ commands: false }), [null, 'sandbox_unavailable', 'agent_not_for_builds', 'agent_not_for_builds'])
  assert.equal(agentBlock('third' as AgentId, computer())?.text, 'Legan can’t build with third yet. Choose an account of another agent.')
})

test('an agent that is still being checked is not ready yet, and nobody reads that the sandbox can’t start', () => {
  const checking = computer({ agents: [{ id: 'codex', name: 'Codex', version: null, model: null, problem: 'unchecked' }] })
  assert.deepEqual(agentBlock('codex', checking), { reason: 'account_unasked', about: 'account', text: 'Codex on Studio isn’t ready yet. Legan is still checking it there, so try again in a moment.' })
})

function changesCodex(t: TestContext, can: Partial<ListedAgent['can']>, more: Partial<ListedAgent> = {}) {
  const { can: listed, ...before } = AGENTS.codex
  const abilities = { ...listed }
  t.after(() => Object.assign(AGENTS.codex, before, { can: Object.assign(listed, abilities) }))
  Object.assign(AGENTS.codex, more)
  Object.assign(listed, can)
}

const REPOSITORY = 'github.com/acme/app'
const REPOS = [{ key: REPOSITORY, name: 'app', defaultBranch: 'main', host: 'github' as const, checks: [] }]
const accountOn = (machine: string, more: Partial<AgentAccount> = {}): AgentAccount => ({ id: 'account-1', machine, agent: 'codex', method: 'chatgpt', plan: null, label: 'a…n@example.com', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null, ...more })

test('an agent that can’t build is refused with its own reason, before anybody is told to install it or to sign in', t => {
  changesCodex(t, { builds: false })
  const expected = { reason: 'agent_not_for_builds', about: 'account', text: 'Legan can’t build with Codex yet. Choose an account of another agent.' }
  for (const over of [{}, { agents: [] }, { agents: [program('codex', NEW, 'signed_out')] }]) for (const state of ['ready', 'signed_out', 'expired'] as const) {
    const one = computer({ repos: REPOS, ...over })
    const account = accountOn(one.id, { state })
    assert.deepEqual(workAvailability({ computer: one, repository: REPOSITORY, account, accountComputer: one }), { block: expected, warning: null })
    const answer = workTargets([one], [account], REPOSITORY)
    assert.deepEqual([answer.accounts['account-1']?.block, answer.computers[0]?.accounts['account-1']?.block, answer.computers[0]?.block], [expected, expected, null])
  }
})

const blockOn = (agent: AgentId, over: Partial<Computer>) => agentBlock(agent, computer(over))

test('Grok Build doesn’t build yet, and once it can, it needs a working sandbox and a Legan that knows how', t => {
  const { grok } = AGENTS
  const { buildsFrom } = grok
  assert.ok(buildsFrom)
  const asked = (over: Partial<Computer> = {}) => agentBlock('grok', computer({ agents: [program('grok')], runnerVersion: buildsFrom, ...over }))
  assert.deepEqual(asked(), { reason: 'agent_not_for_builds', about: 'account', text: 'Legan can’t build with Grok Build yet. Choose an account of another agent.' })
  t.mock.property(grok.can, 'builds', true)
  assert.equal(asked(), null)
  assert.deepEqual(asked({ commands: false }), { reason: 'sandbox_unavailable', about: 'account', text: 'Studio can’t start its sandbox, so builds can’t use its Grok Build account.' })
  assert.deepEqual(asked({ runnerVersion: oneBefore(buildsFrom) }), { reason: 'runner_outdated_for_agent', about: 'account', text: 'Legan on Studio is too old to build with Grok Build. It updates itself when it is idle, or you can update it there.' })
})

test('without a working sandbox no agent builds that needs one, and the refusal has its name', () => {
  const expected = { reason: 'sandbox_unavailable', about: 'account', text: 'Studio can’t start its sandbox, so builds can’t use its Codex account.' }
  assert.deepEqual([blockOn('codex', { commands: false }), blockOn('codex', { agents: [program('codex', NEW, 'no_sandbox')] })], [expected, expected])
  assert.equal(blockOn('claude', { commands: false }), null)
})

test('a Legan that knows an agent but can’t build with it yet gets no build with it', t => {
  const before = oneBefore(LATEST_RUNNER_VERSION)
  const desk = computer({ name: 'Desk', runnerVersion: before, repos: REPOS })
  const block = () => agentBlock('codex', desk)
  const signIns = (['claude', 'codex'] as const).map(agent => ({ id: agent, agent, machine: desk.id as MachineId }))
  const held = (account: string, runnerVersion: string | null = before) => tooOldFor({ ...desk, runnerVersion }, { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'x', repository: REPOSITORY, from: null, account, proxy: null } satisfies WorkSpec, [desk], signIns)
  assert.deepEqual([block(), held('codex')], [null, null])
  changesCodex(t, {}, { buildsFrom: LATEST_RUNNER_VERSION })
  assert.deepEqual(block(), { reason: 'runner_outdated_for_agent', about: 'account', text: 'Legan on Desk is too old to build with Codex. It updates itself when it is idle, or you can update it there.' })
  assert.deepEqual([held('codex'), held('codex', null)], [{ name: 'Desk', lends: null, command: false }, { name: 'Desk', lends: null, command: false }])
  assert.deepEqual([held('codex', LATEST_RUNNER_VERSION), held('claude'), agentBlock('claude', desk)], [null, null, null])
})

test('an own AI address builds with the same agents, and says the same when its agent or its Legan can’t', t => {
  const one = computer({ name: 'Desk', runnerVersion: oneBefore(LATEST_RUNNER_VERSION), repos: REPOS })
  const row: OwnSource = { id: newId('asrc'), account_id: newId('acct'), machine_id: one.id as MachineId, local_id: 'local', agent: 'codex', name: 'Work key', kind: 'key', host: 'ai.example', model: 'one', rev: 1, refused_rev: null, problem: null, is_on: true, held: false, version: 1, gone_at: null, shown: null }
  const answer = () => withAddresses(workTargets([one], [], REPOSITORY), [one], [row]).accounts[row.id]?.block ?? null
  const place = () => ownPlaces([one], [row], true)[0]?.buildState
  assert.deepEqual([answer(), place()], [null, 'ready'])
  changesCodex(t, {}, { buildsFrom: LATEST_RUNNER_VERSION })
  assert.deepEqual([answer()?.reason, place()], ['runner_outdated_for_agent', 'runner_outdated'])
  changesCodex(t, { builds: false })
  assert.deepEqual([answer(), place()], [{ reason: 'agent_not_for_builds', about: 'account', text: 'Legan can’t build with Codex yet. Choose an account of another agent.' }, 'agent_not_ready'])
})

const addressOnOlder = (changes: Partial<Computer>) => {
  const one = computer({ name: 'Desk', repos: REPOS, runnerVersion: '0.2.16', updateAvailable: true, ...changes })
  const row: OwnSource = { id: newId('asrc'), account_id: newId('acct'), machine_id: one.id as MachineId, local_id: 'local', agent: 'codex', name: 'Work key', kind: 'key', host: 'ai.example', model: 'one', rev: 1, refused_rev: null, problem: null, is_on: true, held: false, version: 1, gone_at: null, shown: null }
  return withAddresses(workTargets([one], [], REPOSITORY), [one], [row]).accounts[row.id]?.block?.text
}

test('an own AI address on a computer whose Legan is too old says how that computer gets its update', () => {
  assert.equal(addressOnOlder({}), 'Legan on Desk is too old for “Work key”. It updates itself when it isn’t working.')
  assert.equal(addressOnOlder({ notTaken: { version: LATEST_RUNNER_VERSION, why: 'needs_command' }, updateCommand: 'curl -fsSL https://legan.app/install.sh | bash' }), 'Legan on Desk is too old for “Work key”. The computer’s page in Legan shows the command for the update.')
})
