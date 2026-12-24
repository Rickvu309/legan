import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, Computer, WorkBlock, WorkTargets } from '../../../../../shared/index.ts'
import { accountName, accountOptions, computerOptions, explainBlock, lastTarget, readTarget, usualChoice, usualTarget, type Choice, type Facts } from './target.ts'

const REPO = 'github.com/acme/app'
const FINE = { block: null, warning: null }
const block = (reason: WorkBlock['reason'], about: WorkBlock['about'], detail?: string) => ({ block: { reason, about, text: 'The server’s words.', ...(detail && { detail }) }, warning: null })

const computer = (id: string, name: string, changes: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 26.1', status: 'online', lastSeenAt: null, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], proxy: null, runnerVersion: '0.3.0', updateAvailable: false, ...changes,
})
const account = (id: string, machine: string): AgentAccount => ({
  id, machine, agent: 'claude', method: 'subscription', plan: 'Max', label: 'a…n@example.com', state: 'ready', connectedAt: '2026-01-01T00:00:00.000Z', checkedAt: null, expiresAt: null,
})
const studio = computer('studio', 'Studio Mac')
const desk = computer('desk', 'Workstation')

const facts = (answer: Partial<WorkTargets>, changes: Partial<Facts> = {}): Facts => ({
  computers: [studio, desk], accounts: [account('a-desk', 'desk'), account('a-studio', 'studio')], failed: false,
  answer: { repository: REPO, computers: [{ id: 'studio', ...FINE, accounts: { 'a-desk': FINE, 'a-studio': FINE } }, { id: 'desk', ...block('repo_missing', 'computer'), accounts: {} }], accounts: { 'a-desk': FINE, 'a-studio': FINE }, ...answer },
  ...changes,
})
const choose = (machine: string | null, accountId: string | null): Choice => ({ machine, account: accountId, model: null })
const reason = (from: Facts, choice: Choice, repository: string | null = REPO) => readTarget(from, repository, choice).blocked?.reason ?? null

test('what the server refuses is refused here, in the person’s words, with the computer it is about', () => {
  const names = { computer: 'Studio Mac', accountComputer: 'Workstation', repository: 'acme/app' }
  const says = (found: ReturnType<typeof block>) => { const b = explainBlock(found.block, names); return [b.reason, b.says] }
  assert.deepEqual(says(block('machine_unsupported', 'computer')), ['windows', 'Studio Mac runs Windows, and builds need macOS or Linux.'])
  assert.deepEqual(says(block('machine_unsupported', 'account')), ['account_windows', 'Workstation runs Windows, so builds can’t use its Claude Code account.'])
  assert.equal(says(block('machine_offline', 'account'))[0], 'account_unknown')
  assert.equal(says(block('machine_paused', 'account'))[0], 'account_paused')
  assert.equal(says(block('sandbox_unavailable', 'account'))[0], 'account_sandbox')
  assert.deepEqual(says(block('repo_missing', 'computer', 'The folder is gone from this computer.')), ['repo_problem', 'acme/app on Studio Mac can’t be used. The folder is gone from this computer.'])
  assert.equal(says(block('timed_out', 'computer'))[1], 'The server’s words.')
})

test('every command can be pasted as it is, and a sandbox that can’t start leads to the computer’s own page', () => {
  const names = { computer: 'Studio Mac', accountComputer: 'Workstation', repository: 'acme/app' }
  const fix = (reason: WorkBlock['reason'], about: WorkBlock['about'], os?: string) => explainBlock(block(reason, about).block, { ...names, os }).fix
  assert.equal(fix('repo_missing', 'computer').command, '~/.legan/bin/legan repo add . --online-check "npm ci" --check "npm test"')
  assert.equal(fix('proxy_off', 'account').command, '~/.legan/bin/legan proxy on')
  assert.equal(fix('account_signed_out', 'account').command, '~/.legan/bin/legan account login claude')
  assert.equal(fix('account_signed_out', 'account', 'Windows 11').command, '& "$env:USERPROFILE\\.legan\\bin\\legan.cmd" account login claude')
  for (const about of ['computer', 'account'] as const) assert.deepEqual(fix('sandbox_unavailable', about, 'Ubuntu 24.04').action, { does: 'open_computers', label: 'How to fix', at: 'commands' })
})

test('nothing counts as ready before the server answered, or after it could not be asked', () => {
  const unanswered = { ...facts({}), answer: null }
  assert.equal(usualTarget(unanswered, REPO, choose('studio', 'a-studio')), null)
  assert.equal(reason({ ...facts({}), failed: true }, choose('studio', 'a-studio')), 'unchecked')
})

test('usable choices come first, and blocked ones stay in the list with their reason', () => {
  assert.deepEqual(computerOptions(facts({}), REPO).map(o => [o.computer.id, o.blocked?.reason ?? null]), [['studio', null], ['desk', 'repo_missing']])
  assert.deepEqual(accountOptions(facts({}), 'studio').map(o => o.account.id), ['a-studio', 'a-desk'])
})

test('the first thing in the way is said, in the order repository, computer, account', () => {
  assert.equal(reason(facts({}), choose('studio', 'a-studio'), null), 'no_repository')
  assert.equal(reason(facts({}), choose('gone', 'a-studio')), 'machine_revoked')
  assert.equal(reason(facts({}), choose('desk', 'gone')), 'repo_missing')
  assert.equal(reason(facts({}), choose('studio', 'gone')), 'account_removed')
  assert.equal(reason(facts({}), choose('studio', null)), 'account_not_chosen')
  assert.equal(reason(facts({}), choose(null, 'a-studio')), 'computer_not_chosen')
  assert.equal(reason(facts({}), choose(null, null)), 'nothing_chosen')
  assert.equal(reason(facts({}, { computers: [] }), choose(null, null)), 'no_computers')
  assert.equal(reason(facts({}, { accounts: [] }), choose(null, null)), 'no_accounts')
  assert.equal(reason(facts({}), choose('studio', 'a-studio')), null)
})

test('an account on another computer says where the files go, and a warning is passed on', () => {
  const across = readTarget(facts({}), REPO, choose('studio', 'a-desk'))
  assert.equal(across.sends, 'The prompt and a copy of the files go from Studio Mac to Workstation over Tailscale, because the account is there.')
  const warned = facts({ computers: [{ id: 'studio', ...FINE, accounts: { 'a-studio': { block: null, warning: 'Checks will show as not run.' } } }] })
  const state = readTarget(warned, REPO, choose('studio', 'a-studio'))
  assert.deepEqual([state.blocked, state.sends, state.warning], [null, null, 'Checks will show as not run.'])
})

const ONE = facts({ computers: [{ id: 'studio', ...FINE, accounts: { 'a-desk': block('proxy_off', 'account'), 'a-studio': FINE } }, { id: 'desk', ...block('repo_missing', 'computer'), accounts: {} }] })

test('the only usable computer and account are chosen by themselves, and two are left to the person', () => {
  assert.deepEqual(usualChoice(facts({}), REPO, null), choose('studio', null))
  assert.equal(usualTarget(facts({}), REPO, null), null)
  assert.deepEqual(usualTarget(ONE, REPO, null), choose('studio', 'a-studio'))
  assert.equal(usualTarget(ONE, null, null), null)
})

test('a person’s only computer is chosen when it can’t build either, so the reason is about it', () => {
  const alone = facts({ computers: [{ id: 'desk', ...block('machine_offline', 'computer'), accounts: {} }] }, { computers: [desk], accounts: [account('a-desk', 'desk')] })
  const choice = usualChoice(alone, REPO, null)
  assert.deepEqual([choice, reason(alone, choice), usualTarget(alone, REPO, null)], [choose('desk', 'a-desk'), 'machine_offline', null])
})

test('the last choice comes back, also when it can’t be used now, and what is gone from it is left out', () => {
  assert.deepEqual(usualChoice(facts({}), REPO, { ...choose('studio', 'a-desk'), model: 'sonnet' }), { ...choose('studio', 'a-desk'), model: 'sonnet' })
  assert.deepEqual(usualChoice(ONE, REPO, choose('desk', 'a-desk')), choose('desk', 'a-desk'))
  assert.deepEqual(usualChoice(ONE, REPO, { machine: 'gone', account: 'gone', model: 'sonnet' }), choose('studio', 'a-studio'))
})

test('the last choice is this work order’s own build, then the newest one in the same repository', () => {
  const built = (order: string, machine: string, startedAt: string, repository = REPO) => ({ order, repository, startedAt, target: { ...choose(machine, 'a'), agent: 'claude' as const, machineName: machine, account: 'a', accountLabel: '', accountMachine: machine, accountMachineName: machine, machine } })
  const kept = (id: string, machine: string, at: string) => ({ id, repository: REPO, target: { machine, account: 'a', model: null }, createdAt: at, updatedAt: at })
  const attempts = [built('one', 'old', '2026-01-01'), built('two', 'new', '2026-01-03'), built('three', 'other', '2026-01-09', 'github.com/acme/else')]
  const orders = [kept('one', 'old', '2026-01-01'), kept('two', 'new', '2026-01-02'), kept('four', 'own', '2026-01-03')]
  assert.deepEqual([lastTarget(REPO, 'one', attempts, []), lastTarget(REPO, 'four', attempts, []), lastTarget(REPO, 'four', [], orders)].map(one => one?.machine), ['old', 'new', 'new'])
  assert.deepEqual([lastTarget(REPO, 'four', [], []), lastTarget(null, 'four', attempts, orders)], [null, null])
})

test('a missing choice leads to the menu that makes it', () => {
  const does = (machine: string | null, accountId: string | null) => {
    const { action, also } = readTarget(facts({}), REPO, choose(machine, accountId)).blocked!.fix
    return [action?.does, also?.does]
  }
  assert.deepEqual([does(null, null), does('studio', null), does(null, 'a-studio')], [['choose_computer', 'choose_account'], ['choose_account', undefined], ['choose_computer', undefined]])
})

test('a check that uses the internet is named before the build starts', () => {
  const check = (name: string, online?: boolean) => ({ name, command: name, ...(online !== undefined && { online }) })
  const withChecks = (checks: ReturnType<typeof check>[]) => readTarget(facts({}, { computers: [computer('studio', 'Studio Mac', { repos: [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github', checks }] }), desk] }), REPO, choose('studio', 'a-studio')).online
  assert.equal(withChecks([check('npm test'), check('npm run lint', false)]), null)
  assert.equal(withChecks([check('npm test', true), check('npm run lint', false)]), 'The check npm test uses the internet.')
  assert.equal(withChecks([check('npm test', true), check('links', true)]), '2 checks use the internet: npm test, links.')
})

test('a look-alike host is always shown, only github.com itself is left out', () => {
  const missing = (repository: string) => computerOptions(facts({ repository }), repository).find(o => o.blocked)?.blocked?.says
  assert.equal(missing('github.com/acme/app'), 'Workstation doesn’t have acme/app added.')
  assert.equal(missing('github.com.evil.example/acme/app'), 'Workstation doesn’t have github.com.evil.example/acme/app added.')
})

test('a plan reads like a name, however the computer reports it', () => {
  assert.deepEqual([accountName({ agent: 'claude', plan: 'max' }), accountName({ agent: 'claude', plan: null })], ['Claude Code Max', 'Claude Code'])
})

test('an untouched build shows what the server’s rule answers, and the last one used only when there is no rule', () => {
  const last = choose('desk', 'a-desk')
  const ruled = facts({ usual: { machine: 'studio', account: 'a-studio', model: 'opus' } } as Partial<WorkTargets>)
  assert.deepEqual(usualChoice(ruled, REPO, last), { machine: 'studio', account: 'a-studio', model: 'opus' })
  assert.deepEqual(usualChoice(facts({ usual: null } as Partial<WorkTargets>), REPO, last), last)
})

test('when the server’s rule asks which account to use, the page asks too and never fills one in', () => {
  const asks = (over: Partial<Facts['answer'] & object>) => ({ ...ONE, answer: { ...ONE.answer!, ...over, usual: choose(null, null) } })
  const choice = usualChoice(asks({}), REPO, choose('studio', 'a-studio'))
  assert.deepEqual([choice, reason(asks({}), choice)], [choose('studio', null), 'account_not_chosen'])
})
