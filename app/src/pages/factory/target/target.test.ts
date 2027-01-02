import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AiSource, Computer, Hub, HubAccount, WorkBlock, WorkTargets } from '../../../../../shared/index.ts'
import { hubPlaces } from '../../../lib/hubs/hubs.ts'
import { createCalls } from '../calls.ts'
import { TARGET_REASONS, explain, accountName, accountOptions, addressOptions, modelOptions, computerOptions, explainBlock, hubAccounts, lastTarget, picked, readTarget, usualChoice, usualTarget, endedPick, resolvesConflicts, type Choice, type Facts } from './target.ts'

const REPO = 'github.com/acme/app'
const FINE = { block: null, warning: null }
const block = (reason: WorkBlock['reason'], about: WorkBlock['about'], detail?: string) => ({ block: { reason, about, text: 'The server’s words.', ...(detail && { detail }) }, warning: null })

const computer = (id: string, name: string, changes: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 26.1', status: 'online', lastSeenAt: null, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], proxy: null, runnerVersion: '0.3.0', updateAvailable: false, ...changes,
})
const account = (id: string, machine: string): AgentAccount => ({
  id, machine, agent: 'claude', method: 'claude.ai', plan: 'Max', label: 'a…n@example.com', state: 'ready', connectedAt: '2026-01-01T00:00:00.000Z', checkedAt: null, expiresAt: null,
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

test('every build block explains why and gives a next step', () => {
  for (const reason of TARGET_REASONS) {
    const { says, fix } = explain(reason, { agent: reason === 'agent_cant_build' ? 'grok' : 'claude', count: 2 })
    assert.ok(says.trim(), reason)
    assert.ok(fix.action?.label.trim() || fix.command?.trim() || fix.text.trim(), reason)
  }
  assert.equal(explain('machine_offline').fix.action?.does, 'choose_computer')
  assert.equal(explain('account_unknown').fix.action?.does, 'choose_account')
})

test('without an account or installed agent the build points to Accounts on the chosen computer', () => {
  const from = facts({}, { computers: [{ ...studio, agents: [] }], accounts: [] })
  const { blocked } = readTarget(from, REPO, usualChoice(from, REPO, null))
  assert.equal(blocked?.reason, 'no_accounts')
  assert.equal(blocked?.fix.action?.at, 'account')
})

test('sign-in uses an installed build agent on the chosen computer', () => {
  const fix = (agents: Computer['agents']) => readTarget(facts({}, { computers: [desk, { ...studio, agents }], accounts: [] }), REPO, choose('studio', null)).blocked!.fix
  const codex = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }
  const other = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  assert.equal(fix([codex]).command, '~/.legan/bin/legan account login codex')
  assert.equal(fix([{ ...studio.agents[0]!, problem: 'missing' }, other, codex]).command, '~/.legan/bin/legan account login codex')
  for (const agents of [[], [other], [{ ...codex, problem: 'missing' }]]) {
    const advice = fix(agents)
    assert.equal(advice.command, undefined)
    assert.equal(advice.action?.does, 'open_computers')
  }
})

test('what the server refuses is refused here, in the person’s words, with the computer it is about', () => {
  const names = { computer: 'Studio Mac', accountComputer: 'Workstation', repository: 'acme/app' }
  const says = (found: ReturnType<typeof block>) => { const b = explainBlock(found.block, names); return [b.reason, b.says] }
  assert.deepEqual(says(block('machine_unsupported', 'computer')), ['windows', 'Studio Mac runs Windows, and builds need macOS or Linux.'])
  assert.deepEqual(says(block('machine_unsupported', 'account')), ['account_windows', 'Workstation runs Windows, so builds can’t use its Claude Code account.'])
  assert.equal(says(block('machine_offline', 'account'))[0], 'account_unknown')
  assert.equal(says(block('machine_paused', 'account'))[0], 'account_paused')
  assert.equal(says(block('sandbox_unavailable', 'account'))[0], 'account_sandbox')
  assert.equal(says(block('runner_outdated', 'account'))[0], 'account_runner')
  assert.equal(says(block('runner_outdated', 'computer'))[0], 'runner_outdated')
  assert.deepEqual(says(block('account_folder', 'account')), ['account_folder', 'Claude Code on Workstation keeps its settings in a folder that also holds other files, so Legan doesn’t use it there.'])
  assert.equal(says(block('computer_folder', 'computer'))[1], 'A folder setting on Studio Mac names a folder that also holds other files, so Legan starts nothing there.')
  assert.equal(says(block('computer_folder', 'account'))[1], 'A folder setting on Workstation keeps Legan from starting this work there.')
  assert.deepEqual(says(block('repo_missing', 'computer', 'The folder is gone from this computer.')), ['repo_problem', 'acme/app on Studio Mac can’t be used. The folder is gone from this computer.'])
  assert.equal(says(block('timed_out', 'computer'))[1], 'The server’s words.')
})

test('a sentence with no name for a computer or repository still reads as a sentence', () => {
  assert.equal(explain('repo_missing', { computer: 'verify-lumen' }).says, 'verify-lumen has no repository added.')
  assert.equal(explain('repo_missing', { computer: 'verify-lumen' }).fix.text.startsWith('Legan can’t add one from here. On verify-lumen, run this in your repository’s folder.'), true)
  for (const reason of TARGET_REASONS) {
    const { says, short, fix } = explain(reason, { agent: reason === 'agent_cant_build' ? 'grok' : 'claude', count: 2 })
    assert.doesNotMatch([says, short, fix.text].join(' | '), /[a-z,’] The (computer|account|repository)\b/, reason)
  }
})

test('a computer whose Legan finds the commands itself gets the short command and hears what is found, and an older one gets them spelled out', () => {
  const fix = (runnerVersion: string | null) => explain('repo_missing', { computer: 'Studio Mac', repository: 'acme/app', runnerVersion }).fix
  assert.deepEqual([fix('0.2.283').command, fix('0.3.0').command], ['~/.legan/bin/legan repo add .', '~/.legan/bin/legan repo add .'])
  assert.equal(fix('0.3.0').text, 'Legan can’t add it from here. On Studio Mac, run this in the repository’s folder. Legan takes the install command from your lockfile and the checks from package.json, where there are any. To choose your own, add --install or --check.')
  assert.equal(fix('0.2.282').command, '~/.legan/bin/legan repo add . --install "npm ci" --check "npm test"')
  assert.equal(fix(null).command, '~/.legan/bin/legan repo add . --online-check "npm ci" --check "npm test"')
  assert.match(fix('0.2.282').text, /Put your own commands in it\. A build starts from a clean copy, so npm ci installs the packages first\.$/)
})

test('every command can be pasted as it is, and a sandbox that can’t start leads to the computer’s own page', () => {
  const names = { computer: 'Studio Mac', accountComputer: 'Workstation', repository: 'acme/app' }
  const fix = (reason: WorkBlock['reason'], about: WorkBlock['about'], os?: string) => explainBlock(block(reason, about).block, { ...names, os }).fix
  assert.deepEqual(fix('machine_revoked', 'computer'), { text: 'Choose another computer.', action: { does: 'choose_computer', label: 'Choose computer' } })
  assert.equal(fix('repo_missing', 'computer').command, '~/.legan/bin/legan repo add . --online-check "npm ci" --check "npm test"')
  assert.equal(fix('proxy_off', 'account').command, '~/.legan/bin/legan proxy on')
  assert.equal(fix('account_signed_out', 'account').command, '~/.legan/bin/legan account login claude')
  assert.equal(fix('account_signed_out', 'account', 'Windows 11').command, '& "$env:USERPROFILE\\.legan\\bin\\legan.cmd" account login claude')
  for (const about of ['computer', 'account'] as const) assert.deepEqual(fix('sandbox_unavailable', about, 'Ubuntu 24.04').action, { does: 'open_computers', label: 'How to fix', at: 'commands' })
  for (const [reason, at] of [['account_folder', 'folder:codex'], ['computer_folder', 'folder']] as const) assert.deepEqual(explainBlock(block(reason, 'account').block, { ...names, agent: 'codex' }).fix, { text: 'Settings shows which folder to change.', action: { does: 'open_computers', label: 'How to fix', at } }, 'the row of the agent that names the folder')
})

test('on a computer with both programs, a block on an account leads to the row of its own program', () => {
  const both = { computers: [studio], accounts: [account('a-claude', 'studio'), { ...account('a-codex', 'studio'), agent: 'codex' as const }] }
  for (const [reason, part] of [['account_folder', 'folder'], ['account_signed_out', 'account'], ['account_expired', 'account'], ['account_changed', 'account'], ['account_disconnected', 'account']] as const) {
    const stopped = block(reason, 'account')
    const from = facts({ computers: [{ id: 'studio', ...FINE, accounts: { 'a-claude': stopped, 'a-codex': stopped } }], accounts: { 'a-claude': stopped, 'a-codex': stopped } }, both)
    for (const [agent, label] of [['claude', 'Claude Code'], ['codex', 'Codex']] as const) {
      const { blocked } = readTarget(from, REPO, choose('studio', `a-${agent}`))
      assert.deepEqual([blocked?.reason, blocked?.fix.action?.at, blocked?.says.includes(label)], [reason, `${part}:${agent}`, true], `${reason}, ${agent}`)
    }
  }
})

test('a sandbox that can’t start names an agent that needs it, never Claude Code, which builds without', () => {
  const says = (agent?: AgentAccount['agent']) => explainBlock(block('sandbox_unavailable', 'computer').block, { computer: 'Studio Mac', ...(agent && { agent }) }).says
  for (const agent of [undefined, 'claude', 'codex'] as const) assert.equal(says(agent), 'Studio Mac can’t start its sandbox, and Legan never runs Codex without one.', agent)
})

test('an account that can’t build there, or can’t be lent, says so and leads to another account', () => {
  const action = { does: 'choose_account', label: 'Choose account' }
  for (const [reason, says, text] of [
    ['agent_not_for_builds', 'Codex can’t build on Workstation yet.', 'Choose an account of another agent.'],
    ['account_not_lent', 'Legan can’t lend a Codex account to another computer yet.', 'Choose another account.'],
  ] as const) {
    const found = explainBlock({ reason: reason as WorkBlock['reason'], about: 'account', text: 'The server’s words.' }, { computer: 'Studio Mac', accountComputer: 'Workstation', agent: 'codex' })
    assert.deepEqual([found.reason, found.says, found.fix], [reason, says, { text, action }])
  }
})

test('a computer whose Legan is too old for one agent names that agent, and leads to its update', () => {
  const found = explainBlock({ reason: 'runner_outdated_for_agent' as WorkBlock['reason'], about: 'account', text: 'The server’s words.' }, { computer: 'Studio Mac', accountComputer: 'Workstation', agent: 'codex' })
  assert.deepEqual([found.says, found.fix], ['Legan on Workstation is too old to build with Codex.', explainBlock(block('runner_outdated', 'account').block, {}).fix])
})

test('an account that the server refuses because the person never chose its agent isn’t filled in, and any other refusal shows its account', async () => {
  const refused = (why: string) => createCalls(async <T>() => ({ chosen: null, waiting: null, refused: { reason: why, text: 'No.', machine: 'studio', account: 'a-studio' } }) as T).usualTarget(REPO)
  assert.deepEqual(await refused('agent_not_chosen'), choose('studio', null))
  assert.deepEqual(await refused('account_signed_out'), choose('studio', 'a-studio'))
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

test('after its computer was removed, Build offers another computer, or uses the one that is left', () => {
  const GONE = { machine: 'gone', account: 'a-gone', model: null }
  const has = computer('desk', 'Workstation', { repos: [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github', checks: [] }] })
  const free = { 'a-desk': FINE }
  const left = (computers: Computer[], accounts: AgentAccount[]) => facts({ computers: computers.map(({ id }) => ({ id, ...FINE, accounts: free })), accounts: free }, { computers, accounts })
  const press = (from: Facts, saved: Choice | null) => {
    const choice = saved ?? usualChoice(from, REPO, GONE)
    const { blocked } = readTarget(from, REPO, choice)
    return [choice.machine, blocked?.reason ?? 'builds', blocked?.fix.action?.does]
  }
  const alone = left([], [])
  const other = left([has], [account('a-desk', 'desk')])
  const signedOut = left([has], [])
  for (const from of [alone, other, signedOut]) assert.deepEqual(press(from, GONE), ['gone', 'machine_revoked', 'choose_computer'])
  assert.deepEqual(press(alone, null), [null, 'no_computers', 'add_computer'])
  assert.deepEqual(press(other, null), ['desk', 'builds', undefined])
  assert.deepEqual(press(signedOut, null), ['desk', 'no_accounts', 'open_computers'])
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

const GATEWAY: AiSource = { id: 'asrc_one', machine: 'studio', agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
const refusal = (text: string) => ({ block: { reason: 'source_missing' as const, about: 'account' as const, text }, warning: null })
const withAddress = (here: WorkTargets['accounts'][string] | null, usual: Choice | null = null, changes: Partial<Facts> = {}) => {
  const more = here && { asrc_one: here }
  return facts({ computers: [{ id: 'studio', ...FINE, accounts: { ...more } }], accounts: { ...more }, usual } as Partial<WorkTargets>, { computers: [studio], accounts: [], addresses: [GATEWAY], ...changes })
}

test('an address chosen for builds, or saved on the work order, is found by its name, says who pays, and builds without a sign-in', () => {
  const signedOut = computer('studio', 'Studio Mac', { agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, problem: 'signed_out' }] })
  const from = withAddress(FINE, { machine: 'studio', account: 'asrc_one', model: 'big-model' }, { computers: [signedOut] })
  const choice = usualChoice(from, REPO, null)
  assert.deepEqual(choice, choose('studio', 'asrc_one'))
  const { account, blocked, price } = readTarget(from, REPO, choice)
  assert.equal(price, 'Claude Code, Team gateway can cost money for each use.')
  assert.deepEqual([blocked, account?.address], [null, { name: 'Claude Code, Team gateway', pays: 'May be charged per use', model: 'big-model' }])
  assert.deepEqual(modelOptions(account), [{ value: null, name: 'big-model' }])
  assert.deepEqual(usualTarget(from, REPO, null), choose('studio', 'asrc_one'))
})

test('before a build the page names an account that costs money and says so, also when the earlier build used it and nobody chose it now', () => {
  const says = (method: string, more: Partial<AgentAccount> = {}) => {
    const from = facts({ usual: choose('studio', 'a-studio') } as Partial<WorkTargets>, { accounts: [{ ...account('a-studio', 'studio'), method, plan: null, label: 'API key', ...more }] })
    return readTarget(from, REPO, usualChoice(from, REPO, choose('desk', 'a-desk'))).price
  }
  const costs = 'Claude Code, API key costs money for each use.'
  assert.deepEqual(['api_key', 'api_key_helper', 'third_party', 'unread'].map(method => says(method)), [costs, costs, costs, costs])
  assert.deepEqual([says('claude.ai'), says('oauth_token')], [null, null])
  assert.equal(says('oauth_token', { label: 'Custom address', address: { host: 'ai.example.net', custom: true } }), 'Claude Code uses a custom address, ai.example.net. It can cost money for each use.')
  const local = { ...GATEWAY, kind: 'local' as const }
  assert.equal(readTarget(withAddress(FINE, null, { addresses: [local] }), REPO, choose('studio', 'asrc_one')).price, null)
})

test('the server’s answer decides whether an address can build, and the way on never asks for a sign-in', () => {
  const { reason, says, fix } = readTarget(withAddress(refusal('“Team gateway” is off. Turn it on in Settings, Computers, Studio Mac.')), REPO, choose('studio', 'asrc_one')).blocked!
  assert.deepEqual([reason, says], ['address_blocked', '“Team gateway” is off. Turn it on in Settings, Computers, Studio Mac.'])
  assert.deepEqual([fix.command, fix.action?.does, fix.action?.at, fix.also?.does], [undefined, 'open_computers', 'source', 'choose_account'])
})

test('an address that was removed says so as an address', () => {
  for (const from of [withAddress(null), withAddress(null, null, { addresses: [] })]) {
    const { says, fix } = readTarget(from, REPO, choose('studio', 'asrc_one')).blocked!
    assert.deepEqual([says, fix.action?.does], ['The AI address you chose is no longer on your computers.', 'choose_account'])
  }
})

test('an address is never filled in by itself, and the accounts keep their order', () => {
  assert.deepEqual(usualChoice(withAddress(FINE), REPO, null), choose('studio', null))
  assert.deepEqual(usualChoice(withAddress(FINE), REPO, choose('studio', 'asrc_one')), choose('studio', null))
  const both = { ...facts({ accounts: { 'a-desk': FINE, 'a-studio': FINE, asrc_one: FINE } }), addresses: [GATEWAY] }
  assert.deepEqual(accountOptions(both, 'studio'), accountOptions(facts({}), 'studio'))
  assert.deepEqual(addressOptions(both, null).map(one => one.account.id), ['asrc_one'])
})

test('a model never goes along to an address or away from one, and stays between two accounts of one program', () => {
  const other = { ...GATEWAY, id: 'asrc_two', source: 'asrc_two/1' }
  const from = { ...facts({}), addresses: [GATEWAY, other] }
  const model = (before: string, after: string) => picked(from, REPO, { machine: 'studio', account: before, model: 'opus' }, { account: after }).model
  assert.deepEqual([model('a-studio', 'asrc_one'), model('asrc_one', 'a-studio'), model('asrc_one', 'asrc_two')], [null, null, null])
  assert.equal(model('a-studio', 'a-desk'), 'opus')
  assert.equal(picked(from, REPO, choose('studio', 'a-studio'), { model: 'sonnet' }).model, 'sonnet')
})

test('an address the server doesn’t know is not listed', () => {
  assert.deepEqual(addressOptions(withAddress(null), 'studio'), [])
})

const HUB = 'claude/hub/desk'
const hub = (more: Partial<Hub> = {}): Hub => ({ id: 'desk', machine: 'desk', on: true, address: '100.64.0.9:47820', version: null, accounts: [], callers: [{ join: 'j1', machine: 'studio', name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }], ...more })
const withHub = (at: ReturnType<typeof block> | typeof FINE | null, signIns: AgentAccount[] = [account('a-studio', 'studio')], signIn: ReturnType<typeof block> | typeof FINE = FINE, one = hub()) => facts({
  computers: [{ id: 'studio', ...FINE, accounts: { ...Object.fromEntries(signIns.map(one => [one.id, signIn])), ...(at && { [HUB]: at }) } }, { id: 'desk', ...block('repo_missing', 'computer'), accounts: {} }],
  accounts: { ...Object.fromEntries(signIns.map(one => [one.id, signIn])), ...(at && { [HUB]: at }) },
}, { accounts: [...signIns, ...hubAccounts(hubPlaces([one], [], [studio, desk]), [studio, desk])], hubs: hubPlaces([one], [], [studio, desk]) })

test('a hub is one more account in the list, by its own name, and builds with the program’s default model', () => {
  const options = accountOptions(withHub(FINE), 'studio')
  assert.deepEqual(options.map(one => [one.account.id, accountName(one.account), one.computer?.id]), [['a-studio', 'Claude Code Max', 'studio'], [HUB, 'Claude Code, through the hub on Workstation', 'studio']])
  assert.deepEqual(modelOptions(options[1]!), [{ value: null, name: 'Claude Code default' }])
  const state = readTarget(withHub(FINE), REPO, choose('studio', HUB))
  assert.deepEqual([state.blocked, state.sends, state.account?.account.id], [null, null, HUB])
})

test('a hub that can’t be used blocks the build with the reason and the way out', () => {
  const blocked = (at: Parameters<typeof withHub>[0], choice = choose('studio', HUB)) => readTarget(withHub(at), REPO, choice).blocked!
  const off = blocked(block('hub_off', 'account'))
  assert.deepEqual([off.reason, off.says, off.fix.command], ['hub_off', 'The hub on Workstation doesn’t answer.', '~/.legan/bin/legan hub on'])
  const left = blocked(block('hub_left', 'account'))
  assert.deepEqual([left.reason, left.says, left.fix.action?.does], ['hub_left', 'Studio Mac doesn’t use the hub on Workstation now.', 'choose_account'])
  const empty = blocked(null)
  assert.deepEqual([empty.reason, empty.says, empty.fix.action?.does], ['hub_no_account', 'The hub on Workstation has no account for Claude Code.', 'choose_account'])
  assert.deepEqual(blocked(block('hub_no_account', 'account')), empty)
  assert.equal(blocked(block('agent_missing', 'account')).says, 'Claude Code isn’t installed on Studio Mac.')
  assert.equal(accountOptions(withHub(null), null).find(one => one.account.id === HUB)?.blocked?.reason, 'hub_no_account')
})

test('a hub the server doesn’t list has no account, isn’t used by the chosen computer, or isn’t used at all', () => {
  const said = (one: Hub, machine: string | null) => {
    const { blocked } = accountOptions(withHub(null, undefined, FINE, one), machine).find(option => option.account.id === HUB)!
    return [blocked?.reason, blocked?.says, blocked?.fix.text]
  }
  const nobody = hub({ callers: hub().callers.map(caller => ({ ...caller, state: 'refused' as const })) })
  const empty = ['hub_no_account', 'The hub on Workstation has no account for Claude Code.', 'Turn on or add one on the hub’s computer, or choose another account.']
  assert.deepEqual([said(hub(), 'studio'), said(hub(), null)], [empty, empty])
  assert.deepEqual(said(nobody, 'studio'), ['hub_left', 'Studio Mac doesn’t use the hub on Workstation now.', 'Connect Studio Mac to the hub in Router, or choose another account.'])
  assert.deepEqual(said(nobody, null), ['hub_unused', 'No Mac or Linux computer uses the hub on Workstation now.', 'Connect one to the hub in Router, or choose another account.'])
})

test('a hub that exists moves nobody’s builds, and one that the rule or the person chose stays', () => {
  const expired = block('account_expired', 'account')
  assert.deepEqual(usualChoice(withHub(FINE), REPO, null), choose('studio', 'a-studio'))
  assert.deepEqual(usualChoice(withHub(FINE, undefined, expired), REPO, null), choose('studio', 'a-studio'))
  assert.equal(usualChoice(withHub(FINE, []), REPO, null).account, null)
  const ruled = withHub(FINE)
  ruled.answer!.usual = choose('studio', HUB)
  assert.deepEqual(usualTarget(ruled, REPO, null), choose('studio', HUB))
  assert.deepEqual(usualChoice(withHub(FINE), REPO, choose('studio', HUB)), choose('studio', HUB))
})

const [ANTHROPIC, OPENAI] = (['anthropic', 'responses'] as const).map((form): Hub['accounts'][number] => ({ id: form, label: form, kind: 'key', form, on: true }))
const hubChoices = (accounts: Hub['accounts'], saved: string | null = null) => accountOptions(withHub(null, [], FINE, hub({ accounts })), 'studio', saved).map(one => accountName(one.account))

test('a hub is a choice for each agent that it has an account for, and once for one that has none', () => {
  assert.deepEqual(hubChoices([OPENAI!]), ['Codex, through the hub on Workstation'])
  assert.deepEqual(hubChoices([ANTHROPIC!]), ['Claude Code, through the hub on Workstation'])
  assert.deepEqual(hubChoices([ANTHROPIC!, OPENAI!]), ['Claude Code, through the hub on Workstation', 'Codex, through the hub on Workstation'])
  assert.deepEqual(hubChoices([]), ['Claude Code, through the hub on Workstation'])
})

test('a hub that a work order already has stays a choice, also when it no longer has an account for that agent', () => {
  assert.deepEqual(hubChoices([ANTHROPIC!], 'codex/hub/desk').toSorted(), ['Claude Code, through the hub on Workstation', 'Codex, through the hub on Workstation'])
  assert.deepEqual(hubChoices([OPENAI!], HUB).toSorted(), ['Claude Code, through the hub on Workstation', 'Codex, through the hub on Workstation'])
})

test('a model never goes along to a hub or away from one, and a hub builds with the program’s default', () => {
  const model = (before: string, after: string) => picked(withHub(FINE), REPO, { machine: 'studio', account: before, model: 'opus' }, { account: after }).model
  assert.deepEqual([model('a-studio', HUB), model(HUB, 'a-studio')], [null, null])
})

test('a hub that was removed is an account that is gone', () => {
  assert.equal(reason(facts({}), choose('studio', HUB)), 'account_removed')
})

const KEY: HubAccount = { id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }
const LOCAL: HubAccount = { ...KEY, id: 'local', kind: 'local' }
const PAYS = 'It uses an API key, so your provider charges per use.'

test('a build through a hub says what it costs, and first why when Legan chose the hub', async () => {
  const said = async (accounts: HubAccount[], hubBecause?: 'no_sign_in' | 'no_sign_in_there') => {
    const from = withHub(FINE, [], FINE, hub({ accounts }))
    const answer = { chosen: { agent: 'claude', source: HUB, label: 'the hub on Workstation', model: null, machine: 'studio', account: HUB, reason: 'default_agent', because: 'has_repository', ...(hubBecause && { hubBecause }) }, waiting: null, refused: null }
    from.answer!.usual = await createCalls(async <T>() => answer as T).usualTarget(REPO)
    return readTarget(from, REPO, usualChoice(from, REPO, null)).price
  }
  assert.equal(await said([KEY], 'no_sign_in'), `None of your computers has a connected Claude Code account, so this runs through the hub on Workstation. ${PAYS}`)
  assert.equal(await said([KEY], 'no_sign_in_there'), `Studio Mac has no connected Claude Code account, so this runs through the hub on Workstation. ${PAYS}`)
  assert.equal(await said([LOCAL], 'no_sign_in'), 'None of your computers has a connected Claude Code account, so this runs through the hub on Workstation.')
  assert.equal(await said([KEY]), 'The hub on Workstation uses an API key, so your provider charges per use.')
})

test('a hub that the person chose says only its price, a local model says nothing, and the list has the price', () => {
  const read = (accounts: HubAccount[], at: Parameters<typeof withHub>[0] = FINE) => {
    const from = withHub(at, undefined, FINE, hub({ accounts }))
    return [readTarget(from, REPO, choose('studio', HUB)).price, accountOptions(from, 'studio').find(one => one.account.id === HUB)!.through?.cost]
  }
  assert.deepEqual(read([KEY]), ['The hub on Workstation uses an API key, so your provider charges per use.', 'Charged per use'])
  assert.deepEqual(read([KEY, LOCAL]), ['When the hub on Workstation uses an API key, your provider charges per use.', 'May be charged per use'])
  assert.deepEqual(read([LOCAL]), [null, null])
  assert.equal(read([KEY], block('hub_off', 'account'))[0], null)
  assert.equal(readTarget(withHub(FINE, undefined, FINE, hub({ accounts: [KEY] })), REPO, choose('studio', 'a-studio')).price, null)
})

test('the hub of another person sends the reader to its owner, never to a command', () => {
  const GUEST = 'claude/hub/guest_1'
  const said = (at: ReturnType<typeof block> | null, state: 'answers' | 'silent', until: string | null = null) => {
    const hubs = hubPlaces([], [{ id: 'studio', machine: 'studio', mark: 'guest_1', name: 'Mira', state, limited: until ? { until } : null, forms: [] }], [studio, desk])
    const listed = at && { [GUEST]: at }
    const { blocked } = accountOptions(facts({ computers: [{ id: 'studio', ...FINE, accounts: { ...listed } }], accounts: { ...listed } }, { accounts: hubAccounts(hubs, [studio, desk]), hubs }), 'studio')[0]!
    return [blocked?.says, blocked?.fix.text, blocked?.fix.command]
  }
  assert.deepEqual(said(block('hub_off', 'account'), 'silent'), ['Mira’s hub doesn’t answer.', 'Ask its owner to check that its computer is awake and the hub is on.', undefined])
  assert.deepEqual(said(null, 'answers'), ['Mira’s hub has no account for Claude Code.', 'Ask its owner to turn on or add one, or choose another account.', undefined])
  const limited = said(block('hub_limit', 'account'), 'answers', '2999-01-01T12:00:00.000Z')
  assert.match(limited[0]!, /^Your limit on Mira’s hub is reached until Jan 1, 2999, .+\.$/)
  assert.equal(limited[1], 'Wait until it starts again, ask its owner for a higher one, or choose another account.')
})

const [ON_STUDIO, ON_DESK] = ['claude/hub/guest_1', 'claude/hub/guest_2']
const twice = (deskName = 'Mira', studioState: 'answers' | 'silent' | 'refused' = 'answers') => {
  const joins = (id: string, mark: string, name: string, state: typeof studioState = 'answers') => ({ id, machine: id, mark, name, state, limited: null, forms: [{ form: 'anthropic' as const, kind: 'key' as const }] })
  const hubs = hubPlaces([], [joins('studio', 'guest_1', 'Mira', studioState), joins('desk', 'guest_2', deskName)], [studio, desk])
  return facts({ computers: [{ id: 'studio', ...FINE, accounts: { [ON_STUDIO]: FINE } }, { id: 'desk', ...FINE, accounts: { [ON_DESK]: FINE } }], accounts: { [ON_STUDIO]: FINE, [ON_DESK]: FINE } }, { accounts: hubAccounts(hubs, [studio, desk]), hubs })
}
const told = (options: ReturnType<typeof accountOptions>) => options.map(one => [one.account.id, accountName(one.account), one.blocked?.says ?? null])

test('with a computer chosen, a teammate’s hub is offered only through that computer’s own access', () => {
  assert.deepEqual(told(accountOptions(twice(), 'studio')), [[ON_STUDIO, 'Claude Code, through Mira’s hub', null]])
  assert.deepEqual(told(accountOptions(twice(), 'desk')), [[ON_DESK, 'Claude Code, through Mira’s hub', null]])
  assert.deepEqual(told(accountOptions({ ...twice(), answer: null }, 'studio')).map(([id]) => id), [ON_STUDIO])
})

test('another computer’s access that a work order already has stays, and says what is true about it', () => {
  assert.deepEqual(told(accountOptions(twice(), 'studio', ON_DESK)), [
    [ON_STUDIO, 'Claude Code, through Mira’s hub, used by Studio Mac', null],
    [ON_DESK, 'Claude Code, through Mira’s hub, used by Workstation', 'This access to Mira’s hub is for Workstation, and Studio Mac has its own.'],
  ])
  const blocked = (from: Facts) => { const found = readTarget(from, REPO, choose('studio', ON_DESK)).blocked!; return [found.reason, found.fix.text, found.fix.action?.does] }
  assert.deepEqual(blocked(twice()), ['hub_own', 'Choose the one for Studio Mac.', 'choose_account'])
  assert.deepEqual(blocked(twice('Mira', 'silent'))[0], 'hub_own')
  const code = ['hub_left', 'Ask its owner for a code for Studio Mac, or choose another account.', 'choose_account']
  assert.deepEqual([blocked(twice('An')), blocked(twice('Mira', 'refused'))], [code, code])
})

test('with no computer chosen, two hubs with one name say which computer each is for', () => {
  assert.deepEqual(told(accountOptions(twice(), null)), [[ON_STUDIO, 'Claude Code, through Mira’s hub, used by Studio Mac', null], [ON_DESK, 'Claude Code, through Mira’s hub, used by Workstation', null]])
  assert.deepEqual(told(accountOptions(twice('An'), null)).map(([, name]) => name), ['Claude Code, through Mira’s hub', 'Claude Code, through An’s hub'])
})

test('a hub whose own computer is gone is not in the list', () => {
  assert.deepEqual(hubAccounts(hubPlaces([hub()], [], [studio]), [studio]), [])
})

test('a hub of another person is never the usual account, and its pick counts only while it lets the computer in', () => {
  const from = { ...twice(), answer: { ...twice().answer!, usual: null } }
  for (const state of ['answers', 'silent', 'refused'] as const) assert.deepEqual(usualChoice({ ...from, ...twice('Mira', state), answer: from.answer }, REPO, choose('studio', ON_STUDIO)), choose('studio', null), state)
  assert.deepEqual(usualChoice(from, REPO, choose('studio', 'claude/hub/guest_9')), choose('studio', null))
  const atLimit = hubPlaces([], [{ id: 'studio', machine: 'studio', mark: 'guest_1', name: 'Mira', state: 'answers', limited: { until: '2999-01-01T12:00:00.000Z' }, forms: [{ form: 'anthropic', kind: 'key' }] }], [studio, desk])
  assert.deepEqual([atLimit[0]!.state, endedPick(choose('studio', ON_STUDIO), atLimit)], ['limited', false])
  const ended = (state: 'answers' | 'silent' | 'refused', account: string | null) => endedPick(choose('studio', account), twice('Mira', state).hubs!)
  assert.deepEqual([ended('answers', ON_STUDIO), ended('silent', ON_STUDIO), ended('refused', ON_STUDIO), ended('answers', 'claude/hub/guest_9'), ended('answers', HUB), ended('answers', 'a-studio'), ended('answers', null)], [false, false, true, true, false, false, false])
})

test('a computer whose update needs a command is never said to update by itself', () => {
  const needs = { notTaken: { version: '9.0.0', why: 'needs_command' as const }, updateCommand: 'update' }
  const fix = (about: 'computer' | 'account', names: object) => explainBlock(block('runner_outdated', about).block, names).fix
  for (const [about, name] of [['computer', 'update'], ['account', 'accountUpdate']] as const) {
    assert.equal(fix(about, { [name]: needs }).text, 'The computer’s page shows the command for the update.', about)
    assert.deepEqual(fix(about, { [name]: needs }).action, fix(about, {}).action)
    for (const other of [undefined, {}, { notTaken: needs.notTaken }]) assert.equal(fix(about, { [name]: other }).text, 'It updates by itself when no Legan work runs on it. Its page says if you can update it now.', about)
  }
})

test('a resolution blocks old runners alongside other computer problems', () => {
  const given = facts({})
  given.answer!.computers[0]!.resolveBlock = block('runner_outdated', 'computer').block
  assert.equal(reason(given, choose('studio', 'a-studio')), null)
  assert.equal(reason({ ...given, resolving: true }, choose('studio', 'a-studio')), 'runner_outdated')
  assert.equal(reason({ ...given, resolving: true }, choose('desk', 'a-desk')), 'repo_missing')
})

test('a shared computer stands beside your own ones and names the AI it builds with, and your own names none', () => {
  const shared = computer('team', 'Team desk', { audience: { kind: 'team', teamName: 'Advisory' } })
  const mineShared = computer('box', 'Build box', { audience: { kind: 'workspace', teamName: null }, shareSources: [{ agent: 'codex', kind: 'local', ready: true }, { agent: 'claude', kind: 'key', ready: false }] })
  const source = (machine: string, kind: 'key' | 'local', state: AiSource['state'] = 'ready'): AiSource => ({ id: `${machine}-${kind}`, machine, agent: 'claude', name: kind === 'key' ? 'API key' : 'Local model', kind, host: '', model: null, source: `own:${machine}-${kind}`, state })
  const found = facts({ computers: [{ id: 'studio', ...FINE, accounts: {} }, { id: 'team', ...FINE, accounts: {} }, { id: 'box', ...FINE, accounts: {} }], sharedSources: [source('team', 'key'), source('team', 'local'), source('team', 'key', 'off')] }, { computers: [studio, shared, mineShared] })
  assert.deepEqual(computerOptions(found, REPO).map(o => [o.computer.id, o.shared]), [['studio', null], ['team', 'Shared. API key, Local model.'], ['box', 'Shared. Local model.']])
})

test('when no computer can build, a list with a shared one never calls them all yours', () => {
  const shared = computer('team', 'Team desk', { audience: { kind: 'team', teamName: 'Advisory' } })
  const blocked = { ...block('repo_missing', 'computer'), accounts: {} }
  const alone = facts({ computers: [{ id: 'team', ...blocked }] }, { computers: [shared] })
  assert.equal(readTarget(alone, REPO, choose(null, null)).blocked?.says, 'This computer can’t build this yet.')
  const two = facts({ computers: [{ id: 'studio', ...blocked }, { id: 'team', ...blocked }] }, { computers: [studio, shared] })
  assert.equal(readTarget(two, REPO, choose(null, null)).blocked?.says, 'None of these 2 computers can build this yet.')
  assert.equal(readTarget(facts({ computers: [{ id: 'studio', ...blocked }] }, { computers: [studio] }), REPO, choose(null, null)).blocked?.says, 'Your computer can’t build this yet.')
})

test('a closed pull request leaves no conflicts to resolve, so the next build needs no computer that can', () => {
  const stuck = { stage: 'failed' as const, continuesResolution: true }
  assert.equal(resolvesConflicts(stuck, { state: 'open' }), true)
  assert.equal(resolvesConflicts(stuck, { state: 'closed' }), false)
})
