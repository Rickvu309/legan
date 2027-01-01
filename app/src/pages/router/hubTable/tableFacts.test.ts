import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentAccount, HeldAccount, HeldState, HeldWindow, Hub, HubCaller, HubPlan, HubRefusalReason, OnTimes, StaysOn, StaysOnLine } from '../../../../../shared/index.ts'
import { needOf } from './needs.ts'
import { SHOWN, accountTile, choicesOf, cutToFit, heldOn, readyLine, shapeOf, shortName, stepsOf, tableOf, usedByAccount, type Failed, type TableAsk } from './tableFacts.ts'

const NOW = new Date(2026, 11, 24, 13, 20)
const at = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString()
const computer = (id: string, os = 'macOS 16.2', status: 'online' | 'offline' = 'online') => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), os, status, lastSeenAt: at(status === 'online' ? 0 : 5) })
const DESKTOP = computer('desktop', 'Ubuntu 24.04')
const LAPTOP = computer('laptop')
const STUDIO = computer('studio', 'Debian 13')
const MINI = computer('mini', 'macOS 16.2', 'offline')
const caller = (machine: string, more: Partial<HubCaller> = {}): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null, ...more })
const hub = (callers: HubCaller[] = [], more: Partial<Hub> = {}): Hub => ({ id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, callers, accounts: [], ...more })
const held = (more: Partial<HeldAccount> = {}): HeldAccount => ({ id: 'a', kind: 'subscription', agent: 'claude', name: 'Claude', who: null, plan: 'max', source: 'claude/mark/one', alsoOn: [], renews: 'sign_in', state: 'ready', windows: [], ...more })
const table = (one: Hub, computers = [DESKTOP, LAPTOP, STUDIO, MINI], more: { held?: HeldAccount[]; failed?: Failed; hubs?: Hub[]; plan?: HubPlan } = {}) =>
  tableOf({ hub: one, plan: more.plan ?? null, hubs: more.hubs ?? [one], computers, held: more.held ?? heldOn(one), failed: more.failed ?? {}, now: NOW })
const window = (leftPercent: number, resetsAt: string | null, reportedAt = at(0.5)) => ({ name: 'Week', leftPercent, resetsAt, reportedAt })

test('a computer is drawn by its system, and by its battery once that is known', () => {
  assert.equal(shapeOf(LAPTOP, false), 'laptop')
  assert.equal(shapeOf(LAPTOP, false, { laptop: false }), 'mini')
  assert.equal(shapeOf(STUDIO, false), 'display')
  assert.equal(shapeOf(STUDIO, true), 'tower')
  assert.equal(shapeOf(STUDIO, true, { studio: true }), 'laptop')
})

test('the first choice is the computer that stayed on, then one that is online, and Windows comes last', () => {
  const all = (from: number) => ({ since: at(200), computer: [{ from: at(from), to: null, ended: null }], hub: [] })
  const windows = computer('tall', 'Windows 11')
  const without = choicesOf([windows, MINI, LAPTOP, STUDIO], {}, {}, NOW)
  assert.deepEqual(without.map(({ id, says, able }) => [id, says, able]), [['laptop', 'Online', true], ['studio', 'Online', true], ['mini', 'Offline', true], ['tall', 'Runs Windows', false]])
  const known = choicesOf([LAPTOP, STUDIO], { studio: all(200), laptop: { since: at(200), computer: [{ from: at(200), to: at(100), ended: 'asleep' }, { from: at(20), to: null, ended: null }], hub: [] } }, {}, NOW)
  assert.deepEqual(known.map(({ id, shape, says }) => [id, shape, says]), [['studio', 'tower', 'On all week'], ['laptop', 'laptop', known[1]!.says]])
  assert.match(known[1]!.tells, /no computer can use your accounts/)
  assert.deepEqual(choicesOf([], {}, {}, NOW), [])
})

test('the choice says what is known, and never that the others can count on it', () => {
  const YES: StaysOnLine = { state: 'yes', why: null, fix: null }
  const fine: StaysOn = { sleep: YES, restart: YES, power: YES, signIn: YES, signInEndsAt: null, battery: false, sleptAt: null, changes: true }
  const week = { since: at(200), computer: [{ from: at(200), to: null, ended: null }], hub: [] }
  const nights = { since: at(200), computer: Array.from({ length: 8 }, (_, i) => ({ from: at(24 * (8 - i) + 4), to: i === 7 ? null : at(24 * (8 - i) - 12), ended: i === 7 ? null : 'asleep' as const })), hub: [] }
  const one = (stays: StaysOn | null, times: OnTimes = week, who = STUDIO) => choicesOf([who], { [who.id]: times }, stays ? { [who.id]: stays } : {}, NOW)[0]!
  assert.deepEqual([one(fine).good, one(fine).tells], [true, 'Studio was on for the whole week. It’s set to stay awake when nobody uses it.'])
  assert.deepEqual([one(null).good, one(null).tells], [null, 'Studio was on for the whole week. Legan can’t tell if it sleeps when nobody uses it, or if it runs on mains power.'])
  assert.equal(one({ ...fine, sleep: { state: 'no', why: 'idle', fix: 'keep_awake' } }).good, false)
  const short = { ...week, computer: [{ from: at(200), to: at(50), ended: 'asleep' as const }, { from: at(49.9), to: null, ended: null }] }
  assert.deepEqual([one({ ...fine, sleptAt: at(50) }, short).good, one({ ...fine, sleptAt: at(50) }, short).tells], [true, one(fine).tells])
  const mac = one({ ...fine, sleep: { state: 'no', why: 'without_hub', fix: null }, restart: { state: 'no', why: 'hub_off', fix: null } }, week, { ...LAPTOP, name: 'Laptop' })
  assert.deepEqual([mac.good, mac.tells], [null, 'Laptop was on for the whole week. While the hub is on, Legan asks the Mac to stay awake on mains power. After a restart a Mac waits until you sign in there, unless it signs in by itself.'])
  for (const facts of [fine, null, { ...fine, battery: true }]) assert.doesNotMatch(one(facts).tells, /count on it/)
  assert.deepEqual([one(fine, nights).good, /set to stay awake|count on it/.test(one(fine, nights).tells)], [false, false])
  assert.equal(one(fine, week, { ...STUDIO, status: 'offline' }).good, null)
  assert.deepEqual(choicesOf([LAPTOP, STUDIO], { laptop: week, studio: week }, { laptop: { ...fine, power: { state: 'no', why: 'on_battery', fix: null }, battery: true }, studio: fine }, NOW).map(({ id }) => id), ['studio', 'laptop'])
})

test('five fit, the rest wait behind one place, and the one that was picked is always shown', () => {
  const list = Array.from({ length: 9 }, (_, i) => ({ id: `${i}` }))
  assert.deepEqual(cutToFit(list.slice(0, SHOWN)).rest, [])
  assert.deepEqual(cutToFit(list).shown.map(({ id }) => id), ['0', '1', '2', '3', '4'])
  assert.deepEqual(cutToFit(list, '7').shown.map(({ id }) => id), ['0', '1', '2', '3', '7'])
  assert.deepEqual(cutToFit(list, '7').rest.map(({ id }) => id), ['4', '5', '6', '8'])
})

test('joined computers stand first, and each other one says what it needs', () => {
  const one = hub([caller('mini', { state: 'offered' }), caller('studio')])
  assert.deepEqual(table(one).computers.map(({ id, state, says, act }) => [id, state, says?.text ?? null, act]), [
    ['studio', 'joined', 'Connected', null], ['laptop', 'asks', null, 'Approve'], ['mini', 'waits', 'Joins when it’s back', null],
  ])
})

test('a joined computer whose Tailscale doesn’t work isn’t connected, isn’t counted, and is the next thing to do', () => {
  const key = { id: 'k', label: 'Studio key', kind: 'key', form: 'anthropic', on: true } as const
  const state = (tailscale: 'ended' | 'running') => ({ not: null, tailscale, network: tailscale === 'running' ? 'same' as const : null, recent: true, signIn: null })
  const needs = (id: string, tailscale: 'ended' | 'running') => ({ [id]: needOf(state(tailscale), { name: id === 'desktop' ? 'Desktop' : 'Laptop', hub: 'Desktop', computer: { status: 'online' } }) })
  const both = hub([caller('laptop'), caller('studio')], { accounts: [key] })
  const shown = (needed: TableAsk['needs'], one = both, computers = [DESKTOP, LAPTOP, STUDIO]) => tableOf({ hub: one, hubs: [one], computers, held: heldOn(one), needs: needed, now: NOW })
  const line = 'Sign Laptop in to Tailscale again. Its Tailscale sign-in has ended, so your other computers can’t reach it.'
  const lost = shown(needs('laptop', 'ended'))
  assert.deepEqual(lost.computers.map(({ id, state: at, says, act }) => [id, at, says?.tone, says?.text, act]), [['studio', 'joined', 'review', 'Connected', null], ['laptop', 'cut', 'pending', 'Tailscale sign-in ended', null]])
  assert.equal(readyLine(lost), 'Studio can use Studio key now.')
  assert.deepEqual(stepsOf(lost)[1], { ok: false, name: 'Bring in your other computers', says: line, act: { does: 'see', machine: 'laptop', label: 'See what to do' } })
  for (const known of [{}, { laptop: null }, needs('laptop', 'running')]) assert.deepEqual(shown(known), shown(undefined))
  const asks = shown(needs('laptop', 'ended'), hub([caller('studio')])).computers[1]!
  assert.deepEqual([asks.state, asks.says?.text, asks.act], ['asks', 'Tailscale sign-in ended', 'Approve'])
  for (const [why, more, at] of [['joining', { state: 'asked' }, 'joining'], ['refused', { refusal: { by: 'hub', reason: 'tailscale_off' } }, 'refused']] as const) {
    const one = shown(needs('laptop', 'ended'), hub([caller('laptop', more), caller('studio')], { accounts: [key] }))
    const tile = one.computers.find(({ id }) => id === 'laptop')!
    assert.deepEqual([tile.state, tile.says?.text, tile.why, tile.act], [at, 'Tailscale sign-in ended', line, null], why)
    assert.deepEqual(stepsOf(one)[1]?.act, { does: 'see', machine: 'laptop', label: 'See what to do' }, why)
  }
  const own = stepsOf(shown(needs('desktop', 'ended')))[0]!
  assert.deepEqual([own.ok, own.says, own.act], [false, line.replace('Laptop', 'Desktop'), { does: 'see', machine: 'desktop', label: 'See what to do' }])
  assert.equal(shown(needs('laptop', 'ended'), both, [DESKTOP, { ...LAPTOP, status: 'offline' as const }, STUDIO]).computers.length, 2)
})

test('a computer that can’t take part stands with its reason and no button', () => {
  const tall = computer('tall', 'Windows 11')
  const failed = { laptop: { text: 'Legan on Laptop is too old.', old: true }, studio: { text: 'Try again.', old: false } }
  const shown = table(hub(), [DESKTOP, LAPTOP, STUDIO, tall], { failed }).computers
  assert.deepEqual(shown.map(({ id, state, says, act }) => [id, state, says?.text, act]), [
    ['studio', 'refused', 'Couldn’t connect', 'Try again'], ['laptop', 'unable', 'Legan is too old', null], ['tall', 'unable', 'Runs Windows', null],
  ])
})

test('every reason for a refusal has short words and a full sentence', () => {
  const reasons: HubRefusalReason[] = ['other_user', 'tagged', 'subnet_router', 'not_found', 'tailscale_off', 'other_device', 'removed_on_hub', 'too_old', 'windows_hub']
  for (const reason of reasons) {
    const [row] = table(hub([caller('laptop', { state: 'refused', refusal: { by: 'hub', reason } })]), [DESKTOP, LAPTOP]).computers
    assert.equal(row!.state, 'refused')
    assert.ok(row!.says!.text.length < 32 && row!.says!.text !== 'Refused', reason)
    assert.match(row!.why, /\.$/)
  }
})

test('a computer on another hub says so before it is moved', () => {
  const other = hub([caller('laptop')], { id: 'studio', machine: 'studio' })
  const [row] = table(hub(), [DESKTOP, LAPTOP], { hubs: [hub(), other] }).computers
  assert.deepEqual([row!.says?.text, row!.act], ['Uses another hub', 'Use this hub'])
  const off = { ...other, on: false }
  const says = (more: Parameters<typeof table>[2]) => { const [one] = table(hub(), [DESKTOP, LAPTOP], more).computers; return [one!.says?.text, one!.act, one!.why] }
  const silent = ['Its hub doesn’t answer now', 'Use this hub', 'Laptop is set to use the hub on another computer, and that hub doesn’t answer now. This hub would replace it.']
  assert.deepEqual(says({ hubs: [hub(), off] }), silent)
  const plan = { id: 'p', hub: { machine: 'desktop', state: 'on', reason: null }, computers: [{ machine: 'laptop', state: 'left_out', reason: 'other_hub' }], askedAt: at(0), endedAt: null } as unknown as HubPlan
  assert.deepEqual(says({ hubs: [hub(), off], plan }), silent)
  assert.equal(says({ hubs: [hub(), other], plan })[0], 'Uses another hub')
  const moved = (state: string, more: object = {}) => ({ ...plan, from: { machine: 'studio', state, go: true, endedAt: at(0), stays: false, ...more } }) as unknown as HubPlan
  const tile = (one: Hub, state: string, more?: object) => says({ hubs: [hub(), one], plan: moved(state, more) })[0]
  assert.deepEqual(['off', 'waits', 'on'].map(state => tile(other, state)), ['Its hub is off', 'Its hub is offline', 'Uses another hub'])
  assert.deepEqual([tile(off, 'off'), tile(off, 'off', { endedAt: null }), tile(off, 'off', { stays: true }), tile(off, 'on')], ['Its hub is off', 'Its hub doesn’t answer now', 'Its hub doesn’t answer now', 'Its hub doesn’t answer now'])
  assert.equal(tile({ ...other, id: 'mini', machine: 'mini' }, 'off'), 'Uses another hub')
  const refused = hub([caller('laptop', { state: 'refused', refusal: { by: 'hub', reason: 'too_old' } })], { id: 'studio', machine: 'studio', on: false })
  assert.equal(says({ hubs: [hub(), refused], plan })[0], 'Uses another hub')
  const paused = { ...plan, computers: [{ machine: 'laptop', state: 'left_out', reason: 'paused' }] } as unknown as HubPlan
  assert.equal(says({ hubs: [hub(), off], plan: paused })[0], 'Legan is paused')
})

test('an account says how much is left, and when that was read', () => {
  const says = (more: Partial<HeldAccount>, tokens: number | null = null) => accountTile(held(more), tokens === null ? null : { tokens, requests: 1 }, NOW).says.text
  assert.equal(says({ windows: [window(71, at(-90)), window(62, at(-3))] }), '62% left at 12:50 PM')
  assert.equal(says({ windows: [window(62, at(-3), at(30))] }), '62% left yesterday')
  assert.equal(says({ windows: [window(62, at(-3), at(80))] }), '62% left on Dec 21')
  assert.equal(says({ windows: [window(4, at(1))] }), 'Limit has reset')
  assert.equal(says({ kind: 'key' }, 1_200_000), '1.2M tokens this week')
  assert.equal(says({ kind: 'key' }, 1), '1 token this week')
  assert.equal(says({ kind: 'key' }), 'Ready')
  assert.equal(says({ kind: 'key' }, 0), 'Not used this week')
  assert.equal(says({ kind: 'key', agent: null }), 'Only for your own tools')
  assert.equal(accountTile(held(), null, NOW).kind, 'Max subscription')
})

test('an account at its limit rests until the last full window starts again', () => {
  const tile = (...windows: HeldAccount['windows']) => accountTile(held({ state: 'limit', windows }), null, NOW)
  assert.deepEqual([tile(window(0, at(-3)), window(40, at(-90))).says.text, tile(window(0, at(-3))).rests], ['Rests until 4:20 PM', true])
  assert.equal(tile(window(0, at(-3)), window(0, at(-20))).says.text, 'Rests until tomorrow, 9:20 AM')
  assert.equal(tile(window(0, null)).says.text, 'Limit reached')
  assert.equal(tile().says.text, 'Limit reached')
  assert.deepEqual([tile(window(0, at(1))).says.text, tile(window(0, at(1))).rests], ['Limit has reset', false])
})

test('every state of an account has words, also one this page doesn’t know', () => {
  const states: HeldState[] = ['ready', 'limit', 'paused', 'ended', 'expired', 'changed', 'refused', 'disconnected', 'off', 'missing', 'not_ready', 'unknown']
  const words = states.map(state => accountTile(held({ state }), null, NOW))
  assert.equal(new Set(words.map(({ says }) => says.text)).size, states.length)
  assert.equal(accountTile(held({ state: 'expired', renews: 'key' }), null, NOW).says.text, 'Its key has expired')
  assert.deepEqual(words.filter(({ usable }) => usable).length, 2)
  assert.equal(accountTile(held({ state: 'later' as HeldState }), null, NOW).says.text, 'Not known')
})

test('the steps follow what is there', () => {
  const key = { id: 'k', label: 'Studio key', kind: 'key', form: 'anthropic', on: true } as const
  const steps = (one: Hub, computers?: (typeof DESKTOP)[]) => stepsOf(table(one, computers)).map(({ ok, says, act }) => [ok, says, act?.label ?? null])
  assert.deepEqual(steps(hub(), [DESKTOP])[1], [false, 'Add another computer, and it shows here', 'Add computer'])
  assert.deepEqual(steps(hub(), [DESKTOP, LAPTOP])[1], [false, 'Laptop needs your approval', 'Approve Laptop'])
  assert.deepEqual(steps(hub([caller('laptop')], { accounts: [key] }), [DESKTOP, LAPTOP]), [
    [true, 'Desktop is on it, through Tailscale', null], [true, 'Laptop joined', null], [true, 'Studio key, kept on Desktop', 'Add another'],
  ])
  assert.deepEqual(steps(hub([], { accounts: [{ ...key, form: 'chat' }] }))[2]!.slice(0, 2), [false, 'None of the accounts on the hub can do Legan’s work now'])
  assert.equal(readyLine(table(hub([caller('laptop')], { accounts: [key] }))), 'Laptop can use Studio key now.')
  assert.equal(readyLine(table(hub([caller('laptop')]))), null)
  assert.equal(readyLine(table(hub(['laptop', 'studio', 'kitchen'].map(id => caller(id)), { accounts: [key] }), [DESKTOP, LAPTOP, STUDIO, computer('kitchen')])), '3 computers can use Studio key now.')
  const going = tableOf({ hub: hub(), hubs: [hub()], computers: [DESKTOP, LAPTOP], held: [], going: new Set(['laptop']), now: NOW })
  assert.deepEqual([going.computers[0]!.state, stepsOf(going)[1]!.says], ['joining', 'Laptop joins by itself once both computers are awake'])
})

test('the ready sentence names only what works now, and says where a subscription’s work runs', () => {
  const key = { id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true } as const
  const line = (callers: string[], accounts: HeldAccount[]) => readyLine(table(hub(callers.map(id => caller(id)), { accounts: [key] }), undefined, { held: accounts }))
  const own = heldOn(hub([], { accounts: [key] }))
  const claude = held({ source: 'claude/mark/one' })
  const rests = held({ id: 'b', state: 'limit', windows: [{ name: 'five_hour', leftPercent: 0, resetsAt: at(-3), reportedAt: at(0) }] })
  assert.equal(line(['mini'], own), null)
  assert.equal(line(['laptop', 'mini'], own), 'Laptop can use Studio key now.')
  assert.equal(line(['laptop'], [rests]), null)
  assert.equal(line(['laptop'], [claude]), 'Work from Laptop can run on Desktop with Claude now.')
  assert.equal(line(['laptop', 'studio'], [claude, rests, ...own]), 'Laptop and Studio can use Studio key now, and their work can run on Desktop with Claude.')
  assert.equal(line(['laptop'], [claude, ...own]), 'Laptop can use Studio key now, and its work can run on Desktop with Claude.')
})

test('an account’s tile says what is left of the whole plan, never of a limit for some models only', () => {
  const week = window(62, at(-90))
  const opus = { ...window(0, at(-120)), name: 'seven_day_opus', someModels: true as const }
  const says = (windows: HeldWindow[], state: HeldAccount['state'] = 'ready') => {
    const { left, rests, says: { text } } = accountTile(held({ state, windows }), null, NOW)
    return [left, rests, text]
  }
  assert.deepEqual(says([week, opus]), says([week]))
  assert.equal(says([week, opus])[0], 62)
  assert.deepEqual(says([opus]), [null, false, 'Ready'])
  assert.deepEqual(says([window(0, at(-3)), opus], 'limit'), says([window(0, at(-3))], 'limit'))
  const { someModels: _, ...unmarked } = opus
  assert.equal(says([week, unmarked])[0], 0)
})

test('a key whose requests had no count was used', () => {
  const row = { day: '2026-12-23', caller: 'x', account: 'a', model: 'm', kind: null, fresh: 0, cached: 0, written: 0, output: 0, requests: 3, notCounted: 3 }
  const used = usedByAccount({ from: '2026-12-21', first: '2026-12-02', callers: [], accounts: [{ id: 'a', name: 'Work key' }, { id: 'b', name: 'Quiet key' }], rows: [row] })
  assert.deepEqual(['a', 'b'].map(id => accountTile(held({ id, kind: 'key', plan: null }), used[id]!, NOW).says), [{ tone: null, text: '3 requests this week', more: 'tokens not counted' }, { tone: null, text: 'Not used this week' }])
})

test('while the hub’s computer is away, an account says what Legan knew last and when', () => {
  const away = [computer('desktop', 'Ubuntu 24.04', 'offline'), LAPTOP]
  const says = (account: HeldAccount, more: Partial<TableAsk> = {}) => tableOf({ hub: hub(), hubs: [hub()], computers: away, held: [account], now: NOW, ...more }).accounts[0]!
  const known = says(held({ state: 'unknown', windows: [{ name: 'five_hour', leftPercent: 62, resetsAt: at(-2), reportedAt: at(11) }] }))
  assert.deepEqual([known.says.text, known.left, known.usable], ['62% left at 2:20 AM', 62, false])
  assert.equal(says(held({ state: 'unknown', windows: [{ name: 'five_hour', leftPercent: 62, resetsAt: at(2), reportedAt: at(11) }] })).says.text, 'Computer is offline')
  assert.equal(says(held({ state: 'unknown' })).says.text, 'Computer is offline')
  assert.equal(says(held({ kind: 'key', plan: null, state: 'ready' })).says.text, 'Computer is offline')
  assert.equal(says(held({ kind: 'key', plan: null, state: 'unknown' }), { used: { a: { tokens: 1200, requests: 3 } } }).says.text, '1.2K tokens this week')
})

test('until the list is loaded nobody says that an account is ready', () => {
  const [account] = heldOn(hub(), null, [{ id: 'a', machine: 'desktop', agent: 'claude', method: 'claude.ai', plan: 'max', source: 's', state: 'ready' } as AgentAccount])
  const table = (unread: string) => tableOf({ hub: hub(), hubs: [hub()], computers: [DESKTOP, LAPTOP], held: [account!], unread, now: NOW })
  const [tile] = table('Checking…').accounts
  assert.deepEqual([tile!.says.text, tile!.usable, tile!.unsure], ['Checking…', false, true])
  assert.equal(stepsOf(table('Couldn’t check it'))[2]!.says, 'Claude: Couldn’t check it')
})

test('a long name is cut everywhere it stands in a sentence', () => {
  const long = { ...LAPTOP, name: 'The very old laptop from the meeting room on the third floor' }
  assert.ok(stepsOf(table(hub(), [DESKTOP, long]))[1]!.says.startsWith(`${shortName(long.name)} needs`))
  assert.ok(shortName(long.name).length <= 28)
})

test('the accounts are the ones the hub names, and until it has answered the ones Legan knows', () => {
  const one = hub([], { accounts: [{ id: 'k', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }, { id: 'g', label: 'GPT key', kind: 'key', form: 'responses', on: true }, { id: 'n', label: 'Notes key', kind: 'key', form: 'chat', on: true }] })
  const signIn = { id: 'agac_1', machine: 'desktop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@k•••.com', person: null, source: 'claude/mark/one', state: 'expired', connectedAt: at(9), checkedAt: at(1), expiresAt: null } as AgentAccount
  const before = heldOn(one, null, [signIn, { ...signIn, id: 'agac_2', machine: 'laptop' }])
  assert.deepEqual(before.map(({ id, name, agent, state }) => [id, name, agent, state]), [['agac_1', 'Claude', 'claude', 'expired'], ['k', 'Studio key', 'claude', 'ready'], ['g', 'GPT key', 'codex', 'ready'], ['n', 'Notes key', null, 'ready']])
  const answer = [held(), held({ id: 'k', kind: 'key', name: 'Studio key', source: null }), held({ id: 'g', kind: 'key', name: 'GPT key', agent: null, source: null })]
  assert.deepEqual(heldOn(one, { accounts: answer, shares: false }, [signIn]).map(({ id, agent }) => [id, agent]), [['a', 'claude'], ['k', 'claude'], ['g', 'codex'], ['n', null]])
  const changed = { ...one, accounts: [{ ...one.accounts[0]!, on: false }, { ...one.accounts[0]!, id: 'new', label: 'New key' }] }
  assert.deepEqual(heldOn(changed, { accounts: answer, shares: false }).map(({ id, state }) => [id, state]), [['a', 'ready'], ['k', 'off'], ['new', 'ready']])
})

test('a program signed in with its own key is an account on the hub like any other', () => {
  const one = hub([], { accounts: [{ id: 'k', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }] })
  const own = held({ id: 'agac_1', kind: 'key', name: 'Team key', plan: null, renews: 'key' })
  const answer = [own, held({ id: 'k', kind: 'key', name: 'Studio key', plan: null, source: null })]
  const accounts = heldOn(one, { accounts: answer, shares: false })
  const [tile, hubs] = tableOf({ hub: one, hubs: [one], computers: [DESKTOP, LAPTOP], held: accounts, now: NOW }).accounts
  assert.deepEqual([tile!.name, tile!.kind, tile!.usable, tile!.shared, hubs!.shared], ['Team key', 'API key', true, false, true])
  const unnamed = tableOf({ hub: one, hubs: [one], computers: [DESKTOP, LAPTOP], held: heldOn(one, { accounts: [{ ...own, source: null }], shares: false }), now: NOW }).accounts[0]!
  assert.deepEqual([unnamed.usable, unnamed.shared], [false, false])
  const known = { id: 'agac_1', machine: 'desktop', agent: 'claude', method: 'api_key', plan: null, label: 'Team key', source: 'claude/mark/one', state: 'ready', connectedAt: at(9), checkedAt: at(1), expiresAt: null } as AgentAccount
  assert.deepEqual(heldOn(one, null, [known, { ...known, id: 'agac_2', method: 'oauth_token', address: { host: 'models.example.com', custom: true } }, { ...known, id: 'agac_3', method: 'oauth_token' }]).map(({ id, kind, name, renews }) => [id, kind, name, renews]), [['agac_1', 'key', 'Team key', 'key'], ['agac_2', 'key', 'Team key', 'key'], ['agac_3', 'subscription', 'Claude', 'sign_in'], ['k', 'key', 'Studio key', 'key']])
})

test('a subscription that isn’t connected to Legan does no work', () => {
  assert.deepEqual([accountTile(held({ source: null }), null, NOW).usable, accountTile(held(), null, NOW).usable, accountTile(held({ kind: 'key', source: null }), null, NOW).usable], [false, true, true])
  assert.equal(accountTile(held({ plan: 'team_premium' }), null, NOW).kind, 'Team Premium subscription')
})
