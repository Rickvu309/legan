import assert from 'node:assert/strict'
import test from 'node:test'
import type { Hub, HubPlan, HubPlanBlocked, HubPlanComputer, HubPlanHubState, HubPlanLeftOut } from '../../../../../shared/index.ts'
import { canLeave, firstStepOf, hubText, joinersLine, joinersOf, namedIn, othersLine, reasonOf, standingIn } from './planFacts.ts'
import { nextOf, readyLine, stepsOf, tableOf } from './tableFacts.ts'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const computer = (id: string, status: 'online' | 'offline' = 'online', os = 'macOS 16.2') => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), os, status, lastSeenAt: NOW.toISOString() })
const DESKTOP = computer('desktop')
const [LAPTOP, STUDIO, MINI, TRAVEL] = [computer('laptop'), computer('studio'), computer('mini', 'offline'), computer('travel', 'online', 'Windows 11')]
const ALL = [DESKTOP, LAPTOP, STUDIO, MINI, TRAVEL]
const entry = (machine: string, state: HubPlanComputer['state'], reason: HubPlanComputer['reason'] = null): HubPlanComputer => ({ machine, state, reason })
const plan = (computers: HubPlanComputer[], state: HubPlanHubState = 'on', reason: HubPlan['hub']['reason'] = null): HubPlan => ({ id: 'plan', hub: { machine: 'desktop', state, reason }, computers, askedAt: NOW.toISOString(), endsAt: NOW.toISOString() })
const hub = (callers: Hub['callers'] = [], on = true): Hub => ({ id: 'desktop', machine: 'desktop', on, address: '100.64.0.9:47820', version: null, callers, accounts: [] })
const caller = (machine: string): Hub['callers'][number] => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null })
const table = (one: Hub, setup: HubPlan | null, computers = ALL) => tableOf({ hub: one, hubs: [one], computers, held: [], plan: setup, now: NOW })
const tiles = (one: Hub, setup: HubPlan | null) => table(one, setup).computers.map(({ id, state, says, act }) => [id, state, says?.text ?? null, act])

const LEFT: HubPlanLeftOut[] = ['windows', 'paused', 'too_old', 'other_hub', 'teammates_hub', 'removed']
const BLOCKED: HubPlanBlocked[] = ['tailscale_stopped', 'tailscale_unreadable', 'two_networks', 'other_user', 'tagged', 'subnet_router', 'not_found', 'tailscale_off', 'other_device', 'removed_on_hub', 'too_old', 'windows_hub']

test('before the press a person reads who will use the hub, who won’t and why, and whom they left out', () => {
  const before = plan([entry('laptop', 'needs_approval'), entry('studio', 'joining'), entry('mini', 'joining'), entry('travel', 'left_out', 'windows')])
  const joiners = (out: string[] = []) => joinersOf(before, ALL, [], new Set(out))
  assert.equal(joinersLine(joiners()), 'Laptop, Studio and Mini will use it. Travel runs Windows, so it stays out.')
  assert.equal(joinersLine(joiners(['mini'])), 'Laptop and Studio will use it. Travel runs Windows, so it stays out. You left out Mini.')
  assert.equal(joinersLine(joiners(['mini', 'laptop', 'studio'])), 'No other computer will use it yet. Travel runs Windows, so it stays out. You left out Laptop, Studio and Mini.')
  assert.deepEqual(joiners().map(({ id, may, says }) => [id, may, says]), [['laptop', true, 'Needs your approval in Tailscale'], ['studio', true, 'Joins by itself'], ['mini', true, 'Joins when it’s back'], ['travel', false, 'Runs Windows. Legan can’t send its work through a hub yet.']])
  assert.deepEqual(namedIn(joiners(['mini'])), ['laptop', 'studio', 'travel'])
  assert.equal(joinersLine([]), 'You have no other computer yet. One that you add later can join then.')
  const uses = joinersOf(plan([entry('laptop', 'joined')]), ALL, [], new Set(['laptop']))
  assert.deepEqual([uses[0]!.may, uses[0]!.joins, namedIn(uses)], [false, true, ['laptop']])
  const many = joinersOf(plan(LEFT.slice(0, 4).map((reason, i) => entry(ALL[i + 1]!.id, 'left_out', reason))), ALL, [], new Set())
  assert.equal(joinersLine(many), 'No other computer will use it yet. 4 others stay out, each for its own reason.')
})

test('every reason has short words and a full sentence, and one this page doesn’t know has words too', () => {
  const of = (state: 'left_out' | 'blocked', reason: string) => standingIn(entry('laptop', state, reason as HubPlanLeftOut), LAPTOP, { name: 'Desktop', on: true })
  for (const reason of LEFT) assert.ok(of('left_out', reason).says!.text && of('left_out', reason).why.endsWith('.'), reason)
  for (const reason of BLOCKED) assert.ok(of('blocked', reason).says!.text && of('blocked', reason).why.endsWith('.') && of('blocked', reason).act, reason)
  assert.deepEqual([of('left_out', 'later').says!.text, of('left_out', 'later').why, of('blocked', 'later').says!.text], ['Left out', 'Laptop can’t join this hub now.', 'Refused'])
  assert.match(of('blocked', 'later').why, /\.$/)
})

test('the table shows the plan: what needs the person first, what goes on by itself, and what stays out', () => {
  const setup = plan([entry('laptop', 'needs_tailscale'), entry('studio', 'needs_approval'), entry('mini', 'joining'), entry('travel', 'left_out', 'windows')])
  assert.deepEqual(tiles(hub(), setup), [['laptop', 'asks', null, 'Install Tailscale'], ['studio', 'asks', null, 'Approve'], ['mini', 'waits', 'Joins when it’s back', null], ['travel', 'unable', 'Runs Windows', null]])
  assert.equal(nextOf(table(hub(), setup).computers)?.id, 'studio')
  assert.deepEqual([stepsOf(table(hub(), setup))[1]!.says, stepsOf(table(hub(), setup))[1]!.act], ['Studio needs your approval, Laptop needs Tailscale first', { does: 'use', machine: 'studio', label: 'Approve Studio' }])
  assert.deepEqual(tiles(hub([caller('studio')]), plan([entry('studio', 'joined'), entry('laptop', 'left_out', 'removed')])).map(one => one.slice(0, 4)), [
    ['studio', 'joined', 'Connected', null], ['laptop', 'offers', 'Taken out', 'Add again'], ['mini', 'offers', 'Left out', 'Add'], ['travel', 'unable', 'Runs Windows', null],
  ])
})

test('a blocked computer stops no other, and one that was left out is offered only when nothing else is to do', () => {
  const setup = plan([entry('laptop', 'blocked', 'two_networks'), entry('studio', 'joining')])
  assert.deepEqual(tiles(hub(), setup).slice(0, 2), [['studio', 'joining', 'Joining…', null], ['laptop', 'refused', 'Other Tailscale network', 'Try again']])
  assert.equal(nextOf(table(hub(), setup).computers)?.id, 'laptop')
  assert.equal(nextOf(table(hub([caller('studio')]), plan([])).computers), undefined)
  assert.equal(nextOf(table(hub(), plan([])).computers)?.id, 'laptop')
  assert.equal(readyLine(table(hub([caller('studio')]), plan([]))), null)
})

test('while the hub is off, a computer waits for it and says so', () => {
  assert.deepEqual(tiles(hub([], false), plan([entry('studio', 'joining')], 'off'))[0], ['studio', 'waits', 'Joins when the hub is on', null])
  assert.deepEqual(tiles(hub(), plan([entry('studio', 'joining')], 'off'))[0], ['studio', 'waits', 'Waits for the setup', null])
  assert.deepEqual(hubText(plan([], 'off'), 'Desktop'), { problem: null, goesOn: false, text: 'The hub on Desktop was turned off, so nothing goes on by itself. Your other computers join when it’s on again.' })
  assert.deepEqual(hubText(plan([], 'on'), 'Desktop'), { problem: null, goesOn: false, text: null })
  assert.match(hubText(plan([], 'blocked', 'port_taken'), 'Desktop').problem!, /^The hub is turned on, but another program on Desktop uses its port/)
  assert.deepEqual((['paused', 'blocks_incoming', 'port_taken', 'too_old'] as const).map(reason => hubText(plan([], 'blocked', reason), 'Desktop').goesOn), [true, true, false, false])
})

test('the first step says one thing: what the person does, or that it goes on by itself', () => {
  const step = (state: HubPlanHubState, reason: HubPlan['hub']['reason'] = null, online = true) => firstStepOf({ machine: 'desktop', state, reason }, 'Desktop', online)
  assert.deepEqual((['needs_tailscale', 'needs_approval', 'turning_on', 'on', 'off'] as const).map(state => [step(state).by, step(state).act]), [['tailscale', null], ['tailscale', null], ['waits', null], ['waits', null], ['press', 'Turn on']])
  assert.match(step('turning_on', null, false).says, /It’s offline\. Wake it/)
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
})
