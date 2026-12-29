import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AiSource, Computer, Hub } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { chosenComputer } from '../../lib/agent/computer.ts'
import { computerLine, checkWords, computerMark, givenName, problemsFirst, notTakenWords, repositoryName, updateWords } from './computerFacts.ts'
import { sandboxSteps } from '../../lib/agent/fixes.ts'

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
  const words = (why: 'went_back' | 'not_started') => Object.values(notTakenWords({ runnerVersion: '0.2.170', notTaken: { version: '0.2.171', why } })!)
  assert.deepEqual(words('went_back'), ['Back on an earlier version', 'Runner 0.2.171 didn’t stay running here, so this computer went back to 0.2.170.'])
  assert.deepEqual(words('not_started'), ['The new version didn’t start', 'Runner 0.2.171 didn’t start when this computer tried it, so it stays on 0.2.170.'])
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
