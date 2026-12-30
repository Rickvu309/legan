import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubAccount, HubReport, SourcePlace } from '../../../../shared/index.ts'
import { newId } from '../../platform/index.ts'
import { hubTargetFor, workTargets } from './availability.ts'
import { accountPlaces, isHubKey, placesOf, type JoinedHub } from './hubPlaces.ts'
import { HUB_CODEX_FROM, HUB_GUESTS_FROM, HUB_JOBS_FROM, isBehind, LATEST_RUNNER_VERSION } from './install.ts'
import { HUB_ACCOUNT_FROM, oneBefore } from './testing/install.ts'
import type { Computer } from './store.ts'

const REPO = 'github.com/example/shop'
const KEY = 'claude/hub/desktop'
const held = (over: Partial<HubAccount> = {}): HubAccount => ({ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true, ...over })
const report = (over: Partial<HubReport> = {}): HubReport => ({ address: '100.64.0.9:47820', version: null, accounts: [held()], callers: [], ...over })
const join = (over: Partial<JoinedHub> = {}): JoinedHub => ({ id: 'join_1', caller: 'laptop', hub: 'desktop', name: 'Desktop', answering: true, report: report(), ...over })
const agent = (problem?: string, id = 'claude') => ({ id, name: id, version: '2.1.347', model: null, ...(problem && { problem }) })
const computer = (over: Partial<Computer> = {}): Computer => ({
  id: 'laptop', name: 'Laptop', owner: 'acct_1', os: 'macOS 26.1', status: 'online', pausedAt: null, agents: [agent('signed_out'), agent('signed_out', 'codex')], repos: [{ key: REPO, name: 'shop', defaultBranch: 'main', host: 'github', checks: [] }],
  commands: true, proxy: null, runnerVersion: HUB_CODEX_FROM, ...over,
}) as Computer
const desktop = (over: Partial<Computer> = {}) => computer({ id: 'desktop', name: 'Desktop', ...over } as Partial<Computer>)
const places = (over: Partial<Computer> = {}, joined: Partial<JoinedHub> = {}, hub = desktop()): SourcePlace[] => placesOf([join(joined)], [computer(over), hub])

test('a computer that joined has a place for each agent that the hub has an account for that is on', () => {
  assert.deepEqual(places(), [{ source: KEY, own: KEY, agent: 'claude', label: 'the hub on Desktop', machine: 'laptop', machineName: 'Laptop', owner: 'acct_1', state: 'ready', on: true, shares: false, hub: 'Desktop', hubRuns: 'key' }])
  const agents = (...accounts: HubAccount[]) => places({}, { report: report({ accounts }) }).map(place => place.agent)
  assert.deepEqual(agents(held({ form: 'responses' })), ['codex'])
  assert.deepEqual(agents(held(), held({ id: 'acc-2', form: 'responses' })), ['claude', 'codex'])
  assert.deepEqual(agents(held({ form: 'chat' })), [])
  assert.deepEqual(agents(held({ on: false })), [])
  assert.deepEqual(agents(), [])
})

test('a place on a hub belongs to the owner of the computer that joined, not of the hub’s computer', () => {
  const [caller, hub] = [newId('acct', 1), newId('acct', 2)]
  assert.deepEqual(places({ owner: caller }, {}, desktop({ owner: hub })).map(place => place.owner), [caller])
})

test('a computer with Windows that joined has no place on the hub, and a build there says that it is Windows', () => {
  for (const os of ['Windows 11 Pro', 'windows', 'Microsoft Windows Server 2022']) assert.deepEqual(places({ os }), [])
  const { target, ...rest } = hubTargetFor(ask, [computer({ os: 'Windows 11 Pro' }), desktop()], places({ os: 'Windows 11 Pro' }), { name: 'Desktop' })
  assert.deepEqual([target, 'block' in rest && rest.block.reason], [null, 'machine_unsupported'])
})

const state = (...given: Parameters<typeof places>) => places(...given)[0]?.state

test('a place on a hub says the first thing that stops work there, and being signed out is not one of them', () => {
  const old = { runnerVersion: '0.2.36' }
  const off = desktop({ status: 'offline' })
  assert.equal(state({}, {}, off), 'hub_off')
  assert.equal(state({}, { answering: false }), 'hub_off')
  assert.equal(state(old, {}, off), 'runner_outdated')
  assert.equal(state({ ...old, agents: [agent('outdated')] } as Partial<Computer>, {}, off), 'agent_outdated')
  assert.equal(state({ ...old, agents: [] }, {}, off), 'agent_missing')
  assert.equal(state({ agents: [agent('sandbox')] } as Partial<Computer>), 'agent_not_ready')
  assert.equal(state({ status: 'offline', agents: [] }), 'offline')
  assert.equal(state({ pausedAt: '2026-12-24T00:00:00.000Z' }, {}, off), 'paused')
  assert.equal(state({ agents: [agent()] } as Partial<Computer>), 'ready')
})

test('a runner from before hub jobs has no place on the hub until a newer one is out, and then says that it is old', () => {
  const before = '0.2.36'
  assert.equal(isBehind(LATEST_RUNNER_VERSION, HUB_JOBS_FROM), false)
  for (const runnerVersion of [before, null]) {
    assert.deepEqual(placesOf([join()], [computer({ runnerVersion }), desktop()], before), [])
    assert.equal(places({ runnerVersion })[0]?.state, 'runner_outdated')
  }
  assert.equal(places({ runnerVersion: LATEST_RUNNER_VERSION })[0]?.state, 'ready')
})

test('Codex needs a newer runner than Claude Code to go through the same hub, and says so only for Codex', () => {
  const both = { report: report({ accounts: [held(), held({ id: 'acc-2', form: 'responses' })] }) }
  const states = (runnerVersion: string) => places({ runnerVersion }, both).map(place => [place.agent, place.state])
  const older = oneBefore(HUB_CODEX_FROM)
  assert.equal(isBehind(LATEST_RUNNER_VERSION, HUB_CODEX_FROM), false)
  assert.deepEqual(states(older), [['claude', 'ready'], ['codex', 'runner_outdated']])
  assert.deepEqual(states(HUB_CODEX_FROM), [['claude', 'ready'], ['codex', 'ready']])
  assert.deepEqual(placesOf([join(both)], [computer({ runnerVersion: older }), desktop()], older).map(place => place.agent), ['claude'])
  const asked = hubTargetFor({ machine: 'laptop', account: 'codex/hub/desktop', repository: REPO, model: null }, [computer({ runnerVersion: older }), desktop()], places({ runnerVersion: older }, both), { name: 'Desktop' })
  assert.deepEqual('block' in asked && [asked.block.reason, asked.block.text], ['runner_outdated', 'Legan on Laptop is too old to use a hub with Codex. It updates itself when it is idle.'])
})

test('a hub’s key is told from the key of a sign-in', () => {
  assert.deepEqual([KEY, 'codex/hub/mach_1', `claude/mark/${'c'.repeat(64)}`, 'agac_1/2', 'claude/hub/', null].map(isHubKey), [true, true, false, false, false, false])
})

const ask = { machine: 'laptop', account: KEY, repository: REPO, model: 'opus' }

test('a build may use a hub on the computer that joined, signed out or not, and each refusal has its own reason', () => {
  const answer = (over: Partial<Computer> = {}, joined: Partial<JoinedHub> = {}, asked = ask, on: { name: string } | null = { name: 'Desktop' }) => hubTargetFor(asked, [computer(over), desktop()], places(over, joined), on)
  assert.deepEqual(answer(), { target: { machine: 'laptop', machineName: 'Laptop', account: KEY, accountLabel: 'the hub on Desktop', accountMachine: 'laptop', accountMachineName: 'Laptop', agent: 'claude', model: 'opus' }, warning: null })
  const reason = (given: ReturnType<typeof answer>) => (given.target ? null : given.block.reason)
  assert.equal(reason(answer({}, {}, { ...ask, machine: 'desktop' }, null)), 'hub_left')
  const none = answer({}, { report: report({ accounts: [held({ on: false })] }) })
  assert.deepEqual('block' in none && none.block, { reason: 'hub_no_account', about: 'account', text: 'The hub on Desktop has no account that this program can use. Add one there, or turn one on, then try again.' })
  assert.equal(reason(answer({}, {}, { ...ask, machine: 'gone' })), 'machine_revoked')
  assert.equal(reason(answer({}, { answering: false })), 'hub_off')
  assert.equal(reason(answer({ repos: [] })), 'repo_missing')
  assert.equal(reason(answer({ os: 'Windows 11' })), 'machine_unsupported')
  assert.equal(reason(answer({ agents: [agent('outdated')] } as Partial<Computer>)), 'agent_outdated')
  assert.equal(reason(hubTargetFor(ask, [computer({ runnerVersion: '0.2.36' }), desktop()], places({ runnerVersion: '0.2.36' }), null)), 'runner_outdated')
  const asleep = answer({}, { answering: false })
  assert.equal('block' in asleep && asleep.block.text, 'The hub on Desktop doesn’t answer. Check that its computer is awake and the hub is on, then try again.')
})

test('a hub makes up for a missing sign-in only: a signed-out computer whose program can’t build there gets no build through it', () => {
  const forCodex = places().map((place): SourcePlace => ({ ...place, agent: 'codex' }))
  const old = { agents: [{ ...agent('signed_out'), version: '1.0.0' }] } as Partial<Computer>
  const reason = (over: Partial<Computer>, at = places(over)) => {
    const given = hubTargetFor(ask, [computer(over), desktop()], at, { name: 'Desktop' })
    return given.target ? null : given.block.reason
  }
  assert.deepEqual([reason({ commands: false }, forCodex), reason(old)], ['sandbox_unavailable', 'agent_outdated'])
  assert.deepEqual([reason({}), reason({}, forCodex), reason({ commands: false })], [null, null, null])
  assert.equal(workTargets([computer(old), desktop()], [], REPO, places(old)).computers[0]?.accounts[KEY]?.block?.reason, 'agent_outdated')
  assert.equal(places(old)[0]?.state, 'ready')
})

test('the build targets list a hub beside the accounts', () => {
  const { computers, accounts } = workTargets([computer(), desktop()], [], REPO, places())
  assert.deepEqual(computers.map(each => each.accounts[KEY]?.block?.reason ?? null), [null, 'hub_left'])
  assert.equal(accounts[KEY]?.block, null)
  assert.deepEqual(workTargets([computer()], [], REPO).accounts, {})
})

const use = (over: object = {}) => ({ machine_id: 'laptop', mark: 'guest_1', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }], ...over }) as never
const byCode = (over: object = {}, joins: JoinedHub[] = [], runnerVersion: string | null = HUB_GUESTS_FROM, latest = HUB_GUESTS_FROM) => placesOf(joins, [computer({ runnerVersion }), desktop()], latest, [use(over)])

test('a hub used by a code is a place under the same rule, named after its person', () => {
  const place = { source: 'claude/hub/guest_1', own: 'claude/hub/guest_1', agent: 'claude', label: 'Mira’s hub', machine: 'laptop', machineName: 'Laptop', owner: 'acct_1', state: 'ready', on: true, shares: false, hub: 'Mira', hubRuns: 'key', guest: true }
  assert.deepEqual(byCode(), [place])
  assert.deepEqual(byCode({ state: 'silent' }), [{ ...place, state: 'hub_off' }])
  assert.deepEqual(byCode({ limited: { until: '2026-01-02T00:00:00.000Z' } }), [{ ...place, state: 'hub_limit' }])
  assert.deepEqual(byCode({ state: 'silent', limited: { until: '2026-01-02T00:00:00.000Z' } }), [{ ...place, state: 'hub_off' }])
  assert.deepEqual(byCode({ name: null }).map(({ label, hub }) => [label, hub]), [['another person’s hub', 'another person']])
  assert.deepEqual([byCode({ state: 'refused' }), byCode({ forms: [{ form: 'chat', kind: 'local' }] }), byCode({ forms: [] })], [[], [], []])
  assert.deepEqual(byCode({}, [join()]).map(({ source }) => source), [KEY])
})

test('a teammate’s hub needs a runner that knows teammates, whatever the hub last said, and the person’s own hub does not', () => {
  const older = oneBefore(HUB_GUESTS_FROM)
  assert.equal(isBehind(LATEST_RUNNER_VERSION, HUB_GUESTS_FROM), false)
  for (const runnerVersion of [older, HUB_JOBS_FROM, null]) {
    for (const said of ['answers', 'silent']) assert.deepEqual(byCode({ state: said }, [], runnerVersion).map(place => place.state), ['runner_outdated'])
    assert.deepEqual(byCode({}, [], runnerVersion, older), [])
  }
  assert.deepEqual(byCode({}, [], HUB_GUESTS_FROM, older).map(place => place.state), ['ready'])
  assert.deepEqual(byCode({}, [join()], older).map(place => [place.source, place.state]), [[KEY, 'ready']])
  const asked = hubTargetFor({ machine: 'laptop', account: 'claude/hub/guest_1', repository: REPO, model: null } as never, [computer({ runnerVersion: older })], byCode({}, [], older), null)
  assert.deepEqual('block' in asked && [asked.block.reason, asked.block.text], ['runner_outdated', 'Legan on Laptop is too old to use a hub with Claude Code. It updates itself when it is idle.'])
})

test('a place on a computer whose update needs a command carries that, and no other place does', () => {
  const older = { runnerVersion: '0.2.36', updateAvailable: true, updateCommand: 'curl -fsSL https://legan.app/install.sh | bash' }
  const marks = (changes: object) => places({ ...older, ...changes }).map(place => [place.state, place.needsCommand])
  assert.deepEqual(marks({ notTaken: { version: LATEST_RUNNER_VERSION, why: 'needs_command' } }), [['runner_outdated', true]])
  for (const other of [{}, { notTaken: { version: LATEST_RUNNER_VERSION, why: 'not_started' } }]) assert.deepEqual(marks(other), [['runner_outdated', undefined]])
})

const named = (caller: string, hub: string) => accountPlaces([join({ report: report({ version: hub }) })], [computer({ runnerVersion: caller }), desktop()], HUB_ACCOUNT_FROM).map(one => [one.account, one.state, one.machineName])

test('an account of the hub waits for a runner that can name it, on the computer and on the hub', () => {
  const old = oneBefore(HUB_ACCOUNT_FROM)
  assert.deepEqual(named(HUB_ACCOUNT_FROM, HUB_ACCOUNT_FROM), [['acc-1', 'ready', 'Laptop']])
  assert.deepEqual(named(old, HUB_ACCOUNT_FROM), [['acc-1', 'runner_outdated', 'Laptop']])
  assert.deepEqual(named(HUB_ACCOUNT_FROM, old), [['acc-1', 'runner_outdated', 'Desktop']])
})
