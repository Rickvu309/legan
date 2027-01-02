import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentAccount, AgentRun, AiSource, Computer, Hub, HubUse } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { headlineOf, type Headline } from './headline.ts'
import { jobsOn, runningNow } from './jobs.ts'

const wordsOf = ({ title, text }: Headline): string[] => [title, text]

const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS', status: 'online', lastSeenAt: null, runnerVersion: null, updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const STUDIO: Computer = { ...LAPTOP, id: 'studio', name: 'Studio', status: 'offline' }
const CLAUDE: AgentAccount = { id: 'a', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: null, label: '', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }
const CODEX: AgentAccount = { ...CLAUDE, id: 'b', agent: 'codex' }

test('the heading names the one thing that matters now', () => {
  const says = (computers: Computer[], accounts: AgentAccount[], running = 0) => wordsOf(headlineOf(computers, accounts, running, []))
  assert.equal(says([], [])[0], 'Add your first computer')
  assert.equal(says([STUDIO], [CLAUDE])[0], 'Studio is offline')
  assert.equal(says([STUDIO, { ...STUDIO, id: 'b' }], [])[0], 'All your computers are offline')
  assert.deepEqual(says([LAPTOP], []), ['Sign in on Laptop', 'Sign in to Claude Code or Codex there, and Legan can start.'])
  assert.deepEqual(says([LAPTOP, STUDIO], [CLAUDE, CODEX]), ['Ready for work', '1 of 2 computers are online. Claude Code and Codex are ready.'])
  assert.deepEqual(says([LAPTOP], [CLAUDE], 1), ['One job is running', 'Laptop is online. Claude Code is ready.'])
  assert.equal(says([LAPTOP], [CLAUDE, CODEX], 3)[0], '3 jobs are running')
  assert.deepEqual(says([LAPTOP], [{ ...CLAUDE, state: 'changed' }, CODEX], 1), ['New sign-in on Laptop', 'Claude Code is signed in with another account there. Choose if Legan may use it.'])
  assert.equal(says([{ ...LAPTOP, pausedAt: '2026-12-24T03:00:00.000Z' }], [CLAUDE])[0], 'Laptop is paused')
})

test('a Windows computer never counts as able to take work', () => {
  const PC: Computer = { ...LAPTOP, id: 'pc', name: 'Office PC', os: 'Windows 11' }
  const there = { ...CLAUDE, id: 'c', machine: 'pc' }
  assert.deepEqual(wordsOf(headlineOf([PC], [there], 0, [])), ['Legan can’t work on Windows yet', 'Add a Mac or a Linux computer.'])
  assert.equal(headlineOf([LAPTOP, PC], [there], 0, []).title, 'Sign in on Laptop')
  assert.equal(headlineOf([LAPTOP, PC], [{ ...there, state: 'changed' }, CODEX], 0, []).text, 'Both computers are online. Codex is ready.')
})

test('the heading never advises a sign-in that would not help', () => {
  const old: Computer = { ...LAPTOP, updateAvailable: true }
  assert.deepEqual(wordsOf(headlineOf([old], [], 0, [])), ['Legan on Laptop is out of date', 'It updates by itself when it isn’t working, then your accounts show here.'])
  const needs: Computer = { ...old, id: 'c', runnerVersion: '0.2.170', notTaken: { version: '0.2.171', why: 'needs_command' }, updateCommand: 'update' }
  const text = (...computers: Computer[]) => headlineOf(computers, [], 0, []).text
  assert.equal(headlineOf([needs], [], 0, []).title, 'Legan on Laptop is out of date')
  assert.equal(headlineOf([old, needs], [], 0, []).title, 'Legan is out of date on your computers')
  assert.equal(text(needs), 'The computer’s page shows the command for the update. Run it on that computer, then your accounts show here.')
  for (const several of [[needs, { ...needs, id: 'd' }], [needs, old], [old, needs]]) assert.equal(text(...several), 'Each computer’s page says how it updates. After the update, your accounts show here.')
  assert.equal(text(old, { ...old, id: 'd' }), 'It updates by itself when it isn’t working, then your accounts show here.')
  assert.equal(headlineOf([old], [{ ...CLAUDE, state: 'signed_out' }], 0, []).title, 'Sign in on Laptop')
  assert.equal(headlineOf([old, { ...LAPTOP, id: 'b', name: 'Desktop' }], [], 0, []).title, 'Sign in on Desktop')
  assert.deepEqual(wordsOf(headlineOf([LAPTOP], [{ ...CLAUDE, method: 'api_key', state: 'expired' }], 0, [])), ['Your Claude Code key has expired', 'Replace the key or token on Laptop. Legan never asks for it here.'])
  assert.equal(headlineOf([LAPTOP], [{ ...CLAUDE, state: 'expired' }], 0, []).title, 'Sign in on Laptop')
})

test('an account the person disconnected takes the heading only when no other AI can work', () => {
  const off: AgentAccount = { ...CODEX, state: 'disconnected' }
  assert.equal(headlineOf([LAPTOP], [CLAUDE, off], 0, []).title, 'Ready for work')
  assert.equal(headlineOf([LAPTOP], [off], 0, []).title, 'Codex is disconnected')
})

const out = (computer: Computer): Computer => ({ ...computer, agents: computer.agents.map(agent => ({ ...agent, problem: 'signed_out' })) })
const HOME: Computer = { ...LAPTOP, id: 'studio', name: 'Studio' }
const HUB: Hub = { id: 'studio', machine: 'studio', on: true, address: '', version: null, accounts: [{ id: 'k', label: 'Key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'j', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null }] }
const GATEWAY: AiSource = { id: 'asrc_a', machine: 'laptop', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: null, source: 'asrc_a/1', state: 'ready' }
const saysWith = (own: { hubs?: Hub[]; hubUses?: HubUse[]; aiSources?: AiSource[] }, computers = [out(LAPTOP), out(HOME)], agentAccounts: AgentAccount[] = [], running = 0) =>
  wordsOf(headlineOf(computers, agentAccounts, running, accountsOf({ computers, agentAccounts, ...own })))
const SIGN_IN = ['Sign in on a computer', 'Sign in to Claude Code or Codex there, and Legan can start.']

test('a person with only a hub is ready for work, and Codex is never named for it', () => {
  assert.deepEqual(saysWith({ hubs: [HUB] }), ['Ready for work', 'Both computers are online. The hub on Studio is ready.'])
  assert.deepEqual(saysWith({ hubs: [HUB] }, undefined, [], 1), ['One job is running', 'Both computers are online. The hub on Studio is ready.'])
})

test('a person with only an address is ready for work, by the name they gave it', () => {
  assert.deepEqual(saysWith({ aiSources: [GATEWAY] }, [out(LAPTOP)]), ['Ready for work', 'Laptop is online. My gateway is ready.'])
  assert.equal(saysWith({ aiSources: [{ ...GATEWAY, name: 'gateway' }], hubs: [HUB] })[1], 'Both computers are online. gateway and the hub on Studio are ready.')
  assert.equal(saysWith({ aiSources: [GATEWAY, { ...GATEWAY, id: 'asrc_b', machine: 'studio', source: 'asrc_b/1' }] })[1], 'Both computers are online. My gateway is ready.')
})

test('the ready line names three places and counts the rest', () => {
  const many = (n: number) => saysWith({ aiSources: Array.from({ length: n }, (_, i) => ({ ...GATEWAY, id: `asrc_${i}`, name: `Key ${i + 1}`, source: `asrc_${i}/1` as const })) })[1]
  assert.equal(many(4), 'Both computers are online. Key 1, Key 2, Key 3, and Key 4 are ready.')
  assert.equal(many(5), 'Both computers are online. Key 1, Key 2, Key 3, and 2 more are ready.')
})

test('a hub beside a program is named after it, and beside a signed-out program alone', () => {
  const claudeOn: Computer = { ...LAPTOP, agents: [LAPTOP.agents[0]!, { ...LAPTOP.agents[1]!, problem: 'signed_out' }] }
  assert.equal(saysWith({ hubs: [HUB] }, [claudeOn, out(HOME)], [CLAUDE])[1], 'Both computers are online. Claude Code and the hub on Studio are ready.')
  assert.equal(saysWith({ hubs: [HUB] }, undefined, [{ ...CLAUDE, state: 'signed_out' }])[1], 'Both computers are online. The hub on Studio is ready.')
})

test('a hub or an address that can’t take work never makes the page say ready', () => {
  assert.deepEqual(saysWith({ hubs: [{ ...HUB, callers: [] }] }), SIGN_IN)
  assert.deepEqual(saysWith({ aiSources: [{ ...GATEWAY, state: 'key_refused' }] }), SIGN_IN)
  for (const problem of ['outdated', 'sandbox', 'brand_new']) {
    const broken: Computer = { ...LAPTOP, agents: [{ ...LAPTOP.agents[0]!, problem }] }
    assert.notEqual(saysWith({ hubs: [HUB], aiSources: [GATEWAY] }, [broken, out(HOME)])[0], 'Ready for work')
  }
  assert.equal(saysWith({ aiSources: [GATEWAY] }, [{ ...out(LAPTOP), pausedAt: '2026-12-24T03:00:00.000Z' }])[0], 'Laptop is paused')
  assert.equal(saysWith({ hubs: [HUB] }, [{ ...out(LAPTOP), status: 'offline' }, out(HOME)])[0], 'Sign in on Studio')
})

test('with own addresses switched off the server lists none, so none is named or counted', () => {
  assert.deepEqual(saysWith({ aiSources: [] }), SIGN_IN)
  assert.equal(saysWith({ aiSources: [], hubs: [HUB] })[1], 'Both computers are online. The hub on Studio is ready.')
})

test('the hub of another person never makes the page ready, and is only named as a choice while it can take work', () => {
  const use: HubUse = { id: 'laptop', machine: 'laptop', mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }
  const says = (more: Partial<HubUse> = {}, on: Partial<Computer> = {}, accounts: AgentAccount[] = []) => saysWith({ hubUses: [{ ...use, ...more }] }, [{ ...out(LAPTOP), ...on }], accounts)
  assert.deepEqual(says(), ['Sign in on Laptop', 'Sign in to Claude Code or Codex there, and Legan can start. Or send work through Mira’s hub: choose it in What goes where.'])
  assert.match(says({ name: null })[1]!, /Or send work through another person’s hub: choose it/)
  assert.deepEqual(says({}, {}, [{ ...CLAUDE, state: 'disconnected' }]), ['Claude Code is disconnected', 'Connect it again to give it new work. Or send work through Mira’s hub: choose it in What goes where.'])
  for (const more of [{ state: 'silent' }, { state: 'refused' }, { limited: { until: '2999-01-01T12:00:00.000Z' } }, { forms: [{ form: 'chat', kind: 'local' }] }] as Partial<HubUse>[]) assert.deepEqual(says(more), ['Sign in on Laptop', 'Sign in to Claude Code or Codex there, and Legan can start.'])
  assert.deepEqual(says({}, { pausedAt: '2026-12-24T03:00:00.000Z' }), ['Laptop is paused', 'Open it and turn on “Take new work”.'])
  assert.equal(says({}, { agents: [LAPTOP.agents[1]!] })[1], 'Sign in to Claude Code or Codex there, and Legan can start.')
  assert.deepEqual(saysWith({ hubUses: [use] }, [LAPTOP], [CLAUDE]), ['Ready for work', 'Laptop is online. Claude Code is ready.'])
})

test('a changed sign-in keeps the heading when a hub is ready', () => {
  assert.equal(saysWith({ hubs: [HUB] }, undefined, [{ ...CLAUDE, state: 'changed' }])[0], 'New sign-in on Laptop')
})

test('a try of the checks says which repository it is for, that no agent runs, and can be stopped', () => {
  const work = { action: 'checks', order: null, key: null, attempt: null, repository: 'github.com/kestrel/catalogue' } as const
  const run = { id: 'try', session: 'try-1', state: 'running', agent: 'claude', machine: 'laptop', work } as AgentRun
  assert.deepEqual(jobsOn(LAPTOP, [run], []), [{ run: 'try', title: 'Checks of github.com/kestrel/catalogue', says: 'Running the checks, with no agent.', stops: true }])
  assert.equal(jobsOn(LAPTOP, [{ ...run, state: 'stopping' }], [])[0]!.says, 'Stopping…')
})

test('a check of a work order is named by its session, or else by the order', () => {
  const work = { action: 'checks', order: 'o', key: 'WO-1', attempt: 1, repository: 'github.com/kestrel/catalogue' } as const
  const run = { id: 'check', session: 'check-1', state: 'running', agent: 'claude', machine: 'laptop', work } as AgentRun
  assert.equal(jobsOn(LAPTOP, [run], [{ id: 'check-1', title: 'WO-1 Count the units' }])[0]!.title, 'WO-1 Count the units')
  assert.equal(jobsOn(LAPTOP, [run], [])[0]!.title, 'WO-1')
})

test('the conversation with Legan has its name while it runs, and a title of only spaces is no title', () => {
  const run = (id: string, changes: Partial<AgentRun> = {}) => ({ id, session: id, state: 'running', agent: 'claude', machine: 'laptop', work: null, ...changes }) as AgentRun
  const choice: AgentRun['choice'] = { kind: 'thread', source: null, label: null, reason: 'default_agent', computer: 'your_default' }
  assert.deepEqual(jobsOn(LAPTOP, [run('turn', { choice }), run('blank')], [{ id: 'blank', title: '   ' }]).map(one => one.title), ['Conversation with Legan', 'Untitled job'])
})

test('a computer lists what runs on it now, and a delivery has no Stop', () => {
  const run = (id: string, changes: Partial<AgentRun> = {}) => ({ id, session: id, state: 'running', agent: 'claude', machine: 'laptop', work: null, ...changes }) as AgentRun
  const deliver = { action: 'deliver', order: 'o', key: 'WO-2', attempt: 1 } as const
  const runs = [run('one'), run('two', { state: 'stopping', agent: 'codex' }), run('three', { work: deliver }), run('done', { state: 'done' }), run('away', { machine: 'studio' }), run('line', { state: 'queued', machine: null })]
  assert.deepEqual(jobsOn(LAPTOP, runs, [{ id: 'one', title: 'Spring catalogue' }]), [
    { run: 'one', title: 'Spring catalogue', to: '/work/one', says: 'Running with Claude Code.', stops: true },
    { run: 'two', title: 'Untitled job', says: 'Stopping…', stops: false },
    { run: 'three', title: 'WO-2', says: 'Opening the pull request.', stops: false },
  ])
  assert.equal(runningNow([LAPTOP, STUDIO], runs), 3)
  assert.equal(jobsOn(STUDIO, runs, [])[0]!.says, 'Waiting for Studio to come back.')
})

test('a job that was asked to stop says when it stops while its computer is offline', () => {
  const run = { id: 'one', session: 'one', state: 'stopping', agent: 'claude', machine: 'studio', stopRequested: true } as AgentRun
  assert.deepEqual(jobsOn(STUDIO, [run], []).map(({ says, stops }) => [says, stops]), [['It stops when Studio is back.', false]])
})

test('a job that lost contact stays listed with Stop while its computer is offline and no newer job of its chat exists', () => {
  const run = (id: string, more: Partial<AgentRun> = {}) => ({ id, session: 'chat', state: 'lost', agent: 'claude', machine: 'studio', stopRequested: false, createdAt: '2026-12-24T10:00:00.000Z', ...more }) as AgentRun
  const listed = (runs: AgentRun[], on = STUDIO) => jobsOn(on, runs, []).map(({ run: id, says, stops }) => [id, says, stops])
  const newer = { createdAt: '2026-12-24T11:00:00.000Z', state: 'done' } as const
  assert.deepEqual(listed([run('one')]), [['one', 'Waiting for Studio to come back.', true]])
  assert.deepEqual(listed([run('one', { stopRequested: true })]), [['one', 'It stops when Studio is back.', false]])
  assert.deepEqual(listed([run('one'), run('two', { ...newer, machine: 'laptop' })]), [])
  assert.deepEqual(listed([run('one'), run('two', { ...newer, session: 'other' })]).map(([id]) => id), ['one'])
  assert.deepEqual(listed([run('one')], { ...STUDIO, status: 'online' }), [])
  assert.equal(runningNow([STUDIO], [run('one')]), 0)
})

test('a GitHub read names the order and uses no agent', () => {
  const work = { action: 'feedback', order: 'o', key: 'WO-2', attempt: 1 } as const
  const job = jobsOn(LAPTOP, [{ id: 'one', session: 'one', state: 'running', agent: 'claude', machine: 'laptop', work } as AgentRun], [])[0]!
  assert.equal(job.title, 'GitHub feedback for WO-2')
  assert.equal(job.says, 'Reading comments and failed checks, with no agent.')
})
