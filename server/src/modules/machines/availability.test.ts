import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { AgentAccount, TargetAnswer, WorkSpec, WorkTargets } from '../../../../shared/index.ts'
import { newId, type AccountId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { checksBlock, hubTargetFor, tooOldFor, workAvailability, workTargets, type WorkAsk } from './availability.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type Computer, type MachinesHandle } from './index.ts'
import { CHECKS_BUILDS_FROM, LENDS_CODEX_FROM, oneBefore } from './testing/install.ts'

const closers: Array<() => Promise<void>> = []
after(() => Promise.all(closers.map(close => close())))

const REPO = { key: 'github.com/acme/app', name: 'app', defaultBranch: 'main', host: 'github' as const, checks: [] }
const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }
const PROXY = { address: '100.101.102.103:4460', name: 'desk' }

const computer = (changes: Partial<Computer> = {}): Computer => ({
  id: newId('mach'), owner: newId('acct'), name: 'Studio', os: 'macOS 26.1', status: 'online', detailsOld: false, lastSeenAt: '2026-01-01T00:00:00.000Z', lookedAt: null, pausedAt: null,
  agents: [CLAUDE, CODEX], repos: [REPO], commands: true, proxy: null, github: null, runnerVersion: '0.2.16', updateAvailable: false, atOnce: 2, ...changes,
})
const account = (machine: string, changes: Partial<AgentAccount> = {}): AgentAccount => ({
  id: 'account-1', machine, agent: 'claude', method: 'subscription', plan: 'Max', label: 'a…n@example.com', state: 'ready', connectedAt: '2026-01-01T00:00:00.000Z', checkedAt: null, expiresAt: null, ...changes,
})
const here = (changes: Partial<Computer> = {}, accountChanges: Partial<AgentAccount> = {}): WorkAsk => {
  const one = computer(changes)
  return { computer: one, repository: REPO.key, account: account(one.id, accountChanges), accountComputer: one }
}
const reason = (ask: WorkAsk) => workAvailability(ask).block?.reason ?? null

test('work can run only where the computer, the repository, the account and the agent are all ready, and each refusal has its own reason', () => {
  assert.deepEqual(workAvailability(here()), { block: null, warning: null })
  assert.equal(workAvailability({ ...here(), computer: null }).block?.text, 'The computer chosen for this work was removed from Legan. Choose another one.')
  const refusals: Array<[string, WorkAsk]> = [
    ['machine_revoked', { ...here(), computer: null }],
    ['machine_paused', here({ pausedAt: '2026-01-01T00:00:00.000Z', status: 'offline' })],
    ['machine_unsupported', here({ os: 'Windows 11' })],
    ['machine_offline', here({ status: 'offline' })],
    ['runner_outdated', here({ repos: null })],
    ['repo_missing', here({ repos: [] })],
    ['repo_missing', here({ repos: [{ ...REPO, problem: 'The folder is gone from this computer.' }] })],
    ['account_disconnected', { ...here(), account: null }],
    ['account_disconnected', here({}, { state: 'disconnected' })],
    ['account_expired', here({}, { state: 'expired' })],
    ['account_signed_out', here({}, { state: 'signed_out' })],
    ['account_changed', here({}, { state: 'changed' })],
    ['machine_offline', here({}, { state: 'unknown' })],
    ['agent_missing', here({ agents: [CODEX] })],
    ['agent_outdated', here({ agents: [{ ...CLAUDE, problem: 'outdated' }] })],
    ['agent_outdated', here({ agents: [{ ...CLAUDE, version: '2.1.340' }] })],
    ['account_signed_out', here({ agents: [{ ...CLAUDE, problem: 'signed_out' }] })],
    ['account_signed_out', here({}, { agent: 'codex', method: 'own_provider' })],
    ['sandbox_unavailable', here({ agents: [{ ...CODEX, problem: 'sandbox' }] }, { agent: 'codex' })],
    ['account_folder', here({ agents: [{ ...CLAUDE, problem: 'own_folder' }, CODEX] })],
    ['computer_folder', here({ agents: [{ ...CLAUDE, problem: 'legan_folder' }] })],
    ['computer_folder', here({ agents: [CLAUDE, { ...CODEX, problem: 'system_folder' }] })],
    ['machine_offline', here({ status: 'offline', agents: [{ ...CLAUDE, problem: 'legan_folder' }] })],
  ]
  assert.equal(workAvailability(here({ agents: [{ ...CLAUDE, settings: 'too_wide' }] })).block, null, 'a build does not load the settings that stop chats')
  for (const [expected, ask] of refusals) {
    const { block } = workAvailability(ask)
    assert.equal(block?.reason, expected)
    assert.match(block?.text ?? '', /\.$/)
  }
})

test('a Codex build on another computer’s account waits for the Legan there, and no other build does', () => {
  const build = (used: string): WorkSpec => ({ action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'x', repository: REPO.key, branch: 'legan/wo-1', from: null, account: used, proxy: null })
  const checks: WorkSpec = { action: 'checks', repository: REPO.key, commit: null } as WorkSpec
  const old = oneBefore(LENDS_CODEX_FROM)
  const desk = computer({ name: 'Desk', runnerVersion: '9.0.0' })
  const lender = computer({ name: 'Studio', runnerVersion: old, proxy: PROXY })
  const signIns = [
    { id: 'codex-there', agent: 'codex' as const, machine: lender.id as MachineId }, { id: 'claude-there', agent: 'claude' as const, machine: lender.id as MachineId },
    { id: 'codex-here', agent: 'codex' as const, machine: desk.id as MachineId }, { id: 'codex-gone', agent: 'codex' as const, machine: newId('mach') },
  ]
  const waitsFor = (used: string, changes: Partial<Computer> = {}, work = build(used)) => tooOldFor(desk, work, [desk, { ...lender, ...changes }], signIns)
  const rows: Array<[string, string, Partial<Computer>, string | null]> = [
    ['Codex on another computer', 'codex-there', {}, 'Studio'],
    ['the same once it has updated', 'codex-there', { runnerVersion: LENDS_CODEX_FROM }, null],
    ['no version', 'codex-there', { runnerVersion: null }, 'Studio'],
    ['a version nobody can read', 'codex-there', { runnerVersion: 'newest' }, 'Studio'],
    ['a computer that is asleep', 'codex-there', { status: 'offline' }, null],
    ['Claude Code on another computer', 'claude-there', {}, null],
    ['Codex on its own computer', 'codex-here', {}, null],
    ['a hub', 'codex/hub/1', {}, null],
    ['an address', 'src_1', {}, null],
    ['an account whose computer was removed', 'codex-gone', {}, null],
  ]
  for (const [which, used, changes, expected] of rows) assert.equal(waitsFor(used, changes)?.name ?? null, expected, which)
  assert.deepEqual(waitsFor('codex-there'), { name: 'Studio', lends: 'codex' })
  assert.deepEqual(tooOldFor({ ...desk, runnerVersion: oneBefore(CHECKS_BUILDS_FROM), repos: [{ ...REPO, checks: [{ name: 'Links', command: 'npm run links', online: true }] }] }, build('codex-there'), [desk, lender], signIns), { name: 'Desk', lends: null }, 'the computer that builds comes first')
  assert.equal(waitsFor('codex-there', {}, checks), null, 'checks')
  const before = { ...desk, runnerVersion: old }
  assert.equal(tooOldFor(before, build('codex-here'), [before, lender], signIns), null, 'its own Codex on an older Legan')

  const ask = (agent: AgentAccount['agent'], changes: Partial<Computer> = {}): WorkAsk => ({ computer: desk, repository: REPO.key, account: account(lender.id, { agent }), accountComputer: { ...lender, ...changes } })
  assert.equal(reason(ask('codex')), 'runner_outdated')
  assert.deepEqual(workAvailability(ask('codex')).block, { reason: 'runner_outdated', about: 'account', text: 'Legan on Studio is too old to lend its Codex account to a build. It updates itself when it is idle, or you can update it there.' })
  assert.equal(reason(ask('codex', { status: 'offline' })), 'machine_offline')
  for (const fine of [ask('claude'), ask('codex', { runnerVersion: LENDS_CODEX_FROM })]) assert.equal(reason(fine), null)
})

test('a wrong folder of one program stops only that program, and names the computer it is on', () => {
  const wide = { runnerVersion: '9.0.0', agents: [{ ...CLAUDE, problem: 'own_folder' }, CODEX] }
  assert.equal(reason(here(wide, { agent: 'codex' })), null)
  assert.equal(checksBlock(computer(wide), REPO.key), null)
  assert.equal(checksBlock(computer({ agents: [{ ...CLAUDE, problem: 'legan_folder' }] }), REPO.key)?.reason, 'computer_folder')
  for (const [problem, wanted] of [['own_folder', 'account_folder'], ['system_folder', 'computer_folder']]) {
    const desk = computer({ name: 'Desk', proxy: PROXY, agents: [{ ...CLAUDE, problem: problem! }] })
    const { block } = workAvailability({ computer: computer(), repository: REPO.key, account: account(desk.id), accountComputer: desk })
    assert.deepEqual([block?.reason, block?.about], [wanted, 'account'])
    assert.match(block?.text ?? '', /on Desk .*Settings, Computers says which folder to change\.$/)
  }
})

test('with Legan’s folder in a place that Codex always reads, Codex is refused and Claude Code and the checks go on', () => {
  const desk = { runnerVersion: '9.0.0', agents: [CLAUDE, { ...CODEX, problem: 'codex_folder' }] }
  const { block } = workAvailability(here(desk, { agent: 'codex' }))
  assert.deepEqual([block?.reason, block?.about], ['computer_folder', 'account'])
  assert.match(block?.text ?? '', /Use Claude Code, or give Legan another folder\. Settings, Computers says how\.$/)
  assert.equal(reason(here(desk)), null)
  assert.equal(checksBlock(computer(desk), REPO.key), null)
})

const onVersion = (version: string) => reason(here({ agents: [{ ...CLAUDE, version }] }))

test('the oldest Claude Code that may build is accepted, and the one before it is not', () => {
  assert.deepEqual([onVersion('2.1.341'), onVersion('2.1.340')], [null, 'agent_outdated'])
  assert.deepEqual([onVersion('2.1.342-beta.1'), onVersion('2.1.340-beta.1')], [null, 'agent_outdated'], 'a test version counts by its numbers')
})

test('a computer that cannot run commands still builds with Claude Code and says so, never with Codex, and an unknown is said as unknown', () => {
  const edits = workAvailability(here({ commands: false }))
  assert.equal(edits.block, null)
  assert.match(edits.warning ?? '', /only edits files and your checks will show as not run/)
  assert.equal(reason(here({ commands: false }, { agent: 'codex' })), 'sandbox_unavailable')
  assert.match(workAvailability(here({ commands: null })).warning ?? '', /doesn’t know yet/)
})

test('an account on another computer needs that computer to be ready and to take builds', () => {
  const build = computer({ agents: [] })
  const across = (changes: Partial<Computer>): WorkAsk => {
    const desk = computer({ name: 'Desk', repos: [], ...changes })
    return { computer: build, repository: REPO.key, account: account(desk.id), accountComputer: desk }
  }
  assert.equal(reason(across({ proxy: PROXY })), null)
  assert.equal(reason(across({})), 'proxy_off')
  assert.equal(reason(across({ proxy: PROXY, status: 'offline' })), 'machine_offline')
  assert.equal(reason(across({ proxy: PROXY, pausedAt: '2026-01-01T00:00:00.000Z' })), 'machine_paused')
  assert.match(workAvailability(across({ proxy: PROXY, status: 'offline' })).block?.text ?? '', /^Desk is offline/)
})

const checked = { ...REPO, checks: [{ name: 'Links', command: 'npm run links' }] }
const desk = computer({ name: 'Desk', proxy: PROXY, runnerVersion: LENDS_CODEX_FROM })
const lent = (changes: Partial<Computer> = {}, lender = desk) => workAvailability({
  computer: computer({ repos: [checked], ...changes }), repository: REPO.key, account: account(lender.id), accountComputer: lender,
})
const edits = 'With the account on Desk, Claude Code can edit files but can’t run commands.'

test('a build with Claude Code on another computer names where checks run', () => {
  assert.deepEqual(lent(), { block: null, warning: `${edits} Legan still runs your checks on Studio.` })
})

test('a build with no checks describes only what Claude Code can do', () => {
  assert.equal(lent({ repos: [{ ...checked, key: 'other' }, REPO] }, { ...desk, commands: false }).warning, edits)
  assert.equal(lent({ repos: [REPO] }).warning, edits)
})

test('the build computer reports whether it can run checks', () => {
  assert.equal(lent({ commands: false }).warning, 'Studio can’t run commands, so your checks will show as not run.')
  assert.equal(lent({ commands: null }).warning, `${edits} Legan doesn’t know yet whether Studio can run your checks.`)
})

test('local accounts, hubs and Codex keep the usual build status', () => {
  const studio = computer({ repos: [checked], runnerVersion: '9.0.0' })
  const local = account(studio.id)
  const codex = account(desk.id, { id: 'other', agent: 'codex' })
  const targets = workTargets([studio, desk], [local, codex], REPO.key, [{
    source: 'hub', own: 'key', agent: 'claude', label: 'Hub', machine: studio.id, machineName: studio.name, owner: studio.owner, state: 'ready', on: true, shares: true, hub: desk.name,
  }])
  for (const id of [local.id, codex.id, 'hub']) assert.deepEqual(targets.computers[0]?.accounts[id], { block: null, warning: null })
})

test('a target is read live under a lock: it follows pause, disconnect and removal, and nobody can aim at another person’s computer or account', async () => {
  let handle: MachinesHandle | undefined
  let records: WorkspaceHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      records = use(workspace)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  closers.push(() => platform.close())
  if (!handle || !records) throw new Error('machines did not start')
  const [computers, workspaceRecords] = [handle, records]
  setPollHold(platform, 0)
  const owner = await testSignIn(app, platform)
  const stranger = await testSignIn(app, platform)
  const post = (path: string, body: unknown, token?: string) =>
    app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const connect = async (accountId: AccountId, name: string) => {
    const { code } = await computers.createPairingCode(accountId)
    const { token, machineId } = (await (await post('/api/runner/pair', { code, name, os: 'Ubuntu 24.04' })).json()) as { token: string; machineId: MachineId }
    await post('/api/runner/poll', { agents: [CLAUDE], running: [], repos: [REPO], commands: true }, token)
    return machineId
  }
  let writes = 0
  const save = async (accountId: AccountId, machine: string, state: AgentAccount['state']) => {
    const { id, ...data } = account(machine, { state })
    await workspaceRecords.mutate(accountId, 'server:machines', [{ mutationId: `machines:probe-${writes++}`, person: accountId, collection: 'agentAccounts', id, op: 'put', data }])
  }
  const machine = await connect(owner.accountId, 'Studio')
  await connect(stranger.accountId, 'Theirs')
  await save(owner.accountId, machine, 'ready')
  const aim = (accountId: AccountId): Promise<TargetAnswer> =>
    platform.db.tx(tx => computers.target(tx, accountId, accountId, { machine, account: 'account-1', repository: REPO.key, model: 'haiku' }))
  const why = async (accountId: AccountId) => {
    const answer = await aim(accountId)
    return answer.target ? null : answer.block.reason
  }

  assert.deepEqual(await aim(owner.accountId), {
    target: { machine, machineName: 'Studio', account: 'account-1', accountLabel: 'a…n@example.com', accountMachine: machine, accountMachineName: 'Studio', agent: 'claude', model: 'haiku' },
    warning: null,
  })
  assert.equal(await why(stranger.accountId), 'machine_revoked')
  await save(stranger.accountId, machine, 'ready')
  assert.equal(await why(stranger.accountId), 'machine_revoked')

  const targets = async (who: { headers: Record<string, string> }) => (await (await app.request(`/api/machines/targets?repository=${REPO.key}`, { headers: who.headers })).json()) as WorkTargets
  const ready = { block: null, warning: null }
  const own = await targets(owner)
  assert.deepEqual([own.repository, own.computers.map(({ id, block, warning }) => ({ id, block, warning }))], [REPO.key, [{ id: machine, ...ready }]])
  assert.deepEqual([own.computers[0]?.accounts['account-1'], own.accounts['account-1']], [ready, ready])
  const theirs = await targets(stranger)
  assert.deepEqual([theirs.computers.length, theirs.computers[0]?.id === machine, 'account-1' in (theirs.computers[0]?.accounts ?? {}), 'account-1' in theirs.accounts], [1, false, false, false])
  assert.equal((await app.request('/api/machines/targets')).status, 401)

  await save(owner.accountId, machine, 'disconnected')
  assert.equal(await why(owner.accountId), 'account_disconnected')
  await save(owner.accountId, machine, 'ready')
  await computers.setPaused(owner.accountId, machine, true)
  assert.equal(await why(owner.accountId), 'machine_paused')
  await computers.setPaused(owner.accountId, machine, false)
  platform.clock.advance(45_000)
  assert.equal(await why(owner.accountId), 'machine_offline')
  await computers.revoke(owner.accountId, machine)
  assert.equal(await why(owner.accountId), 'machine_revoked')

  const other = await connect(owner.accountId, 'Desk')
  await platform.db.tx(async tx => {
    await computers.target(tx, owner.accountId, owner.accountId, { machine: other, account: 'none', repository: REPO.key, model: null })
    const paused = computers.setPaused(owner.accountId, other, true)
    assert.equal(await Promise.race([paused.then(() => 'paused'), new Promise(resolve => setTimeout(() => resolve('waiting'), 100))]), 'waiting')
  })
})

const COMMAND = 'The computer’s page in Legan shows the command for the update.'
const waiting: Partial<Computer> = { runnerVersion: '0.2.16', updateAvailable: true, notTaken: { version: LATEST_RUNNER_VERSION, why: 'needs_command' }, updateCommand: 'curl -fsSL https://legan.app/install.sh | bash' }

test('a computer whose update needs a command says so wherever its Legan is too old, and any other says what it said', () => {
  const online = [{ ...REPO, checks: [{ name: 'Links', command: 'npm run links', online: true }] }]
  const other = computer({ name: 'Desk', runnerVersion: LENDS_CODEX_FROM })
  const places = [{ source: 'claude/hub/one', machine: 'studio', state: 'runner_outdated', agent: 'claude', hub: 'Desk' }] as unknown as Parameters<typeof hubTargetFor>[2]
  const rows: [string, (changes: Partial<Computer>) => string | undefined, string, string][] = [
    ['no builds', changes => workAvailability(here({ ...changes, repos: null })).block?.text, 'Studio has an older Legan that can’t build yet.', 'It updates by itself when no Legan work runs on it. Its page says if you can update it now.'],
    ['an online check', changes => workAvailability(here({ ...changes, repos: online })).block?.text, 'Legan on Studio is too old to build a repository with an online check.', 'It updates itself when it is idle, or you can update it there.'],
    ['a lent account', changes => workAvailability({ computer: other, repository: REPO.key, account: account('studio', { agent: 'codex' }), accountComputer: computer({ ...changes, proxy: PROXY }) }).block?.text, 'Legan on Studio is too old to lend its Codex account to a build.', 'It updates itself when it is idle, or you can update it there.'],
    ['its checks', changes => checksBlock(computer(changes), REPO.key, true)?.text, 'Legan on Studio is too old to run these checks.', 'It updates itself when it is idle, so try again later.'],
    ['trying the checks', changes => checksBlock(computer(changes), REPO.key)?.text, 'Legan on Studio is too old to try the checks.', 'It updates itself when it is idle, so try again later.'],
    ['a hub', changes => {
      const answer = hubTargetFor({ machine: 'studio', account: 'claude/hub/one', repository: REPO.key, model: null }, [computer({ ...changes, id: 'studio' as Computer['id'] })], places, null)
      return 'block' in answer ? answer.block.text : undefined
    }, 'Legan on Studio is too old to use a hub with Claude Code.', 'It updates itself when it is idle.'],
  ]
  for (const [name, says, first, today] of rows) {
    assert.equal(says(waiting), `${first} ${COMMAND}${today.endsWith('try again later.') ? ' Run it on that computer, then try again.' : ''}`, name)
    for (const changes of [{}, { ...waiting, notTaken: undefined }, { ...waiting, updateCommand: undefined }, { ...waiting, notTaken: { version: LATEST_RUNNER_VERSION, why: 'went_back' as const } }]) {
      assert.equal(says({ runnerVersion: '0.2.16', ...changes }), `${first} ${today}`, name)
    }
  }
})

test('the computer list reports the same resolution cutoff as the runner claim', () => {
  const computers = ['0.2.268', LATEST_RUNNER_VERSION].map(runnerVersion => computer({ runnerVersion }))
  const targets = workTargets(computers, [], REPO.key)
  assert.deepEqual(targets.computers.map(item => [item.block, item.resolveBlock?.reason]), [[null, 'runner_outdated'], [null, undefined]])
})
