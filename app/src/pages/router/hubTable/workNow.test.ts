import assert from 'node:assert/strict'
import test from 'node:test'
import type { HeldAccount, Hub, HubCaller, QueuedCause, RunChoice, WorkKind } from '../../../../../shared/index.ts'
import { tableOf } from './tableFacts.ts'
import { flowsOf, isSettingUp, isUsed, limitNews, setupNow, withWork, workOn, type WorkAsk } from './workNow.ts'

const NOW = new Date(2026, 11, 24, 13, 20)
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()
const computer = (id: string, status: 'online' | 'offline' = 'online') => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), os: 'macOS 16.2', status, lastSeenAt: ago(0) })
const COMPUTERS = [computer('desktop'), computer('laptop'), computer('studio'), computer('mini', 'offline')]
const joined = (machine: string, lastUsedAt: string | null = null): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt })
const hub = (more: Partial<Hub> = {}): Hub => ({ id: 'desktop', machine: 'desktop', on: true, address: '', version: null, callers: ['laptop', 'studio', 'mini'].map(id => joined(id)), accounts: [], ...more })
const held = (id: string, more: Partial<HeldAccount> = {}): HeldAccount => ({ id, kind: 'subscription', agent: 'claude', name: id, who: null, plan: 'max', source: `${id}/mark`, alsoOn: [], renews: 'sign_in', state: 'ready', windows: [], ...more })
const CLAUDE = held('Claude')
const KEY = held('DeepSeek', { kind: 'key', plan: null, source: null })
type Run = WorkAsk['runs'][number]
const LAPTOP_OFF = '“Laptop” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.'
const SILENT = '“Laptop” took this work but hasn’t reported back. Stop it, then send it again.'
const choice = (source: string | null, kind: WorkKind = 'document'): RunChoice => ({ kind, source, label: null, reason: null, computer: null })
const run = (id: string, source: string | null, more: Partial<Run> & { kind?: WorkKind } = {}): Run => {
  const { kind, ...rest } = more
  return { id, session: `s-${id}`, state: 'running', agent: 'claude', machine: 'desktop', requestedMachine: null, choice: choice(source, kind), queuedCause: null, queuedReason: null, claimedAt: ago(4), createdAt: ago(5), endedAt: null, ...rest }
}
const HUB = 'claude/hub/desktop'
const work = (runs: Run[], accounts = [CLAUDE, KEY]) =>
  workOn({ hub: hub({ accounts: keysOf(accounts) }), held: accounts, runs, sessions: runs.map(({ session }) => ({ id: session, title: `Job ${session}` })), computers: COMPUTERS, factory: false, now: NOW })
const keysOf = (accounts: readonly HeldAccount[]): Hub['accounts'] => accounts.filter(({ source }) => source === null).map(({ id }) => ({ id, label: id, kind: 'key', form: 'anthropic', on: true }))
const table = (accounts: HeldAccount[], one = hub({ accounts: keysOf(accounts) })) => tableOf({ hub: one, hubs: [one], computers: COMPUTERS, held: accounts, now: NOW })

test('a job goes through the hub when it uses the hub’s own source or a sign-in on the hub’s computer', () => {
  const { now } = work([
    run('key', HUB, { machine: 'laptop', createdAt: ago(1), claimedAt: ago(0.2) }), run('sub', 'Claude/mark', { kind: 'build' }), run('there', 'Claude/mark', { machine: 'laptop' }),
    run('other', 'claude/hub/guest_1', { machine: 'laptop' }), run('none', null), run('elsewhere', 'someone/mark'),
  ])
  assert.deepEqual(now.map(({ id, computer: from, account, says, time }) => [id, from, account, says, time]), [
    ['key', 'laptop', 'DeepSeek', 'Laptop, document', 'Just started'], ['sub', null, 'Claude', 'Desktop, build', '4 min'],
  ])
  assert.deepEqual([now[0]!.title, now[0]!.to], ['Job s-key', '/work/s-key'])
  assert.deepEqual(work([run('long', HUB, { claimedAt: ago(150) }), run('one', HUB, { claimedAt: ago(1), createdAt: ago(200) })]).now.map(({ time }) => time), ['2 hours', '1 min'])
})

test('a program’s own key is the account of its own jobs, and never of a job that goes through the hub', () => {
  const own = held('Team key', { kind: 'key', plan: null, renews: 'key' })
  assert.deepEqual(work([run('key', HUB, { machine: 'laptop' }), run('mine', 'Team key/mark')], [own, KEY]).now.map(({ id, account }) => [id, account]), [['key', 'DeepSeek'], ['mine', 'Team key']])
})

test('with two keys nobody knows which one a job uses, so none is named', () => {
  const two = [KEY, held('GLM', { kind: 'key', source: null })]
  const jobs = work([run('key', HUB, { machine: 'laptop' })], two)
  assert.deepEqual(flowsOf(jobs), [{ computer: 'laptop', account: null }])
  assert.equal(withWork(table(two), jobs, null).computers.find(({ id }) => id === 'laptop')!.says!.text, '1 job runs')
  const off = held('GLM', { kind: 'key', source: null, state: 'off' })
  assert.deepEqual(flowsOf(work([run('key', HUB, { machine: 'laptop' })], [KEY, off])), [{ computer: 'laptop', account: 'DeepSeek' }])
})

test('a job of Codex goes through the hub like any other, and names the only key for Codex', () => {
  const gpt = held('GPT', { kind: 'key', agent: 'codex', source: null })
  const jobs = work([run('one', 'codex/hub/desktop', { machine: 'laptop', agent: 'codex' }), run('two', HUB, { machine: 'studio' }), run('off', 'codex/hub/desktop', { machine: null, requestedMachine: 'mini', agent: 'codex', state: 'queued', queuedCause: 'hub_off' })], [KEY, gpt])
  assert.deepEqual(jobs.now.map(({ id, account }) => [id, account]), [['one', 'GPT'], ['two', 'DeepSeek']])
  assert.deepEqual(jobs.waiting.map(({ id, forHub }) => [id, forHub]), [['off', true]])
})

test('two jobs on the same way are one line', () => {
  assert.deepEqual(flowsOf(work([run('a', HUB, { machine: 'laptop' }), run('b', HUB, { machine: 'laptop' }), run('c', 'Claude/mark')])), [{ computer: 'laptop', account: 'DeepSeek' }, { computer: null, account: 'Claude' }])
})

test('waiting jobs say what they wait for, the oldest first, and one finished job stays', () => {
  const queued = (id: string, queuedCause: QueuedCause | null, minutes: number, machine: string | null = null) => run(id, HUB, { state: 'queued', queuedCause, createdAt: ago(minutes), claimedAt: null, machine: null, requestedMachine: machine })
  const { waiting, last, now } = work([
    queued('b', 'computer_full', 3, 'studio'), queued('a', 'hub_off', 9, 'laptop'), queued('c', 'plan_limit', 1), queued('d', 'sign_in', 0),
    run('done', HUB, { state: 'done', machine: 'laptop', endedAt: ago(18) }), run('older', HUB, { state: 'done', endedAt: ago(90) }), run('failed', HUB, { state: 'failed', endedAt: ago(2) }),
  ])
  assert.equal(now.length, 0)
  assert.deepEqual(waiting.map(({ id, says }) => [id, says]), [['a', 'Laptop, starts by itself when the hub is back'], ['b', 'Studio, waits in line'], ['c', 'waits for the account’s limit to reset'], ['d', 'waits for an account']])
  assert.deepEqual([last!.id, last!.says, last!.time], ['done', 'Laptop, done', '1:02 PM'])
})

test('a job that waits for something else than the hub says what, and isn’t counted for the hub', () => {
  const queued = (id: string, queuedCause: QueuedCause | null, queuedReason: string | null, more: Partial<Run> = {}, source = HUB) => run(id, source, { state: 'queued', queuedCause, queuedReason, createdAt: ago(1), claimedAt: null, machine: null, requestedMachine: 'laptop', ...more })
  const says = (...args: Parameters<typeof queued>) => work([queued(...args)]).waiting.map(one => [one.says, one.forHub])[0]
  assert.deepEqual(says('off', 'chosen_offline', LAPTOP_OFF), [LAPTOP_OFF, false])
  assert.deepEqual(says('held', 'still_held', SILENT), [SILENT, false])
  assert.deepEqual(says('sign', 'sign_in', 'Sign in to Claude Code there, and the work begins.'), ['Sign in to Claude Code there, and the work begins.', false])
  assert.deepEqual(says('new', null, null), ['Laptop, waits', false])
  assert.deepEqual(says('hub', 'hub_off', 'The hub doesn’t answer.'), ['Laptop, starts by itself when the hub is back', true])
  assert.deepEqual(says('own', 'chosen_offline', '“Desktop” is offline.', { requestedMachine: 'desktop' }, 'Claude/mark'), ['Desktop, starts by itself when the hub is back', true])
})

test('the table says who uses what, and while the hub is off who waits', () => {
  const jobs = work([run('key', HUB, { machine: 'laptop' }), run('wait', HUB, { state: 'queued', queuedCause: 'hub_off', machine: null, requestedMachine: 'studio' })])
  const says = (off: string | null) => withWork(table([CLAUDE, KEY]), jobs, off).computers.map(({ id, says: one }) => [id, one!.tone, one!.text])
  assert.deepEqual(says(null), [['laptop', 'review', 'Uses DeepSeek'], ['studio', 'review', 'Connected'], ['mini', 'neutral', 'Offline']])
  assert.deepEqual(says('Off since 2:10 AM'), [['laptop', 'neutral', 'No jobs'], ['studio', 'pending', '1 job waits'], ['mini', 'neutral', 'Offline']])
  assert.deepEqual(withWork(table([CLAUDE]), jobs, 'Off since 2:10 AM').says, { tone: 'pending', text: 'Off since 2:10 AM' })
})

test('a hub is being set up until it has an account and somebody to use it', () => {
  const alone = hub({ callers: [] })
  assert.equal(isSettingUp(table([]), false), true)
  assert.equal(isSettingUp(table([]), true), true)
  assert.deepEqual([true, false].map(used => isSettingUp(table([held('Claude', { state: 'ended' })]), used)), [false, true])
  assert.equal(isSettingUp(table([CLAUDE], alone), false), true)
  assert.equal(isSettingUp(table([CLAUDE], alone), true), false)
  assert.equal(isSettingUp(table([CLAUDE]), false), false)
  assert.equal(isSettingUp(tableOf({ hub: alone, hubs: [alone], computers: [COMPUTERS[0]!], held: [CLAUDE], now: NOW }), false), false)
  const out = { ...alone, leftOut: ['laptop', 'studio', 'mini'] }
  assert.equal(isSettingUp(tableOf({ hub: out, hubs: [out], computers: COMPUTERS, held: [CLAUDE], now: NOW }), false), false)
  assert.equal(isUsed(hub(), work([])), false)
  assert.equal(isUsed(hub({ callers: [joined('laptop', ago(9))] }), work([])), true)
  assert.equal(isUsed(alone, work([run('key', HUB)])), true)
})

test('a setup goes on also while the hub is off', () => {
  const off = hub({ on: false, callers: [] })
  assert.deepEqual([setupNow(table([], off), false, { known: true, failed: null }), setupNow(table([CLAUDE], hub({ on: false })), false, { known: true, failed: null })], [true, false])
})

test('while the accounts still load, and when they couldn’t be loaded, nobody is asked to finish setting up', () => {
  const [loading, failed, known] = [{ known: false, failed: null }, { known: false, failed: 'away' }, { known: true, failed: null }]
  assert.deepEqual([loading, failed, known].map(read => setupNow(table([]), true, read)), [null, false, true])
  assert.deepEqual([loading, failed, known].map(read => setupNow(table([CLAUDE]), true, read)), [false, false, false])
  assert.deepEqual([loading, failed, known].map(read => setupNow(table([CLAUDE], hub({ callers: [] })), false, read)), [true, true, true])
})

test('a reached limit is named with its window and the time it ends, and nothing is promised about other work', () => {
  const full = (name: string, minutes: number | null) => ({ name, leftPercent: 0, resetsAt: minutes === null ? null : ago(-minutes), reportedAt: ago(5) })
  const rests = (id: string, ...windows: HeldAccount['windows']) => held(id, { state: 'limit', windows })
  const news = (...accounts: HeldAccount[]) => limitNews(table(accounts), accounts, NOW)?.text
  assert.equal(news(CLAUDE, KEY), undefined)
  assert.equal(news(rests('Claude', full('five_hour', 160)), KEY), 'Claude’s five-hour limit is used up. It can work again at 4:00 PM.')
  assert.equal(news(rests('Claude', full('five_hour', 160), full('seven_day', 1500)), KEY), 'Claude’s weekly limit is used up. It can work again tomorrow, 2:20 PM.')
  assert.equal(news(rests('ChatGPT', full('300_minutes', 160)), KEY), 'ChatGPT’s 5-hour limit is used up. It can work again at 4:00 PM.')
  assert.equal(news(rests('ChatGPT', full('10080_minutes', 6000)), KEY), 'ChatGPT’s 7-day limit is used up. It can work again on Dec 28, 5:20 PM.')
  assert.equal(news(rests('Claude', full('five_hour', null)), KEY), 'Claude’s five-hour limit is used up.')
  assert.equal(news(rests('Claude')), 'Claude’s limit is used up. Until then no account on this hub can do Legan’s work.'.replace(' Until then no', ' No'))
  assert.equal(news(rests('Claude', full('five_hour', 160)), rests('ChatGPT', full('five_hour', 40))), 'Claude and ChatGPT have reached their limits. The first can work again at 2:00 PM. Until then no account on this hub can do Legan’s work.')
  assert.equal(news(rests('Claude', full('five_hour', -5)), KEY), undefined)
})

test('a reached limit says where new work goes when the order of accounts names a next one', () => {
  const rests = held('Claude', { state: 'limit', windows: [{ name: 'five_hour', leftPercent: 0, resetsAt: ago(-160), reportedAt: ago(5) }] })
  const asked: (string | null)[] = []
  let waits: string | null = null
  const news = (...accounts: HeldAccount[]) => limitNews(table(accounts), accounts, NOW, source => { asked.push(source); return { work: 'new work for Claude Code', name: 'DeepSeek', waits } })?.text
  assert.equal(news(rests, KEY), 'Claude’s five-hour limit is used up. New work for Claude Code goes to DeepSeek until 4:00 PM.')
  assert.equal(news(rests), 'Claude’s five-hour limit is used up. New work for Claude Code goes to DeepSeek until 4:00 PM.')
  assert.deepEqual(asked, ['Claude/mark', 'Claude/mark'])
  waits = 'The computer of DeepSeek is offline, so work waits there until it’s on again.'
  assert.equal(news(rests, KEY), `Claude’s five-hour limit is used up. New work for Claude Code goes to DeepSeek until 4:00 PM. ${waits}`)
  const both = news(rests, held('ChatGPT', { state: 'limit', windows: rests.windows }), KEY)
  assert.equal(both, 'Claude and ChatGPT have reached their limits. The first can work again at 4:00 PM.')
  assert.equal(asked.length, 3)
  assert.equal(news(CLAUDE, KEY), undefined)
})
