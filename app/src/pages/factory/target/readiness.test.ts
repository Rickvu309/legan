import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, Computer, Hub, MachineRepository, WorkBlock, WorkTargets } from '../../../../../shared/index.ts'
import { hubPlaces } from '../../../lib/hubs/hubs.ts'
import { createAsks } from './asks.ts'
import { waitForLook, type LookFailure } from './look.ts'
import { readinessOf } from './readiness.ts'
import { readTarget, type Choice, type Facts } from './target.ts'

const REPO = 'github.com/kestrel/client-portal'
const held = (more: Partial<MachineRepository> = {}): MachineRepository => ({ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [{ name: 'Types', command: 'npm run types' }, { name: 'Tests', command: 'npm test' }], ...more })
const studio = (more: Partial<Computer> = {}): Computer => ({ id: 'm1', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: null, runnerVersion: '0.3.0', updateAvailable: false, agents: [], commands: true, proxy: null, repos: [held()], ...more })
const account = (more: Partial<AgentAccount> = {}): AgentAccount => ({ id: 'a1', machine: 'm1', agent: 'claude', method: 'claude.ai', plan: null, label: 'l…h', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null, ...more })
const CHOSEN: Choice = { machine: 'm1', account: 'a1', model: null }
const NOTHING: Choice = { machine: null, account: null, model: null }

type Case = { computer?: Partial<Computer>; block?: WorkBlock['reason'] | null; about?: WorkBlock['about']; choice?: Choice; repository?: string | null; facts?: Partial<Facts>; mayBuild?: boolean | null }

function read({ computer = {}, block = null, about = 'computer', choice = CHOSEN, repository = REPO, facts = {}, mayBuild = true }: Case) {
  const refused = (side: WorkBlock['about']) => ({ block: block && about === side ? { reason: block, about: side, text: 'No.' } : null, warning: null })
  const answer: WorkTargets = { repository, computers: [{ id: 'm1', ...refused('computer'), accounts: { a1: refused('account') } }], accounts: { a1: refused('account') } }
  const all: Facts = { computers: [studio(computer)], accounts: [account()], answer, failed: false, ...facts }
  const state = readTarget(all, repository, choice)
  const found = readinessOf({ facts: all, repository, choice, state }, mayBuild)
  return { ...found, blocked: state.blocked, fixes: found.rows.filter(one => one.state === 'fix').map(one => one.id), states: Object.fromEntries(found.rows.map(one => [one.id, one.state])), value: (id: string) => found.rows.find(one => one.id === id)?.value }
}

const COMPUTER = ['machine_unsupported', 'machine_offline', 'machine_paused', 'runner_outdated', 'repo_missing', 'computer_folder'] as const
const ACCOUNT = ['account_expired', 'account_signed_out', 'account_changed', 'account_disconnected', 'machine_offline', 'machine_paused', 'machine_unsupported', 'machine_revoked', 'agent_missing', 'agent_outdated', 'sandbox_unavailable', 'proxy_off', 'account_folder', 'computer_folder'] as const

test('the account row uses the sign-in command for the computer being checked', () => {
  const computer = { agents: [{ id: 'codex', name: 'Codex', version: '0.177.3', model: null }] }
  const found = read({ computer, facts: { accounts: [] }, choice: { ...CHOSEN, account: null } })
  const fix = found.rows.find(one => one.id === 'account')?.fix
  assert.equal(fix?.command, '~/.legan/bin/legan account login codex')
  assert.equal(fix?.machine, 'm1')
})

test('Check again distinguishes a lost connection from a computer that did not answer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const results: LookFailure[] = []
  const end = (failure: LookFailure) => results.push(failure)
  const offline = waitForLook(async () => { throw new TypeError('offline') }, end)
  await Promise.resolve()
  assert.deepEqual(results, [{ problem: 'No answer from Legan. Check your connection, then try again.' }])
  offline()
  let calls = 0
  const stop = waitForLook(async () => { calls++ }, end)
  await Promise.resolve()
  t.mock.timers.tick(5_000)
  assert.equal(calls, 2)
  assert.equal(results.length, 1)
  t.mock.timers.tick(10_000)
  assert.equal(results[1], 'silent')
  stop()
})

test('an accepted check waits for the computer even if the second request fails', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const results: LookFailure[] = []
  let calls = 0
  const stop = waitForLook(async () => {
    if (++calls === 2) throw new TypeError('offline')
  }, failure => results.push(failure))
  await Promise.resolve()
  t.mock.timers.tick(5_000)
  await Promise.resolve()
  assert.equal(calls, 2)
  assert.deepEqual(results, [])
  t.mock.timers.tick(9_999)
  assert.deepEqual(results, [])
  t.mock.timers.tick(1)
  assert.deepEqual(results, ['silent'])
  stop()
})

test('a pending request cannot blame the computer and closing stops the check', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const results: LookFailure[] = []
  const end = (failure: LookFailure) => results.push(failure)
  const pending = () => new Promise<void>(() => {})
  const stop = waitForLook(pending, end)
  stop()
  t.mock.timers.tick(15_000)
  assert.equal(results.length, 0)
  const close = waitForLook(pending, end)
  t.mock.timers.tick(15_000)
  assert.deepEqual(results, [{ problem: 'No answer from Legan. Check your connection, then try again.' }])
  close()
})

test('a row says to fix something exactly when the server refuses the build', () => {
  const cases: Case[] = [
    {}, { computer: { repos: [held({ checks: [] })] } }, { computer: { commands: false } },
    ...COMPUTER.map(block => ({ block })), ...ACCOUNT.map(block => ({ block, about: 'account' as const })),
    { choice: NOTHING }, { choice: { ...CHOSEN, account: null } }, { choice: { ...CHOSEN, machine: 'gone' } }, { choice: { ...CHOSEN, account: 'gone' } },
    { repository: null }, { facts: { accounts: [] }, choice: { ...CHOSEN, account: null } },
  ]
  for (const one of cases) {
    const { blocked, fixes } = read(one)
    assert.equal(fixes.length > 0, !!blocked, `${JSON.stringify(one)} ${blocked?.reason}: ${fixes}`)
  }
})

test('what the server refuses is on the row that names it', () => {
  assert.deepEqual(read({ block: 'machine_paused' }).fixes, ['computer'])
  assert.deepEqual(read({ block: 'repo_missing', computer: { repos: [] } }).fixes, ['repository'])
  assert.deepEqual(read({ block: 'account_signed_out', about: 'account' }).fixes, ['account'])
  assert.deepEqual(read({ block: 'sandbox_unavailable', about: 'account' }).fixes, ['sandbox'])
  assert.deepEqual(read({ block: 'computer_folder' }).fixes, ['computer'])
  assert.deepEqual([read({ block: 'account_folder', about: 'account' }).fixes, read({ block: 'account_folder', about: 'account' }).value('account')], [['account'], 'Claude Code uses a wrong folder'])
  const paused = (state: AgentAccount['state']) => {
    const both = { block: { reason: 'machine_paused' as const, text: 'No.' }, warning: null }
    const mine = { block: { ...both.block, about: 'account' as const }, warning: null }
    return read({ computer: { pausedAt: 'x' }, facts: { accounts: [account({ state })], answer: { repository: REPO, computers: [{ id: 'm1', block: { ...both.block, about: 'computer' }, warning: null, accounts: { a1: mine } }], accounts: { a1: mine } } } })
  }
  assert.deepEqual([paused('ready').fixes, paused('ready').states['account']], [['computer'], 'good'], 'one paused computer is one thing to fix')
  assert.deepEqual([paused('signed_out').fixes, paused('signed_out').value('account')], [['computer', 'account'], 'Claude Code signed out'])
  assert.equal(paused('unknown').states['account'], 'waiting')
  const two = read({ block: 'machine_paused', computer: { repos: [] } })
  assert.deepEqual([two.fixes, two.says], [['computer', 'repository'], 'Two things to fix.'])
})

test('no checks and an unknown GitHub sign-in are advice, and the person can build', () => {
  const none = read({ computer: { repos: [held({ checks: [] })] } })
  assert.deepEqual([none.states['checks'], none.says], ['advice', 'You can build. The review will show no checks.'])
  const fine = read({})
  assert.deepEqual([fine.states['github'], fine.value('github'), fine.value('checks'), fine.says], ['unknown', 'Not known', 'Types, Tests', 'You can build.'])
  assert.match(fine.note!, /doesn’t report its GitHub sign-in/)
})

test('what the computer says about GitHub never stops a build', () => {
  const told = (state: 'signed_in' | 'signed_out' | 'no_cli') => read({ computer: { github: { host: 'github.com', state } } })
  assert.equal(told('signed_in').says, 'Everything is set up.')
  for (const state of ['signed_out', 'no_cli'] as const) {
    const { states, says, blocked } = told(state)
    assert.deepEqual([states['github'], says, blocked], ['advice', 'You can build. Delivering needs the GitHub CLI, signed in.', null])
  }
  assert.equal(told('no_cli').note, 'Legan can’t find the GitHub CLI on this computer.')
})

test('a fix that is made on a computer names that computer, so it can be asked to look again', () => {
  const fixOf = (found: ReturnType<typeof read>, id: string) => found.rows.find(one => one.id === id)?.fix
  const made = [
    ...(['signed_out', 'no_cli'] as const).map(state => fixOf(read({ computer: { github: { host: 'github.com', state } } }), 'github')),
    ...(['agent_missing', 'agent_outdated', 'account_signed_out'] as const).map(block => fixOf(read({ block, about: 'account' }), 'account')),
    fixOf(read({ computer: { repos: [held({ checks: [] })] } }), 'checks'), fixOf(read({ block: 'repo_missing', computer: { repos: [] } }), 'repository'),
  ]
  for (const fix of made) {
    assert.equal(fix?.machine, 'm1', JSON.stringify(fix))
    assert.doesNotMatch(fix?.text ?? '', /minutes/)
  }
})

test('a Windows computer gets no command to run there, because Legan starts no work on it', () => {
  const { rows, says } = read({ block: 'machine_unsupported', computer: { os: 'Windows 11', repos: [], commands: false, github: { host: 'github.com', state: 'signed_out' } } })
  assert.equal(says, 'One thing to fix.')
  assert.deepEqual(rows.map(one => [one.id, one.state, one.fix?.command]), [['computer', 'fix', undefined], ['account', 'good', undefined], ['repository', 'waiting', undefined], ['checks', 'waiting', undefined], ['github', 'waiting', undefined]])
  assert.equal(rows[0]!.fix?.does, 'choose_computer')
})

test('the list never says that a check passed, because none has run', () => {
  const all = [read({ computer: { github: { host: 'github.com', state: 'signed_in' } } }), read({ computer: { repos: [held({ host: 'other' })] } })]
  for (const { says } of all) assert.equal(says, 'Everything is set up.')
})

test('a computer that hasn’t said whether it can run commands has a row that says so', () => {
  for (const commands of [null, undefined]) {
    const found = read({ computer: { commands } as Partial<Computer> })
    assert.deepEqual([found.states['sandbox'], found.value('sandbox'), found.fixes, found.says], ['unknown', 'Not known yet on Studio Mac', [], 'You can build. Legan doesn’t know yet whether your checks can run.'])
  }
})

const FINDS = '~/.legan/bin/legan repo add .'

const ADD = `${FINDS} --install "npm ci" --check "npm test"`

const OLDER = ADD.replace('--install', '--online-check')

test('with no repository on the computer, the list hands out the command that adds one', () => {
  const fix = read({ repository: null, computer: { repos: [] } }).rows.find(one => one.id === 'repository')?.fix
  assert.equal(fix?.command, FINDS)
  assert.equal(read({ repository: null, computer: { repos: [], runnerVersion: '0.2.282' } }).rows.find(one => one.id === 'repository')?.fix?.command, ADD)
  assert.equal(read({ repository: null, computer: { repos: [], runnerVersion: '0.2.32' } }).rows.find(one => one.id === 'repository')?.fix?.command, OLDER)
  assert.doesNotMatch(fix?.text ?? '', /Properties/)
  assert.match(read({ repository: null }).rows.find(one => one.id === 'repository')?.fix?.text ?? '', /under Properties/)
})

test('the command for checks installs the packages first, in the way that computer knows', () => {
  const command = (runnerVersion: string | null) => read({ computer: { repos: [held({ checks: [] })], runnerVersion } }).rows.find(one => one.id === 'checks')?.fix?.command
  assert.deepEqual(['0.2.39', '0.2.282', '0.2.283', '1.0.0', '0.2.38', null].map(command), [ADD, ADD, FINDS, FINDS, OLDER, OLDER])
})

test('a repository that isn’t on GitHub has no GitHub row', () => {
  assert.equal(read({ computer: { repos: [held({ host: 'other' })] } }).states['github'], undefined)
})

test('with no computer the other four rows wait for one', () => {
  const { rows, says } = read({ facts: { computers: [], accounts: [] }, choice: NOTHING })
  assert.equal(says, 'Connect a computer to start.')
  assert.deepEqual(rows.map(one => one.state), ['fix', 'waiting', 'waiting', 'waiting', 'waiting'])
  assert.equal(rows[0]!.fix?.does, 'add_computer')
})

test('nothing is called ready or broken before the server has answered, or when it can’t be asked', () => {
  assert.deepEqual([...new Set(read({ facts: { answer: null } }).rows.map(one => one.state))], ['waiting'])
  const failed = read({ facts: { answer: null, failed: true } })
  assert.deepEqual([[...new Set(failed.rows.map(one => one.state))], failed.says], [['unknown'], 'Legan couldn’t check your computers.'])
})

test('a person who may not build reads that first, then what is left to set up', () => {
  for (const one of [{}, { computer: { repos: [held({ checks: [] })] } }]) assert.equal(read({ ...one, mayBuild: false }).says, 'Building isn’t open for your account yet. Everything it needs is set up.')
  assert.equal(read({ block: 'machine_paused', mayBuild: false }).says, 'Building isn’t open for your account yet. One thing to fix before then.')
})

test('while nobody knows whether a person may build, the setup says so and never that they can', () => {
  const unknown = 'Legan doesn’t know yet whether building is open for your account.'
  const signedIn: Partial<Computer> = { github: { host: 'github.com', state: 'signed_in' } }
  assert.equal(read({ computer: signedIn, mayBuild: null }).says, `${unknown} Everything else is set up.`)
  assert.equal(read({ mayBuild: null }).says, unknown)
  assert.equal(read({ computer: { ...signedIn, repos: [held({ checks: [] })] }, mayBuild: null }).says, `${unknown} The review will show no checks.`)
  assert.equal(read({ block: 'machine_paused', mayBuild: null }).says, `${unknown} One thing to fix.`)
})

const hub: Hub = { id: 'm9', machine: 'm9', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'k', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'j1', machine: 'm1', name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }] }

test('the setup names a hub, and says when it doesn’t answer or can’t be used', () => {
  const HUB = 'claude/hub/m9'
  const through = account({ id: HUB, source: HUB, method: 'hub', label: 'the hub on Desktop' })
  const row = (reason: string | null) => {
    const one = { block: reason ? { reason: reason as WorkBlock['reason'], about: 'account' as const, text: 'No.' } : null, warning: null }
    const answer: WorkTargets = { repository: REPO, computers: [{ id: 'm1', block: null, warning: null, accounts: { [HUB]: one } }], accounts: { [HUB]: one } }
    return read({ choice: { ...CHOSEN, account: HUB }, facts: { accounts: [through], hubs: hubPlaces([hub], [], [studio(), studio({ id: 'm9', name: 'Desktop' })]), answer } }).rows.find(found => found.id === 'account')!
  }
  assert.deepEqual([row(null).state, row(null).value], ['good', 'Claude Code, through the hub on Desktop'])
  assert.deepEqual([row('hub_off').state, row('hub_off').value, row('hub_off').fix?.command], ['fix', 'Its hub doesn’t answer', '~/.legan/bin/legan hub on'])
  assert.match(row('hub_left').fix?.text ?? '', /^Studio Mac doesn’t use the hub on Desktop now\. Connect Studio Mac to the hub in Router/)
  assert.match(row('hub_no_account').fix?.text ?? '', /^The hub on Desktop has no account for Claude Code\. Turn on or add one/)
})

test('the setup says what a hub costs, before what Legan can’t see', () => {
  const HUB = 'claude/hub/m9'
  const through = account({ id: HUB, source: HUB, method: 'hub', label: 'the hub on Desktop' })
  const free = { block: null, warning: null }
  const answer: WorkTargets = { repository: REPO, computers: [{ id: 'm1', ...free, accounts: { [HUB]: free } }], accounts: { [HUB]: free } }
  const note = (hubBecause?: 'no_sign_in') => read({ choice: { ...CHOSEN, account: HUB, ...(hubBecause && { hubBecause }) }, facts: { computers: [studio(), studio({ id: 'm9', name: 'Desktop' })], accounts: [through], hubs: hubPlaces([hub], [], [studio(), studio({ id: 'm9', name: 'Desktop' })]), answer } }).note
  assert.match(note()!, /^The hub on Desktop uses an API key, so your provider charges per use\. /)
  assert.match(note('no_sign_in')!, /^None of your computers has a connected Claude Code account, so this runs through the hub on Desktop\. It uses an API key, so your provider charges per use\. /)
})

test('a removed computer offers Choose another in the readiness list', () => {
  const { rows } = read({ choice: { ...CHOSEN, machine: 'gone' } })
  assert.deepEqual(rows.find(one => one.id === 'computer')?.fix, { verb: 'Choose another', does: 'choose_computer' })
})

test('with no account, Open Computers never leads to the page of a computer that was removed', () => {
  const fix = (machine: string | null) => read({ facts: { accounts: [] }, choice: { machine, account: null, model: null } }).rows.find(one => one.id === 'account')?.fix
  for (const [machine, opens] of [['gone', null], [null, null], ['m1', 'm1']] as const) assert.deepEqual(fix(machine), { verb: 'Open Computers', does: 'open_computers', machine: opens, at: opens ? 'account' : undefined }, String(machine))
})

test('a Grok Build account can’t build yet, whatever its sign-in says, and the other agents’ accounts stay good', () => {
  const at = (more: Partial<AgentAccount>, block: WorkBlock['reason'] | null = null) => read({ computer: { agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }, block, about: 'account', facts: { accounts: [account({ agent: 'grok', method: 'grok.com', state: 'unknown', ...more })] } })
  for (const block of [null, 'machine_offline', 'account_unnamed'] as const) {
    for (const more of [{}, { method: 'api_key' }, { state: 'ready' }] as const) {
      const { fixes, value } = at(more, block)
      assert.deepEqual([fixes, value('account')], [['account'], 'Can’t build work orders yet'], `${String(block)} ${JSON.stringify(more)}`)
    }
  }
  for (const agent of ['claude', 'codex'] as const) assert.equal(at({ agent }).states['account'], 'good')
})

test('Ready to build requires permission and every setup row to be ready', () => {
  const computer: Partial<Computer> = { github: { host: 'github.com', state: 'signed_in' } }
  const incomplete: Case[] = [
    { facts: { computers: [], accounts: [] }, choice: NOTHING },
    { computer, facts: { answer: null } },
    { computer, facts: { failed: true } },
    { computer, mayBuild: null },
    { computer, mayBuild: false },
    { computer, block: 'machine_paused' },
    { computer: { ...computer, repos: [held({ checks: [] })] } },
    { computer: { ...computer, commands: null } },
    {},
  ]
  for (const setup of incomplete) assert.equal(read(setup).title, 'Build setup', JSON.stringify(setup))
  assert.equal(read({ computer }).title, 'Ready to build')
  assert.equal(read({ computer: { repos: [held({ host: 'other' })] } }).title, 'Ready to build')
})

test('Ready to build stays while the same setup is checked again', async () => {
  const computers = [studio({ github: { host: 'github.com', state: 'signed_in' } })]
  const answers: Array<(answer: WorkTargets) => void> = []
  const asks = createAsks(() => new Promise(resolve => answers.push(resolve)))
  const answer: WorkTargets = { repository: REPO, computers: [{ id: 'm1', block: null, warning: null, accounts: { a1: { block: null, warning: null } } }], accounts: { a1: { block: null, warning: null } } }
  const title = (checkedAt: string) => {
    const accounts = [account({ checkedAt })]
    asks.ask(REPO, JSON.stringify([computers, accounts]))
    const { answer: known, failed } = asks.read(REPO)
    const facts: Facts = { computers, accounts, answer: known, failed }
    return readinessOf({ facts, repository: REPO, choice: CHOSEN, state: readTarget(facts, REPO, CHOSEN) }, true).title
  }
  const [first, later] = ['2026-12-29T09:00:00.000Z', '2026-12-29T09:05:00.000Z'] as const
  assert.equal(title(first), 'Build setup')
  answers[0]!(answer)
  await Promise.resolve()
  assert.equal(title(first), 'Ready to build')
  assert.equal(title(later), 'Ready to build')
  assert.equal(answers.length, 2)
  answers[1]!(answer)
  await Promise.resolve()
  assert.equal(title(later), 'Ready to build')
})

test('on a computer someone else shared, the repository step says whom to ask in place of a command', () => {
  const theirs = { audience: { kind: 'team' as const, teamName: 'Design' }, connectedBy: 'ln', lastSeenAt: undefined, repos: [] }
  const fix = (computer: Partial<Computer>, repository: string | null, nameOf?: (person: string) => string) => {
    const facts: Facts = { computers: [studio(computer)], accounts: [account()], answer: { repository, computers: [], accounts: {} }, failed: false }
    return readinessOf({ facts, repository, choice: CHOSEN, state: readTarget(facts, repository, CHOSEN), ...(nameOf && { nameOf }) }, true).rows.find(one => one.id === 'repository')?.fix
  }
  for (const repository of [REPO, null]) {
    const asked = fix(theirs, repository, person => person === 'ln' ? 'Lan Nguyen' : 'Nobody')
    assert.equal(asked?.verb, 'See who can add it')
    assert.equal(asked?.command, undefined)
    assert.match(asked!.text!, /^Studio Mac is shared\. Lan Nguyen connected it, so ask them to add /)
  }
  assert.equal(fix(theirs, REPO)!.text, 'Studio Mac is shared. Ask the person who connected it to add kestrel/client-portal there.')
  assert.match(fix({ repos: [] }, REPO)!.command!, /repo add/)
})
