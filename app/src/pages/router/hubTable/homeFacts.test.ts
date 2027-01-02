import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentAccount, AgentRun, AiSource, Computer, HubUse, PlansLeft, TokenWeek } from '../../../../../shared/index.ts'
import { accountsOf } from '../../../lib/accounts/accounts.ts'
import { homeAccounts, homeComputers, homeJobs, homeWeek } from './homeFacts.ts'

const NOW = new Date(2026, 11, 18, 13, 20)
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()
const computer = (id: string, more: Partial<Computer> = {}): Computer => ({
  id, name: id.charAt(0).toUpperCase() + id.slice(1), os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), runnerVersion: '0.2.257', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.354', model: null }, { id: 'codex', name: 'Codex', version: '0.181.0', model: null }], ...more,
})
const LAPTOP = computer('laptop')
const DESKTOP = computer('desktop')
const signIn = (machine: string, agent: 'claude' | 'codex', more: Partial<AgentAccount> = {}): AgentAccount => ({
  id: `${machine}-${agent}`, machine, agent, method: agent === 'claude' ? 'claude.ai' : 'chatgpt', plan: agent === 'claude' ? 'max' : 'pro', label: 'm•••@k•••.com', person: 'p1', source: `${agent}/mark/one`, state: 'ready',
  connectedAt: ago(9000), checkedAt: ago(1), expiresAt: null, ...more,
})
const left = (used: number, more: Partial<PlansLeft['plans'][number]['windows'][number]> = {}): PlansLeft => ({ plans: [{ source: 'claude/mark/one', windows: [{ window: 'five_hour', used, resetsAt: ago(-180), reportedAt: ago(11), ...more }] }] })
const GATEWAY: AiSource = { id: 'asrc_one', machine: 'laptop', agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
const MIRA: HubUse = { id: 'use_one', machine: 'laptop', mark: 'guest_an', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }, { form: 'responses', kind: 'key' }], limited: null }

const tiles = (accounts: AgentAccount[], { computers = [LAPTOP, DESKTOP], plans = null, ...more }: { computers?: Computer[]; plans?: PlansLeft | null; aiSources?: AiSource[]; hubUses?: HubUse[] } = {}) =>
  homeAccounts({ computers, accounts, list: accountsOf({ computers, agentAccounts: accounts, ...more }), left: plans, now: NOW })
const lines = (...given: Parameters<typeof tiles>) => tiles(...given).map(({ name, kind, says }) => [name, kind, says?.text ?? null])

test('one account on two computers is one tile with what is left of its plan, and says where it is when that isn’t known', () => {
  const both = [signIn('laptop', 'claude'), signIn('desktop', 'claude')]
  const [one, ...more] = tiles(both, { plans: left(38) })
  assert.deepEqual([more.length, one!.name, one!.left, one!.usable, one!.rests], [0, 'Claude', 62, true, false])
  assert.match(one!.says!.text, /^62% left at /)
  assert.deepEqual(lines(both), [['Claude', 'Max subscription', 'On 2 computers']])
  assert.deepEqual(lines(both.slice(0, 1)), [['Claude', 'Max subscription', 'On Laptop']])
})

test('a plan that is used up rests until its window starts again, and a limit for some models doesn’t rest the account', () => {
  const full = tiles([signIn('laptop', 'claude')], { plans: left(100) })[0]!
  assert.deepEqual([full.rests, full.left], [true, null])
  assert.match(full.says!.text, /^Rests until /)
  assert.equal(tiles([signIn('laptop', 'claude')], { plans: left(100, { window: 'seven_day_opus' }) })[0]!.rests, false)
  assert.equal(tiles([signIn('laptop', 'claude')], { plans: left(100, { resetsAt: ago(5) }) })[0]!.rests, false)
})

test('an account that can’t work stands last with its reason, and never looks ready', () => {
  const held = tiles([signIn('laptop', 'claude', { state: 'signed_out' }), signIn('desktop', 'codex')])
  assert.deepEqual(held.map(({ name, usable }) => [name, usable]), [['ChatGPT', true], ['Claude', false]])
  assert.deepEqual([held[1]!.says!.text, held[1]!.left], ['Signed out', null])
  const paused = tiles([signIn('laptop', 'claude')], { computers: [computer('laptop', { pausedAt: ago(5) })], plans: left(38) })
  assert.deepEqual(paused.map(({ usable, left: part, says }) => [usable, part, says?.text]), [[false, null, 'Its computer is paused']])
})

test('an address of the person’s own is a tile that says what it is and where', () => {
  assert.deepEqual(lines([], { aiSources: [GATEWAY] }), [['Team gateway', 'API key', 'On Laptop']])
  assert.deepEqual(lines([], { aiSources: [{ ...GATEWAY, kind: 'local', name: 'Small model' }] }), [['Small model', 'Local model', 'On Laptop']])
  assert.equal(tiles([], { aiSources: [{ ...GATEWAY, state: 'off' }] })[0]!.usable, false)
})

type Run = AgentRun
const run = (id: string, more: Partial<Run> = {}): Run => ({
  id, session: `s-${id}`, machine: 'laptop', requestedMachine: null, agent: 'claude', state: 'running', createdAt: ago(6), claimedAt: ago(4), endedAt: null, queuedReason: null,
  choice: { kind: 'document', source: 'claude/mark/one', label: null, reason: null, computer: null }, ...more,
}) as Run

test('a computer that works names the account when there is one, and counts its jobs when there are more', () => {
  const held = tiles([signIn('laptop', 'claude'), signIn('laptop', 'codex')])
  const codex = run('b', { agent: 'codex', choice: { kind: 'build', source: 'codex/mark/one', label: null, reason: null, computer: null } })
  const does = (runs: Run[], computers = [LAPTOP]) => homeComputers(computers, runs, held).map(one => one.does?.text ?? null)
  assert.deepEqual(does([run('a')]), ['Uses Claude'])
  assert.deepEqual(does([run('a'), codex]), ['2 jobs running'])
  assert.deepEqual(does([run('a', { state: 'queued' }), run('c', { state: 'done' })]), [null])
  assert.deepEqual(does([run('a')], [computer('laptop', { status: 'offline' })]), [null])
  assert.deepEqual(does([], [computer('laptop', { os: 'Windows 11' })]), ['Runs Windows'])
})

test('computers that are on stand first', () => {
  assert.deepEqual(homeComputers([computer('mini', { status: 'offline' }), LAPTOP, DESKTOP], [], []).map(({ id, lit }) => [id, lit]), [['laptop', true], ['desktop', true], ['mini', false]])
})

test('jobs are told apart as running, waiting and ended, with the newest first and the longest wait first', () => {
  const jobs = homeJobs({
    runs: [
      run('old', { createdAt: ago(50), claimedAt: ago(49) }), run('new'), run('stops', { state: 'stopping', createdAt: ago(3), claimedAt: ago(2) }),
      run('late', { state: 'queued', machine: null, createdAt: ago(1) }), run('early', { state: 'queued', machine: null, createdAt: ago(9) }),
      run('done', { state: 'done', endedAt: ago(20) }), run('failed', { state: 'failed', endedAt: ago(10) }), run('back', { state: 'stopped', endedAt: ago(1), reason: 'withdrawn' }), run('gone', { machine: 'sold' }),
    ],
    sessions: [{ id: 's-new', title: 'Q3 board deck' }], computers: [LAPTOP], factory: false, now: NOW,
  })
  assert.deepEqual(jobs.now.map(({ id, says, time }) => [id, says, time]), [['stops', 'Laptop, document, stopping', '2 min'], ['new', 'Laptop, document', '4 min'], ['old', 'Laptop, document', '49 min']])
  assert.equal(jobs.now[1]!.title, 'Q3 board deck')
  assert.deepEqual(jobs.waiting.map(({ id, says }) => [id, says]), [['early', 'starts soon'], ['late', 'starts soon']])
  assert.deepEqual(jobs.latest.map(({ id, says }) => [id, says]), [['failed', 'Laptop, failed'], ['done', 'Laptop, done']])
})

const counted = (day: string, fresh: number, notCounted = 0): TokenWeek['rows'][number] => ({ day, machine: 'laptop', agent: 'claude', kind: 'document', source: 'claude/mark/one', label: null, model: 'claude-opus-5-6', fresh, cached: 0, written: 0, output: 0, notCounted })

test('the week has a bar for each day, and last week’s answer never stands in for this one', () => {
  const week: TokenWeek = { from: '2026-12-14', first: '2026-12-02T09:00:00.000Z', rows: [counted('2026-12-14', 100), counted('2026-12-17', 400, 2)] }
  const { bars, today, most, tokens, notCounted } = homeWeek(week, NOW)
  assert.deepEqual(bars.map(({ name, tokens: own }) => [name, own]), [['Mon', 100], ['Tue', 0], ['Wed', 0], ['Thu', 400], ['Fri', 0], ['Sat', 0], ['Sun', 0]])
  assert.deepEqual([today, most, tokens, notCounted], ['2026-12-18', 400, 500, 2])
  const old = homeWeek({ ...week, from: '2026-12-07' }, NOW)
  assert.deepEqual([old.tokens, old.most], [0, 0])
})

test('a teammate’s hub is one tile with its owner’s name, however many programs can use it', () => {
  assert.deepEqual(lines([], { hubUses: [MIRA] }), [['Mira’s hub', 'Teammate’s hub', 'On Laptop']])
})
