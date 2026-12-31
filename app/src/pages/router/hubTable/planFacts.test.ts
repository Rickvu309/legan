import assert from 'node:assert/strict'
import test from 'node:test'
import type { Hub, HubPlan, HubPlanBefore, HubPlanBlocked, HubPlanComputer, HubPlanFrom, HubPlanHubState, HubPlanLeftOut } from '../../../../../shared/index.ts'
import { canLeave, firstStepOf, hubText, joinersLine, joinersOf, listFrom, moversLine, moversOf, othersLine, reasonOf, standingIn, wayIn, failuresNow, isLeftOut } from './planFacts.ts'
import { nextOf, readyLine, stepsOf, tableOf, type Failed } from './tableFacts.ts'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const computer = (id: string, status: 'online' | 'offline' = 'online', os = 'macOS 16.2') => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), os, status, lastSeenAt: NOW.toISOString() })
const DESKTOP = computer('desktop')
const [LAPTOP, STUDIO, MINI, TRAVEL] = [computer('laptop'), computer('studio'), computer('mini', 'offline'), computer('travel', 'online', 'Windows 11')]
const ALL = [DESKTOP, LAPTOP, STUDIO, MINI, TRAVEL]
const entry = (machine: string, state: HubPlanComputer['state'], reason: HubPlanComputer['reason'] = null): HubPlanComputer => ({ machine, state, reason })
const plan = (computers: HubPlanComputer[], state: HubPlanHubState = 'on', reason: HubPlan['hub']['reason'] = null): HubPlan => ({ id: 'plan', hub: { machine: 'desktop', state, reason }, computers, press: 1, askedAt: NOW.toISOString(), endsAt: NOW.toISOString() })
const hub = (callers: Hub['callers'] = [], on = true): Hub => ({ id: 'desktop', machine: 'desktop', on, address: '100.64.0.9:47820', version: null, callers, accounts: [] })
const caller = (machine: string): Hub['callers'][number] => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null })
const table = (one: Hub, setup: HubPlan | null, computers = ALL) => tableOf({ hub: one, hubs: [one], computers, held: [], plan: setup, now: NOW })
const tiles = (one: Hub, setup: HubPlan | null) => table(one, setup).computers.map(({ id, state, says, act }) => [id, state, says?.text ?? null, act])

const LEFT: HubPlanLeftOut[] = ['windows', 'paused', 'too_old', 'other_hub', 'teammates_hub', 'removed']
const BLOCKED: HubPlanBlocked[] = ['tailscale_stopped', 'tailscale_unreadable', 'two_networks', 'other_user', 'tagged', 'subnet_router', 'not_found', 'tailscale_off', 'other_device', 'removed_on_hub', 'too_old', 'windows_hub', 'paused']

test('before the press a person reads who will use the hub, who won’t and why, and whom they left out', () => {
  const before = plan([entry('laptop', 'needs_approval'), entry('studio', 'joining'), entry('mini', 'joining'), entry('travel', 'left_out', 'windows')])
  const joiners = (out: string[] = []) => joinersOf(before, ALL, [], new Set(out))
  assert.equal(joinersLine(joiners()), 'Laptop, Studio and Mini will use it. Travel runs Windows, so it stays out for now.')
  assert.equal(joinersLine(joiners(['mini'])), 'Laptop and Studio will use it. Travel runs Windows, so it stays out for now. You left out Mini.')
  assert.equal(joinersLine(joiners(['mini', 'laptop', 'studio'])), 'No other computer will use it yet. Travel runs Windows, so it stays out for now. You left out Laptop, Studio and Mini.')
  assert.deepEqual(joiners().map(({ id, may, says }) => [id, may, says]), [['laptop', true, 'Needs your approval in Tailscale'], ['studio', true, 'Joins by itself'], ['mini', true, 'Joins when it’s back'], ['travel', false, 'Runs Windows. Legan can’t send its work through a hub yet.']])
  assert.deepEqual(listFrom(joiners(['mini'])), { computers: ['laptop', 'studio', 'travel'], leftOut: ['mini'] })
  assert.equal(joinersLine([]), 'You have no other computer yet. One that you add later can join then.')
  const uses = joinersOf(plan([entry('laptop', 'joined')]), ALL, [], new Set(['laptop']))
  assert.deepEqual([uses[0]!.may, uses[0]!.joins, listFrom(uses)], [false, true, { computers: ['laptop'], leftOut: [] }])
  const many = joinersOf(plan(LEFT.slice(0, 4).map((reason, i) => entry(ALL[i + 1]!.id, 'left_out', reason))), ALL, [], new Set())
  const away = joinersOf(plan([entry('mini', 'needs_approval'), entry('laptop', 'blocked', 'two_networks')]), ALL, [], new Set())
  assert.deepEqual([away[0]!.says, joinersLine(away)], ['Needs your approval in Tailscale, when it’s back', 'Mini will use it. Laptop can’t join yet, because it’s in another Tailscale network.'])
  const before2 = (changed: string[]) => joinersOf(plan([entry('laptop', 'left_out', 'removed'), entry('studio', 'joining')]), ALL, [], new Set(changed))
  assert.deepEqual([listFrom(before2([])), joinersLine(before2([]))], [{ computers: ['studio'], leftOut: ['laptop'] }, 'Studio will use it. You left out Laptop.'])
  assert.deepEqual(listFrom(before2(['laptop'])), { computers: ['laptop', 'studio'], leftOut: [] })
  assert.equal(joinersLine(many), 'No other computer will use it yet. 4 others stay out, each for its own reason.')
})

test('every reason has short words and a full sentence, and one this page doesn’t know has words too', () => {
  const of = (state: 'left_out' | 'blocked', reason: string) => standingIn(entry('laptop', state, reason as HubPlanLeftOut), LAPTOP, { name: 'Desktop', on: true })
  for (const reason of LEFT) assert.ok(of('left_out', reason).says!.text && of('left_out', reason).why.endsWith('.'), reason)
  for (const reason of BLOCKED) assert.ok(of('blocked', reason).says!.text && of('blocked', reason).why.endsWith('.') && (reason === 'paused') === !of('blocked', reason).act, reason)
  assert.deepEqual([of('left_out', 'later').says!.text, of('left_out', 'later').why, of('blocked', 'later').says!.text], ['Left out', 'Laptop can’t join this hub now.', 'Refused'])
  assert.match(of('blocked', 'later').why, /\.$/)
  const { says, why, act } = of('blocked', 'paused')
  assert.deepEqual([says!.text, why, act], ['Paused', 'Legan is paused on Laptop. Resume it, and Laptop changes over by itself.', null])
})

test('the table shows the plan: what needs the person first, what goes on by itself, and what stays out', () => {
  const setup = plan([entry('laptop', 'needs_tailscale'), entry('studio', 'needs_approval'), entry('mini', 'joining'), entry('travel', 'left_out', 'windows')])
  assert.deepEqual(tiles(hub(), setup), [['laptop', 'asks', null, 'Install Tailscale'], ['studio', 'asks', null, 'Approve'], ['mini', 'waits', 'Joins when it’s back', null], ['travel', 'unable', 'Runs Windows', null]])
  assert.equal(nextOf(table(hub(), setup).computers)?.id, 'studio')
  assert.deepEqual([stepsOf(table(hub(), setup))[1]!.says, stepsOf(table(hub(), setup))[1]!.act], ['Studio needs your approval, Laptop needs Tailscale first', { does: 'use', machine: 'studio', label: 'Approve Studio' }])
  assert.deepEqual(tiles(hub([caller('studio')]), plan([entry('studio', 'joined'), entry('laptop', 'left_out', 'removed')])).map(one => one.slice(0, 4)), [
    ['studio', 'joined', 'Connected', null], ['mini', 'asks', null, 'Approve'], ['laptop', 'offers', 'Left out', 'Add'], ['travel', 'unable', 'Runs Windows', null],
  ])
})

test('a blocked computer stops no other, and one that isn’t part of the setup is never the next step', () => {
  const setup = plan([entry('laptop', 'blocked', 'two_networks'), entry('studio', 'joining')])
  assert.deepEqual(tiles(hub(), setup).slice(0, 2), [['studio', 'joining', 'Joining…', null], ['laptop', 'refused', 'Other Tailscale network', 'Try again']])
  assert.equal(nextOf(table(hub(), setup).computers)?.id, 'laptop')
  const going = table(hub(), plan([entry('studio', 'joining')]))
  assert.deepEqual([nextOf(going.computers), going.computers.filter(({ state }) => state === 'offers').map(({ id, act }) => [id, act])], [undefined, [['laptop', 'Add'], ['mini', 'Add']]])
  assert.equal(readyLine(table(hub([caller('studio')]), plan([]))), null)
})

test('a Mac whose Tailscale was never opened is told what to do, and nothing there sounds like a fault', () => {
  const of = (os: string) => {
    const mini = computer('mini', 'online', os)
    const setup = plan([entry('mini', 'blocked', 'tailscale_unreadable')])
    const { says, why, atMac = false } = standingIn(setup.computers[0]!, mini, { name: 'Desktop', on: true })
    const first = firstStepOf({ machine: 'mini', state: 'blocked', reason: 'tailscale_unreadable' }, 'Mini', true, os)
    return { says, why, atMac, screen: hubText(plan([], 'blocked', 'tailscale_unreadable'), 'Mini', true, os).problem, before: joinersLine(joinersOf(setup, [DESKTOP, mini], [], new Set())), first: [first.title, first.says, first.act, first.problem] }
  }
  assert.deepEqual(of('macOS 26.1'), {
    says: { tone: 'pending', text: 'Open Tailscale there' }, why: 'Open Tailscale on Mini and allow what macOS asks there. It asks this once. Then this page goes on by itself.', atMac: true,
    screen: 'Open Tailscale on Mini. Allow what macOS asks there. It asks this once, after Tailscale is installed. Then this page goes on by itself.',
    before: 'No other computer will use it yet. Mini can’t join yet, because Tailscale must be opened there first.',
    first: ['Open Tailscale on Mini', 'Allow what macOS asks there. It asks this once, after Tailscale is installed. Then this page goes on by itself.', null, false],
  })
  assert.equal(of('Ubuntu 24.04').screen, 'Legan can’t read Tailscale on Mini. Check on Mini that Tailscale is open and asks for nothing.')
  assert.deepEqual([of('Ubuntu 24.04').atMac, standingIn(entry('mini', 'left_out', 'other_hub'), computer('mini'), { name: 'Desktop', on: true }).atMac], [false, undefined])
  assert.deepEqual([of('Ubuntu 24.04').says!.text, of('Ubuntu 24.04').first[0]], ['Can’t read Tailscale', 'Legan can’t read Tailscale on Mini'])
})

test('while the hub is off, a computer waits for it and says so', () => {
  assert.deepEqual(tiles(hub([], false), plan([entry('studio', 'joining')], 'off'))[0], ['studio', 'waits', 'Waits for the hub', null])
  assert.deepEqual(tiles(hub(), plan([entry('studio', 'joining')], 'off'))[0], ['studio', 'waits', 'Waits for the setup', null])
  assert.deepEqual(hubText(plan([], 'off'), 'Desktop'), { problem: null, goesOn: false, text: 'The hub on Desktop was turned off, so nothing goes on by itself. Your other computers join when it’s on again.' })
  const waits = { problem: null, goesOn: true, text: 'Waiting for Desktop. It’s offline. Wake it, or start Legan on it again, and the setup goes on.' }
  assert.deepEqual([hubText(plan([], 'needs_approval'), 'Desktop', false), hubText(plan([], 'needs_tailscale'), 'Desktop', false), hubText(plan([], 'blocked', 'tailscale_stopped'), 'Desktop', false)], [waits, waits, waits])
  assert.equal(hubText(plan([], 'needs_approval'), 'Desktop').goesOn, false)
  assert.deepEqual(hubText(plan([], 'on'), 'Desktop'), { problem: null, goesOn: false, text: null })
  assert.match(hubText(plan([], 'blocked', 'port_taken'), 'Desktop').problem!, /^The hub is turned on, but another program on Desktop uses its port/)
  assert.deepEqual((['paused', 'blocks_incoming', 'port_taken', 'too_old'] as const).map(reason => hubText(plan([], 'blocked', reason), 'Desktop').goesOn), [true, true, false, false])
})

test('the first step says one thing: what the person does, or that it goes on by itself', () => {
  const step = (state: HubPlanHubState, reason: HubPlan['hub']['reason'] = null, online = true) => firstStepOf({ machine: 'desktop', state, reason }, 'Desktop', online)
  assert.deepEqual((['needs_tailscale', 'needs_approval', 'turning_on', 'on', 'off'] as const).map(state => [step(state).by, step(state).act]), [['tailscale', null], ['tailscale', null], ['waits', null], ['waits', null], ['press', 'Turn on']])
  for (const state of ['turning_on', 'needs_tailscale', 'needs_approval'] as const) assert.match(step(state, null, false).says, /offline\. Wake it/, state)
  assert.deepEqual((['paused', 'too_old', 'blocks_incoming', 'tailscale_stopped', 'port_taken'] as const).map(reason => [step('blocked', reason).by, step('blocked', reason).act]), [
    ['open_computer', 'Open Desktop'], ['command', null], ['waits', null], ['tailscale', null], ['press', 'Try again'],
  ])
  assert.ok(step('blocked', 'later' as 'port_taken').says)
  assert.deepEqual([reasonOf({ machine: 'desktop', state: 'blocked', reason: 'no_tailscale' }), reasonOf({ machine: 'desktop', state: 'blocked', reason: 'paused' })], ['no_tailscale', null])
})

test('the second step names who joins by itself and who needs the person', () => {
  assert.equal(othersLine(plan([entry('laptop', 'needs_approval'), entry('studio', 'joining'), entry('mini', 'joining')]), ALL), 'Studio and Mini join by themselves. Laptop needs you after that.')
  assert.equal(othersLine(plan([entry('travel', 'left_out', 'windows')]), ALL), 'You can bring them in when the hub is on.')
})

test('a computer can leave the setup until it has joined', () => {
  const setup = plan([entry('laptop', 'needs_approval'), entry('studio', 'joined'), entry('travel', 'left_out', 'windows')])
  assert.deepEqual(['laptop', 'studio', 'travel', 'mini'].map(id => canLeave(setup, id)), [true, false, false, false])
  assert.equal(canLeave(undefined, 'laptop'), false)
  assert.equal(canLeave(plan([entry('laptop', 'left_out', 'paused')]), 'laptop'), true)
})

test('a press goes the way that fits what the setup knows about the computer', () => {
  const setup = plan([entry('laptop', 'needs_approval'), entry('studio', 'left_out', 'removed'), entry('mini', 'left_out', 'other_hub'), entry('travel', 'blocked', 'two_networks')])
  assert.deepEqual(['laptop', 'studio', 'mini', 'travel', 'new'].map(id => wayIn(setup, id)), ['again', 'add', 'use', 'again', 'add'])
  assert.equal(wayIn(undefined, 'laptop'), 'use')
  assert.deepEqual(['laptop', 'studio', 'mini', 'new'].map(id => wayIn(setup, id, true)), ['again', 'use', 'use', 'use'])
})

test('a failure ends when the computer is left out or taken in after it', () => {
  const failed = { laptop: { text: 'Away.', old: false, left: false }, studio: { text: 'Away.', old: true, left: true } }
  const now = (setup: HubPlan | undefined, leftOut: string[]) => Object.keys(failuresNow(failed, id => isLeftOut({ leftOut }, setup, id)))
  assert.deepEqual(now(undefined, ['studio']), ['laptop', 'studio'])
  assert.deepEqual(now(undefined, ['laptop', 'studio']), ['studio'])
  assert.deepEqual(now(undefined, []), ['laptop'])
  assert.deepEqual(now(plan([entry('laptop', 'left_out', 'removed'), entry('studio', 'joining')]), ['studio']), [])
  assert.deepEqual(failuresNow(failed, id => id === 'studio')['studio'], { text: 'Away.', old: true })
})

test('a paused computer and one with an old Legan wait quietly, with their reason and nothing to press', () => {
  const of = (reason: HubPlanLeftOut) => { const { state, act } = standingIn(entry('laptop', 'left_out', reason), LAPTOP, { name: 'Desktop', on: true }); return [state, act] }
  assert.deepEqual([of('paused'), of('too_old'), of('windows'), of('removed')], [['later', null], ['later', null], ['unable', null], ['offers', 'Add']])
})

test('a computer that was left out here and uses another hub says so, and its button says what it does', () => {
  const here: Hub = { ...hub(), leftOut: ['laptop', 'studio', 'mini'] }
  const there: Hub = { ...hub([caller('laptop')]), id: 'x', machine: 'x' }
  const uses = [{ id: 'u', machine: 'studio', mark: 'm', name: 'An', state: 'answers' as const, forms: [], limited: null }]
  const shown = tableOf({ hub: here, hubs: [here, there], computers: [...ALL.slice(0, 4), computer('x')], held: [], uses, now: NOW }).computers
  assert.deepEqual(['laptop', 'studio', 'mini'].map(id => { const { says, act, why } = shown.find(one => one.id === id)!; return [says!.text, act, why] }), [
    ['Uses another hub', 'Use this hub', 'Uses the hub on X. This hub would replace it.'], ['Uses a teammate’s hub', 'Use this hub', 'Studio uses An’s hub. This hub would replace it.'],
    ['Left out', 'Add', 'You left Mini out of this hub, so Legan doesn’t add it by itself.'],
  ])
})

test('the step gives the reason of the computer that its button names', () => {
  const setup = plan([entry('laptop', 'joining'), entry('studio', 'blocked', 'not_found')])
  const shown = tableOf({ hub: hub(), hubs: [hub()], computers: [DESKTOP, { ...LAPTOP, status: 'offline' }, STUDIO], held: [], plan: setup, failed: { laptop: { text: 'Laptop didn’t answer.', old: false } }, now: NOW })
  const step = stepsOf(shown).find(({ act }) => act?.machine)!
  assert.deepEqual([step.act!.machine, step.says], ['studio', shown.computers.find(({ id }) => id === 'studio')!.why])
})

test('a press that waits for Tailscale says that Legan asks again by itself', () => {
  const setup = plan([entry('laptop', 'needs_approval'), entry('studio', 'joining')])
  const { computers } = tableOf({ hub: hub(), hubs: [hub()], computers: ALL, held: [], plan: setup, asked: new Set(['laptop', 'studio']), now: NOW })
  const [laptop, studio] = ['laptop', 'studio'].map(id => computers.find(one => one.id === id))
  assert.deepEqual([laptop!.says!.text, laptop!.act, laptop!.why], ['Asks again by itself', 'Approve', 'Legan can’t read Tailscale on Laptop yet. Open it there and allow what macOS asks. Legan asks again by itself.'])
  assert.notEqual(studio!.says!.text, 'Asks again by itself')
})

test('a computer that the person left out stays left out after an old refusal, and a press that failed is said', () => {
  const refused = hub([{ ...caller('laptop'), state: 'refused', refusal: { by: 'hub', reason: 'other_user' } }])
  const setup = plan([entry('laptop', 'left_out', 'removed'), entry('studio', 'joining')])
  const laptop = (failed: Failed) => tableOf({ hub: refused, hubs: [refused], computers: ALL, held: [], plan: setup, failed, now: NOW }).computers.find(({ id }) => id === 'laptop')!
  assert.deepEqual([laptop({}).says!.text, laptop({}).act], ['Left out', 'Add'])
  assert.deepEqual([laptop({ laptop: { text: 'Away.', old: false } }).says!.text, laptop({ laptop: { text: 'Away.', old: false } }).why], ['Couldn’t connect', 'Away.'])
})

test('the setup of another hub says nothing about the computers of this one', () => {
  const other = { ...plan([entry('laptop', 'left_out', 'removed'), entry('studio', 'blocked', 'two_networks')]), hub: { machine: 'mini', state: 'turning_on' as const, reason: null } }
  assert.deepEqual(tiles(hub(), other), tiles(hub(), null))
})

const from = (more: Partial<HubPlanFrom> = {}): HubPlanFrom => ({ machine: 'mini', state: 'on', reason: null, go: true, endedAt: null, stays: false, accounts: {}, missing: [], jobs: [], teammates: 0, ...more })

test('in a move the table says when each computer changes, never that it joins', () => {
  const of = (more: Partial<HubPlanFrom>, on = true) => {
    const setup = { ...plan([entry('laptop', 'joining'), entry('studio', 'joining')]), from: from(more) }
    const { computers } = tableOf({ hub: { ...hub(), on }, hubs: [hub()], computers: [DESKTOP, LAPTOP, { ...STUDIO, status: 'offline' }, { ...LAPTOP, id: 'mini', name: 'Mini' }], held: [], plan: setup, now: NOW })
    return ['laptop', 'studio', 'mini'].map(id => { const { says, act } = computers.find(one => one.id === id)!; return [says!.text, act] })
  }
  assert.deepEqual(of({ go: false }), [['Changes when you move', null], ['Changes when you move', null], ['Your hub now', null]])
  assert.deepEqual(of({}), [['Changes over…', null], ['Changes over when it’s back', null], ['Turns off its hub last', null]])
  assert.deepEqual(of({}, false)[0], ['Changes over when the hub is on', null])
  assert.deepEqual(of({ state: 'off' })[2], ['Its hub is off', null])
  assert.deepEqual(of({ stays: true }), [['Going back…', null], ['Goes back when it’s back online', null], ['Stays a hub of its own', null]])
})

test('neither hub of a move is offered to use the other one, on either page, until its end is seen', () => {
  const hubs = [hub(), { ...hub(), id: 'studio', machine: 'studio' }]
  const beside = (at: number, more: Partial<HubPlanFrom>, callers: Hub['callers'] = []) => {
    const move = { ...plan([entry('laptop', 'joining')]), from: from({ machine: 'studio', ...more }) }
    const one = { ...hubs[at]!, callers }
    const { computers } = tableOf({ hub: one, hubs, computers: ALL, held: [], plan: at === 0 && move.from.endedAt === null ? move : null, move, now: NOW })
    const { state, says, act } = computers.find(({ id }) => id === (at === 0 ? 'studio' : 'desktop'))!
    return [state, says!.text, act]
  }
  assert.deepEqual([{ go: false }, {}, { endedAt: 'x' }, { stays: true }].map(more => beside(1, more)), [['later', 'Your next hub', null], ['later', 'Your next hub', null], ['later', 'Your hub now', null], ['later', 'Your hub now', null]])
  assert.deepEqual([{ endedAt: 'x', state: 'off' as const }, { endedAt: 'x' }].map(more => beside(0, more)), [['later', 'Its hub is off', null], ['later', 'Its hub is still on', null]])
  const refused = { ...caller('desktop'), refusal: { by: 'hub', reason: 'tagged' } as const }
  assert.deepEqual(beside(1, {}, [refused]), ['later', 'Your next hub', null])
  assert.deepEqual(beside(1, {}, [caller('desktop')]), ['joined', 'Connected', null])
})

test('a paused or old computer in a move says what to do, and asking again isn’t offered', () => {
  const move = { from: 'Mini', step: 'over' } as const
  const of = (reason: HubPlanBlocked) => { const { why, act } = standingIn(entry('laptop', 'blocked', reason), LAPTOP, { name: 'Desktop', on: true }, [], move); return [why, act] as const }
  assert.deepEqual(of('paused'), ['Legan is paused on Laptop. Resume it, and Laptop changes over by itself.', null])
  assert.match(of('too_old')[0], /^Legan on Laptop is too old\. /)
  assert.equal(of('too_old')[1], null)
  assert.equal(of('tailscale_stopped')[1], 'Start Tailscale')
})

test('before a move the person sees who changes over, and what happens to one that is left out', () => {
  const before = { hub: { machine: 'desktop', state: 'on', reason: null }, computers: [entry('laptop', 'joining'), entry('studio', 'blocked', 'paused'), entry('mini', 'joining'), entry('desktop', 'joining')] } satisfies HubPlanBefore
  const users = new Set(['laptop', 'studio', 'desktop'])
  const all = moversOf(before, ALL, users, new Set())
  assert.deepEqual(all.map(({ id, joins, may }) => [id, joins, may]), [['laptop', true, true], ['studio', true, true]])
  assert.equal(moversLine(all, 'Mini'), 'Laptop and Studio change over with it. Studio can’t yet, because Legan is paused there.')
  const one = moversOf(before, ALL, users, new Set(['laptop']))
  assert.deepEqual([one[0]!.says, moversLine(one, 'Mini')], ['Has no hub after the move', 'Studio changes over with it. Studio can’t yet, because Legan is paused there. Laptop has no hub after the move.'])
  assert.deepEqual(listFrom(one), { computers: ['studio'], leftOut: ['laptop'] })
  assert.equal(moversLine([], 'Mini'), 'No other computer uses the hub on Mini.')
})
