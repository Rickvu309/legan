import assert from 'node:assert/strict'
import { whenAble } from '../../lib/testing/whenAble.test.ts'
import * as facts from './computerFacts.ts'
import { test } from 'node:test'
import type { AgentAccount, AiSource, Computer, Hub } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { sourcesOf } from '../../lib/accounts/accountStates.ts'
import { chosenComputer } from '../../lib/agent/computer.ts'
import { agentsShown, computerLine, firstShowing, folderWords, unusedSignIn, checkWords, computerMark, connectedAgain, givenName, problemsFirst, notTakenWords, problemState, repositoryName, seenLine, unreadyState, updateWords } from './computerFacts.ts'
import { givenAgents } from './givenAgents.ts'
import { sandboxSteps } from '../../lib/agent/fixes.ts'
import { recentText } from '../../lib/when.ts'

const claude = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }
const codex = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }
const repo = (key: string, problem?: string) => ({ key, name: key.split('/').at(-1)!, defaultBranch: 'main', host: 'github' as const, checks: [], ...(problem && { problem }) })
const mac: Computer = {
  id: 'mach_a', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: '2027-01-15T09:12:00.000Z', pausedAt: null,
  agents: [claude, codex], repos: [repo('github.com/kestrel/client-portal')], commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
}
const account = { id: 'acc_a', machine: 'mach_a', agent: 'claude', method: 'oauth', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null } satisfies AgentAccount
const line = (changes: Partial<Computer>, builds = true, accounts: AgentAccount[] = []) => computerLine({ ...mac, ...changes }, { seen: '2 days ago', builds, accounts })

test('with builds on, the line says what a work order needs', () => {
  assert.equal(line({}, true, [account]), 'macOS 16.2, 1 repository, 1 account connected')
  assert.equal(line({ repos: [] }), 'macOS 16.2, no repositories yet, no account connected')
  assert.equal(line({ commands: false }), 'macOS 16.2, 1 repository, no account connected, can’t run commands')
  assert.equal(line({ repos: null }), 'macOS 16.2, needs a Legan update before it can build')
})

test('a computer that may be an earlier one asks first, whatever else holds', () => {
  const sameAs = { id: 'mach_b', lastSeenAt: '2027-01-14T09:12:00.000Z', holds: true, hub: false }
  for (const more of [{}, { status: 'offline' as const }, { pausedAt: '2027-01-15T09:12:00.000Z' }]) assert.equal(line({ sameAs, ...more }), 'Is this the same computer?')
})

test('with builds off, the line never mentions repositories or work orders', () => {
  assert.equal(line({}, false, [account]), 'macOS 16.2, Claude Code and Codex ready')
  assert.equal(line({ os: 'Ubuntu 24.04', agents: [claude, { ...codex, problem: 'signed_out' }] }, false), 'Ubuntu 24.04, Claude Code ready, Codex not signed in')
  for (const problem of ['own_folder', 'legan_folder', 'system_folder', 'codex_folder']) assert.equal(line({ os: 'Ubuntu 24.04', agents: [claude, { ...codex, problem }] }, false), 'Ubuntu 24.04, Claude Code ready, Codex wrong folder')
})

test('a Windows computer says that no work starts on it, with builds on or off, and has no green mark', () => {
  for (const builds of [true, false]) assert.equal(line({ os: 'Windows 11' }, builds, [account]), 'Windows 11. Legan doesn’t start work on Windows yet.')
  assert.equal(line({ os: 'Windows 11', status: 'offline' }), 'Last seen 2 days ago. Wake it, or start Legan on it again.')
  const { tone, label } = computerMark({ ...mac, os: 'Windows 11' }, [])
  assert.deepEqual([tone, label], ['neutral', 'Online'])
})

test('new work goes to the computer the person chose, and otherwise to one that is online and not Windows', () => {
  const pc = { ...mac, id: 'mach_pc', os: 'Windows 11' }
  const linux = { ...mac, id: 'mach_linux', os: 'Ubuntu 24.04' }
  const pick = (machine: string | undefined, list: Computer[]) => chosenComputer(machine ? { machine } : null, list)?.id ?? null
  assert.equal(pick(undefined, [pc, mac, linux]), 'mach_a')
  assert.equal(pick(undefined, [pc, { ...mac, status: 'offline' }, linux]), 'mach_linux')
  assert.equal(pick('mach_pc', [pc, mac]), 'mach_pc')
  assert.equal(pick(undefined, [pc, { ...mac, status: 'offline' }]), 'mach_pc')
  assert.equal(pick(undefined, [{ ...pc, status: 'offline' }, { ...mac, status: 'offline' }]), 'mach_pc')
  assert.equal(pick(undefined, []), null)
})

test('an account on another computer, or one that is signed out, is not counted', () => {
  assert.equal(line({}, true, [{ ...account, machine: 'mach_b' }, { ...account, state: 'expired' }]), 'macOS 16.2, 1 repository, no account connected')
})

test('an offline computer shows when it was seen and none of its details', () => {
  const offline = { status: 'offline' } as const
  assert.equal(line(offline), 'Last seen 2 days ago. Wake it, or start Legan on it again.')
  assert.equal(line({ ...offline, pausedAt: mac.lastSeenAt }), 'Paused. Last seen 2 days ago.')
  assert.equal(line({ ...offline, lastSeenAt: null }), 'Not connected yet')
})

const fiveMinutes = new Date(Date.now() - 5 * 60_000).toISOString()
const beside = (changes: Partial<Computer>) => {
  const computer = { ...mac, lastSeenAt: fiveMinutes, ...changes }
  return [seenLine(computer, { seen: recentText(computer.lastSeenAt) ?? '', list: [] }), computerMark(computer, []).label]
}
const away = { status: 'offline', lastSeenAt: new Date(Date.now() - 62 * 60_000).toISOString() } as const
const signedOut = { agents: [{ ...claude, problem: 'signed_out' }, { ...codex, problem: 'signed_out' }] }

test('an online computer never says when it was last seen, and says that it is online only where its state says something else', () => {
  assert.deepEqual(beside({}), ['', 'Online'])
  assert.deepEqual(beside({ lastSeenAt: null }), ['', 'Online'])
  assert.deepEqual(beside({ os: 'Windows 11' }), ['Legan doesn’t start work on Windows yet.', 'Online'])
  assert.deepEqual(beside(signedOut), ['Online.', 'Not ready'])
  assert.deepEqual(beside({ ...signedOut, os: 'Windows 11' }), ['Online. Legan doesn’t start work on Windows yet.', 'Not ready'])
  assert.deepEqual(beside({ pausedAt: fiveMinutes }), ['Online. Paused for new work.', 'Paused'])
})

test('a computer that isn’t online says when it was last seen, or that it never connected', () => {
  assert.deepEqual(beside(away), ['Last seen 1 hour ago.', 'Offline'])
  assert.deepEqual(beside({ ...away, pausedAt: fiveMinutes }), ['Last seen 1 hour ago. Paused for new work.', 'Offline'])
  assert.deepEqual(beside({ ...away, os: 'Windows 11' }), ['Last seen 1 hour ago. Legan doesn’t start work on Windows yet.', 'Offline'])
  assert.deepEqual(beside({ ...away, lastSeenAt: null }), ['Not connected yet.', 'Offline'])
})

test('a computer that may be an earlier one asks about that beside its state, online or not', () => {
  const sameAs = { id: 'mach_b', lastSeenAt: fiveMinutes, holds: true, hub: false }
  for (const more of [{}, away, { pausedAt: fiveMinutes }]) assert.equal(beside({ sameAs, ...more })[0], 'Is this the same computer?')
})

test('only a computer that can take work now has the green mark', () => {
  const mark = (changes: Partial<Computer>) => { const { tone, label } = computerMark({ ...mac, ...changes }, []); return `${tone} ${label}` }
  assert.equal(mark({}), 'review Online')
  assert.equal(mark({ pausedAt: mac.lastSeenAt }), 'neutral Paused')
  assert.equal(mark({ status: 'offline', pausedAt: mac.lastSeenAt }), 'neutral Offline')
  assert.equal(mark({ agents: [{ ...codex, problem: 'signed_out' }] }), 'pending Not ready')
  assert.equal(line({ agents: [{ ...codex, problem: 'signed_out' }] }), 'macOS 16.2, Claude Code not installed, Codex not signed in')
})

test('a computer nobody signed in on is online when a hub or an address can take work there, and never otherwise', () => {
  const out = { ...claude, problem: 'signed_out' }
  const hub: Hub = { id: 'h', machine: 'mach_hub', on: true, address: '', version: null, accounts: [{ id: 'k', label: 'Key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'j', machine: 'mach_a', name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }] }
  const address: AiSource = { id: 'asrc_a', machine: 'mach_a', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: null, source: 'asrc_a/1', state: 'ready' }
  const mark = (own: { hubs?: Hub[]; aiSources?: AiSource[] }, changes: Partial<Computer> = {}) => {
    const here = { ...mac, agents: [out], ...changes }
    const { tone, label } = computerMark(here, accountsOf({ computers: [here, { ...mac, id: 'mach_hub', name: 'Hub' }], ...own }))
    return `${tone} ${label}`
  }
  for (const own of [{ hubs: [hub] }, { aiSources: [address] }]) {
    assert.equal(mark(own), 'review Online')
    assert.equal(mark(own, { pausedAt: mac.lastSeenAt }), 'neutral Paused')
    assert.equal(mark(own, { os: 'Windows 11' }), 'pending Not ready')
    for (const problem of ['outdated', 'sandbox', 'brand_new']) assert.equal(mark(own, { agents: [{ ...claude, problem }] }), 'pending Not ready')
    assert.equal(mark(own, { agents: [] }), 'pending Not ready')
  }
  assert.equal(mark({ hubs: [{ ...hub, on: false }] }), 'pending Not ready')
  assert.equal(mark({ hubs: [{ ...hub, callers: [] }] }), 'pending Not ready')
  assert.equal(mark({ aiSources: [{ ...address, state: 'off' }] }), 'pending Not ready')
})

test('a computer that holds a ready hub and can take no work itself is online without the green mark', () => {
  const out = { ...claude, problem: 'signed_out' }
  const user: Computer = { ...mac, id: 'mach_user', name: 'Laptop', agents: [out] }
  const hub: Hub = { id: 'h', machine: 'mach_a', on: true, address: '', version: null, accounts: [{ id: 'k', label: 'Key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'j', machine: 'mach_user', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null }] }
  const mark = ({ on = hub, holder = {}, uses = {} }: { on?: Hub; holder?: Partial<Computer>; uses?: Partial<Computer> }) => {
    const here = { ...mac, agents: [out], ...holder }
    const { tone, label } = computerMark(here, accountsOf({ computers: [here, { ...user, ...uses }], hubs: [on] }))
    return `${tone} ${label}`
  }
  assert.equal(mark({}), 'neutral Online')
  assert.equal(mark({ holder: { agents: [] } }), 'neutral Online')
  assert.equal(mark({ holder: { agents: [claude] } }), 'review Online')
  for (const problem of ['outdated', 'sandbox', 'brand_new', 'constructor']) {
    assert.equal(mark({ holder: { agents: [{ ...claude, problem }] } }), 'pending Not ready')
    assert.equal(mark({ holder: { agents: [out, { ...codex, problem }] } }), 'pending Not ready')
  }
  for (const problem of ['own_folder', 'legan_folder', 'system_folder', 'codex_folder']) assert.equal(mark({ holder: { agents: [out, { ...codex, problem }] } }), 'pending Not ready', problem)
  assert.equal(mark({ holder: { status: 'offline' } }), 'neutral Offline')
  assert.equal(mark({ holder: { pausedAt: mac.lastSeenAt } }), 'neutral Paused')
  assert.equal(mark({ on: { ...hub, on: false } }), 'pending Not ready')
  assert.equal(mark({ on: { ...hub, callers: [] } }), 'pending Not ready')
  assert.equal(mark({ uses: { status: 'offline' } }), 'pending Not ready')
  assert.equal(mark({ uses: { agents: [] } }), 'pending Not ready')
})

test('a repository is named by its address, and a name of its own is kept beside it', () => {
  assert.equal(repositoryName(repo('github.com/kestrel/client-portal')), 'kestrel/client-portal')
  assert.equal(repositoryName(repo('git.kestrel.example/tools/api')), 'git.kestrel.example/tools/api')
  assert.equal(givenName(repo('github.com/kestrel/client-portal')), null)
  assert.equal(givenName({ key: 'github.com/kestrel/client-portal', name: 'Cổng khách hàng' }), 'Cổng khách hàng')
})

test('a repository with a problem comes first and the rest keep their order', () => {
  assert.deepEqual(problemsFirst([repo('github.com/a/a'), repo('github.com/a/b'), repo('github.com/a/c', 'Gone.')]).map(r => r.key), ['github.com/a/c', 'github.com/a/a', 'github.com/a/b'])
})

test('a check that may use the internet says so', () => {
  assert.equal(checkWords([]), 'No checks yet, so a review shows none.')
  assert.equal(checkWords([{ name: 'npm test', command: 'npm test', online: false }, { name: 'npm run links', command: 'npm run links', online: true }]), 'Checks: npm test, npm run links (uses the internet)')
})

test('a problem Legan doesn’t know, or a word every object answers to, is said as not ready', () => {
  for (const problem of ['constructor', '__proto__', 'toString', 'brand_new']) {
    assert.equal(line({ agents: [{ ...codex, problem }] }), 'macOS 16.2, Claude Code not installed, Codex not ready')
    assert.equal(computerMark({ ...mac, agents: [{ ...codex, problem }] }, []).label, 'Not ready')
  }
})

test('a computer that doesn’t take a newer version names both and why, and any other computer says nothing about it', () => {
  const words = (why: NonNullable<Computer['notTaken']>['why']) => {
    const { title, says, next, brief } = notTakenWords({ runnerVersion: '0.2.170', notTaken: { version: '0.2.171', why } })!
    return [title, says, next, brief]
  }
  const alone = ['It takes the next version by itself when it’s online and no Legan work runs on it. You don’t need to do anything.', 'It takes the next version by itself. You don’t need to do anything.']
  assert.deepEqual(words('went_back'), ['Back on an earlier version', 'Runner 0.2.171 didn’t stay running here, so this computer went back to 0.2.170.', ...alone])
  assert.deepEqual(words('not_started'), ['The new version didn’t start', 'Runner 0.2.171 didn’t start when this computer tried it, so it stays on 0.2.170.', ...alone])
  assert.deepEqual(words('needs_command'), ['This update needs a command', 'Runner 0.2.171 comes with a newer Node.js, which this computer can’t install by itself.', 'To update, run this command on it while no Legan work runs there. Until then it goes on with 0.2.170.', 'To update, run this on it while no Legan work runs there:'])
  for (const computer of [{}, { runnerVersion: '0.2.170' }, { runnerVersion: null, notTaken: { version: '0.2.171', why: 'went_back' as const } }]) assert.equal(notTakenWords(computer), null)
})

test('an update names the command only when there is one, and a version this computer left or didn’t start names none', () => {
  const BY_ITSELF = 'It updates by itself when it’s online and no Legan work runs on it.'
  const updateCommand = 'curl -fsSL https://legan.app/install.sh | bash'
  assert.deepEqual(updateWords({ runnerVersion: '0.2.170', updateCommand }), {
    title: 'Update available',
    text: `This computer has runner 0.2.170. ${BY_ITSELF} To update now, run this command on it. Wait until no Legan work runs there, because the update stops that work. The computer keeps its settings.`,
  })
  assert.deepEqual(updateWords({ runnerVersion: null }), { title: 'Update available', text: BY_ITSELF })
  for (const why of ['went_back', 'not_started'] as const) assert.doesNotMatch(updateWords({ runnerVersion: '0.2.170', notTaken: { version: '0.2.171', why } }).text, /command|To update/)
  assert.match(updateWords({ runnerVersion: '0.2.170', notTaken: { version: '0.2.171', why: 'needs_command' }, updateCommand }).text, /run this command on it while no Legan work runs there\. Until then/)
})

test('a reason that this page doesn’t know, or a word every object answers to, reads like an update without a reason', () => {
  for (const why of ['made_up', 'constructor']) {
    const computer = { runnerVersion: '0.2.170', notTaken: { version: '0.2.171', why } } as unknown as Computer
    assert.equal(notTakenWords(computer), null)
    assert.deepEqual(updateWords(computer), { title: 'Update available', text: 'This computer has runner 0.2.170. It updates by itself when it’s online and no Legan work runs on it.' })
  }
})

test('the steps for the safety sandbox fit the system: Ubuntu gets both commands, Debian the first, any other only the names', () => {
  const steps = (os: string | null) => sandboxSteps({ os }).map(({ title, command }) => [title, command?.split('\n')[0]])
  const INSTALL = ['Install bubblewrap and socat', 'sudo apt install bubblewrap socat']
  assert.deepEqual(steps('Ubuntu 24.04.1 LTS'), [INSTALL, ['Allow bubblewrap in AppArmor', 'if [ -e /etc/apparmor.d/bwrap-userns-restrict ]; then']])
  assert.deepEqual(steps('Debian GNU/Linux 12 (bookworm)'), [INSTALL])
  for (const os of ['Fedora Linux 43 (Workstation Edition)', 'Arch Linux', 'Linux', '', null]) {
    assert.deepEqual(steps(os), [['Install bubblewrap and socat', undefined]], String(os))
    assert.match(sandboxSteps({ os })[0]!.text, /with your system’s package manager\.$/)
  }
})

test('a computer that another person’s hub lets in is online without the green mark, as work goes there only by choice', () => {
  const here = { ...mac, agents: [{ ...claude, problem: 'signed_out' }] }
  const mark = (state: 'answers' | 'silent' | 'refused') => {
    const { tone, label } = computerMark(here, accountsOf({ computers: [here], hubUses: [{ id: here.id, machine: here.id, mark: 'guest_1', name: 'Mira', state, limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }] }))
    return `${tone} ${label}`
  }
  assert.deepEqual([mark('answers'), mark('silent'), mark('refused')], ['neutral Online', 'pending Not ready', 'pending Not ready'])
})

test('the line of a computer that is signed out counts a program as ready where its own address works', () => {
  const out = { ...mac, agents: [{ ...claude, problem: 'signed_out' }, { ...codex, problem: 'signed_out' }] }
  const address: AiSource = { id: 'asrc_one', machine: mac.id, agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
  const says = (aiSources: AiSource[]) => computerLine(out, { seen: 'now', builds: true, list: accountsOf({ computers: [out], aiSources }) })
  assert.equal(says([address]), 'macOS 16.2, Claude Code ready, Codex not signed in')
  assert.equal(says([]), 'macOS 16.2, Claude Code not signed in, Codex not signed in')
})

test('Grok Build is in the line of a computer that has it, and a computer without it says nothing about it', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  assert.equal(line({ os: 'Ubuntu 24.04', agents: [claude, codex, grok] }, false), 'Ubuntu 24.04, Claude Code, Codex, and Grok Build ready')
  assert.equal(line({ os: 'Ubuntu 24.04', agents: [claude, codex, { ...grok, problem: 'signed_out' }] }, false), 'Ubuntu 24.04, Claude Code and Codex ready, Grok Build not signed in')
  assert.equal(line({ os: 'Ubuntu 24.04', agents: [claude, codex] }, false), 'Ubuntu 24.04, Claude Code and Codex ready')
  assert.equal(line({ os: 'Ubuntu 24.04', agents: [claude, codex, { ...grok, version: '', problem: 'missing' }] }, false), 'Ubuntu 24.04, Claude Code and Codex ready')
  assert.equal(line({ os: 'Ubuntu 24.04', agents: [claude, codex, { ...grok, problem: 'unchecked' }] }, false), 'Ubuntu 24.04, Claude Code and Codex ready, Grok Build not checked')
  assert.equal(line({ os: 'Ubuntu 24.04', agents: [claude] }, false), 'Ubuntu 24.04, Claude Code ready, Codex not installed')
})

test('which agents a computer’s page and its accounts show, and how loud a missing one is', () => {
  const grok = (problem?: string) => ({ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null, ...(problem && { problem }) })
  const rows = (...agents: Computer['agents']) => [givenAgents([{ agents }]), agentsShown({ agents })]
  assert.deepEqual(rows(), [['claude', 'codex'], ['claude', 'codex']])
  assert.deepEqual(rows(grok('missing')), [['claude', 'codex', 'grok'], ['claude', 'codex']])
  for (const problem of [undefined, 'unchecked', 'outdated', 'signed_out']) assert.deepEqual(rows(grok(problem)), [['claude', 'codex', 'grok'], ['claude', 'codex', 'grok']], problem)
  const linux = { os: 'Ubuntu 24.04' }
  assert.deepEqual(agentsShown({ os: 'Windows 11', agents: [grok()] }), ['claude', 'codex'])
  const said = (id: 'codex' | 'grok', problem: string, on: Partial<Computer> = {}) => { const { tone, state } = problemState({ ...mac, ...on }, id, problem); return `${tone}: ${state}` }
  assert.deepEqual(['missing', 'unchecked', 'outdated', 'signed_out'].map(problem => said('grok', problem, linux)), ['neutral: Not installed', 'neutral: Not checked', 'pending: Needs an update', 'pending: Not signed in'])
  assert.deepEqual([said('codex', 'missing'), said('codex', 'missing', { status: 'offline' })], ['pending: Not installed', 'neutral: Not installed'])
  assert.deepEqual([said('grok', 'missing', { os: 'Windows 11' }), said('codex', 'missing', { os: 'Windows 11' })], ['neutral: Linux only', 'pending: Not installed'])
})

test('the list of computers doesn’t call an agent ready whose sign-in can’t be used', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const key: AgentAccount = { id: 'k', machine: mac.id, agent: 'grok', method: 'api_key', plan: null, label: 'API key', state: 'unknown', connectedAt: null, checkedAt: null, expiresAt: null }
  const on = { os: 'Ubuntu 24.04', agents: [claude, codex, grok] }
  assert.equal(line(on, false, [key]), 'Ubuntu 24.04, Claude Code and Codex ready, Grok Build can’t be used')
  assert.equal(line(on, false, [{ ...key, machine: 'another' }]), 'Ubuntu 24.04, Claude Code, Codex, and Grok Build ready')
})

test('the mark of an agent whose sign-in can’t be used asks for a look, and a missing agent that a person has to choose stays quiet', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const unused = { state: 'Can’t be used' }
  assert.deepEqual(unreadyState({ ...mac, agents: [grok] }, 'grok', unused), { tone: 'pending', state: 'Can’t be used' })
  assert.deepEqual(unreadyState({ ...mac, agents: [{ ...grok, problem: 'outdated' }] }, 'grok', unused), { tone: 'pending', state: 'Needs an update' })
  assert.deepEqual(unreadyState(mac, 'grok', null), { tone: 'neutral', state: 'Not installed' })
})

test('a computer whose only agent has a sign-in that can’t be used is not ready, in its mark, its line and the check that both ask', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const key: AgentAccount = { id: 'k', machine: mac.id, agent: 'grok', method: 'api_key', plan: null, label: 'API key', state: 'unknown', connectedAt: null, checkedAt: null, expiresAt: null }
  const here = { ...mac, agents: [grok] }
  const mark = (accounts: AgentAccount[], agents = here.agents) => { const { tone, label } = computerMark({ ...here, agents }, [], accounts); return `${tone} ${label}` }
  assert.deepEqual([mark([key]), mark([{ ...key, method: 'grok.com' }])], ['pending Not ready', 'pending Not ready'])
  assert.deepEqual([mark([]), mark([{ ...key, method: 'grok.com', state: 'ready' }]), mark([{ ...key, machine: 'another' }]), mark([key], [claude, grok])], ['review Online', 'review Online', 'review Online', 'review Online'])
  assert.equal(line({ agents: [grok] }, true, [key]), 'macOS 16.2, Claude Code not installed, Codex not installed, Grok Build can’t be used')
  assert.equal(unusedSignIn(here, 'grok', [key])?.why, 'Legan uses Grok Build only with a grok.com account.')
  assert.equal(unusedSignIn(here, 'grok', [{ ...key, method: 'grok.com', state: 'ready' }]), null)
  assert.equal(unusedSignIn({ ...mac, agents: [claude] }, 'claude', [{ ...key, agent: 'claude' }]), null)
})

test('a line of builds counts only the accounts that can build', () => {
  const own = (id: string, agent: AgentAccount['agent']): AgentAccount => ({ ...account, id, machine: mac.id, agent })
  const says = (...accounts: AgentAccount[]) => line({ agents: [claude, codex], repos: [] }, true, accounts).split(', ').at(-1)
  assert.deepEqual([says(own('g', 'grok')), says(own('c', 'claude'), own('g', 'grok')), says(own('c', 'claude'), own('x', 'codex'))], ['no account connected', '1 account connected', '2 accounts connected'])
})

test('the line about an agent speaks of the first computer that has it', () => {
  const [first, second] = [{ ...mac, id: 'first', agents: [claude] }, { ...mac, id: 'second', agents: [claude, { id: 'grok', name: 'Grok Build', version: '1.0.99', model: null, problem: 'outdated' }] }]
  assert.deepEqual([firstShowing([first, second], 'grok')?.id, firstShowing([first, second], 'claude')?.id, firstShowing([first, second], 'codex')?.id, firstShowing([first], 'grok')], ['second', 'first', 'first', undefined])
})

test('advice about a folder names the setting of the program it is about, and there is none for a program without one', () => {
  assert.match(folderWords('claude', 'own_folder')!, /^CLAUDE_CONFIG_DIR on that computer is set to .* Claude Code’s own files\. .* none with Claude Code there\. Set it to a folder of its own, then restart Legan on that computer\.$/)
  assert.match(folderWords('codex', 'own_folder')!, /^CODEX_HOME on that computer is set to /)
  assert.match(folderWords('claude', 'system_folder')!, /^A folder setting on that computer \(CLAUDE_CONFIG_DIR, CODEX_HOME or LEGAN_HOME\) .* If it is CLAUDE_CONFIG_DIR or CODEX_HOME, set it /)
  assert.match(folderWords('grok', 'legan_folder')!, /^LEGAN_HOME on that computer/)
  assert.deepEqual([folderWords('grok', 'own_folder'), folderWords('grok', 'system_folder'), folderWords('claude', 'signed_out')], [null, null, null])
})

test('a Mac keeps a quiet Grok Build detail and leaves it out of the list and sign-in help', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const here = { ...mac, agents: [claude, codex, { ...grok, problem: 'not_on_mac' }] }
  const linux = { ...mac, id: 'linux', os: 'Ubuntu', agents: [grok] }
  const quiet = { tone: 'neutral', state: 'Linux only' }
  assert.deepEqual(problemState(here, 'grok', 'not_on_mac'), quiet)
  assert.deepEqual(unreadyState(here, 'grok', null), quiet)
  assert.equal(line(here, false), 'macOS 16.2, Claude Code and Codex ready')
  assert.equal(firstShowing([here], 'grok'), undefined)
  assert.equal(firstShowing([here, linux], 'grok'), linux)
})

test('the computer list names the computer whose Grok Build sign-in needs attention', () => {
  const here = { ...mac, name: 'Laptop', agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }
  const own: AgentAccount = { ...account, machine: here.id, agent: 'grok', method: 'grok.com', state: 'unknown' }
  for (const one of [own, Object.assign({}, own, { whose: 'other' })]) {
    assert.equal(unusedSignIn(here, 'grok', [one])?.why, 'Grok Build on Laptop doesn’t say which account it uses, so Legan can’t use it. Check the sign-in there.')
  }
  const why = (whose: NonNullable<AgentAccount['whose']>) => unusedSignIn(here, 'grok', [{ ...own, whose }])?.why
  assert.equal(why('team'), 'Grok Build on Laptop is signed in as a team or an organization. Legan doesn’t support that yet. Sign in there with your own account, or choose another agent.')
  assert.equal(why('unclear'), 'Legan can’t tell if Grok Build on Laptop is signed in with your own account, or as a team or an organization. Sign in there again with your own account, or choose another agent.')
})

test('adding a computer names the agents available to install', () => {
  whenAble('documents', () => facts.installAdvice(),
    'Legan works through Claude Code or Codex on a computer that stays on. Install either one, sign in, then run this command. Pair only your own computer login.',
    'Legan works through Claude Code or Codex, or Grok Build on Linux, on a computer that stays on. Install one, sign in, then run this command. Pair only your own computer login.')
})

const deskWith = (...agents: [string, string?][]): Computer => ({ ...mac, id: 'desk', name: 'Desk', os: 'Ubuntu 24.04', agents: agents.map(([id, problem]) => ({ id, name: id, version: '1.0.0', model: null, ...(problem && { problem }) })) })
const onDesk = (agent: string, state: string, method = agent === 'grok' ? 'grok.com' : 'claude.ai') => ({ ...account, id: `desk-${agent}`, machine: 'desk', agent, method, state, source: `${agent}/mark/one` }) as AgentAccount

test('sign-in commands stay folded while every agent of a computer is still being checked, and by hand all of them show', () => {
  const desk = deskWith(['claude', 'unchecked'], ['codex', 'missing'], ['grok', 'unchecked'])
  assert.equal(facts.commandsByItself(desk, []), null)
  assert.deepEqual(facts.commandsFor(desk, []), ['claude', 'grok'])
})

test('Claude Code signed out, and Grok Build signed out before and now unchecked: only the command for Claude Code opens by itself, and by hand both show', () => {
  const desk = deskWith(['claude', 'signed_out'], ['codex', 'missing'], ['grok', 'unchecked'])
  const accounts = [onDesk('claude', 'signed_out'), onDesk('grok', 'signed_out')]
  assert.equal(facts.asksSignIn(sourcesOf([desk], accounts)), true)
  assert.deepEqual(facts.commandsByItself(desk, accounts), ['claude'])
  assert.deepEqual(facts.commandsFor(desk, accounts), ['claude', 'grok'])
})

test('only an agent that is still being checked is left out of the commands that open by themselves', () => {
  for (const problem of [undefined, 'signed_out', 'expired', 'outdated', 'sandbox']) {
    const desk = deskWith(['claude', problem], ['codex', 'missing'])
    assert.deepEqual([facts.commandsByItself(desk, []), facts.commandsFor(desk, [])], [['claude'], ['claude']], problem)
  }
  const none = deskWith(['claude', 'missing'], ['codex', 'missing'])
  assert.deepEqual([facts.commandsByItself(none, []), facts.commandsFor(none, [])], [[], []])
  const key = [onDesk('claude', 'expired', 'api_key')]
  assert.deepEqual(facts.commandsFor(deskWith(['claude', 'signed_out'], ['codex', 'missing']), key), [])
})

test('an account asks for a sign-in while its agent is still being checked only if its sign-in had ended before', () => {
  const asks = (state: string, problem?: string, method?: string) => facts.asksSignIn(sourcesOf([deskWith(['claude', problem])], [onDesk('claude', state, method)]))
  for (const state of ['signed_out', 'expired']) assert.deepEqual([asks(state), asks(state, 'unchecked')], [true, true], state)
  for (const state of ['ready', 'disconnected', 'changed', 'unknown']) assert.deepEqual([asks(state), asks(state, 'unchecked')], [false, false], state)
  assert.deepEqual([asks('expired', undefined, 'api_key'), asks('expired', 'unchecked', 'api_key')], [false, false])
  assert.equal(facts.asksSignIn([]), true)
})

test('a computer that left the list was connected again only when one new entry has its name', () => {
  const entry = (id: string, name = 'Máy của Ánh') => ({ id, name }) as Computer
  const before = { name: 'Máy của Ánh', ids: new Set(['old', 'other']) }
  const again = (...list: Computer[]) => connectedAgain(before, list)?.id ?? null
  assert.equal(again(entry('other', 'Laptop'), entry('new')), 'new')
  assert.equal(again(entry('other', 'Laptop')), null)
  assert.equal(again(entry('other')), null)
  assert.equal(again(entry('new', 'Laptop')), null)
  assert.equal(again(entry('new'), entry('newer')), null)
  for (const form of ['NFC', 'NFD']) assert.equal(again(entry('new', 'Máy của Ánh'.normalize(form))), 'new', form)
})

test('a computer named as the same one while both were listed is the one that goes on', () => {
  const entry = (id: string, name = 'Studio') => ({ id, name }) as Computer
  const again = (next: string | null, ...list: Computer[]) => connectedAgain({ name: 'Studio', ids: new Set(['old', 'new']), next }, list)?.id ?? null
  assert.equal(again('new', entry('new')), 'new')
  assert.equal(again('new', entry('new'), entry('newer')), 'new')
  assert.equal(again('new', entry('newer')), 'newer')
  assert.equal(again(null, entry('new')), null)
})
