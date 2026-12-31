import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { HubPlan, HubPlanComputer } from '../../../../shared/index.ts'
import { startModules, type MachineId } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform, untilWaiting } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { PLAN_DAYS } from './hub-plan.ts'
import { LATEST_RUNNER_VERSION, machines } from './index.ts'
import { by, LOCKS, NET, OLD, OTHER_NET, setup, type Bench, type Runner } from './testing/hubPlan.ts'

const DAY_MS = 24 * 60 * 60_000

class Stopped extends Error {}

const isDone = (one: HubPlan | null) => one === null

const seen = (it: Runner, state: HubPlanComputer['state'], reason: HubPlanComputer['reason'] = null): HubPlanComputer => ({ machine: it.machineId, state, reason })

test('one press sets up everything when Tailscale works everywhere, and the plan is gone at the end', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  assert.deepEqual(await s.before(desktop), { hub: { machine: desktop.machineId, state: 'turning_on', reason: null }, computers: [seen(laptop, 'joining'), seen(studio, 'joining')] })
  assert.deepEqual([await s.plan(), await s.requests(), await s.joins()], [null, [], []])
  const now = await s.started(desktop, [laptop, studio])
  const askedAt = s.platform.clock.now()
  assert.deepEqual(now && { ...now, id: '' }, {
    id: '', hub: { machine: desktop.machineId, state: 'turning_on', reason: null }, computers: [seen(laptop, 'joining'), seen(studio, 'joining')],
    press: now?.press, askedAt: askedAt.toISOString(), endsAt: new Date(askedAt.getTime() + PLAN_DAYS * DAY_MS).toISOString(),
  })
  assert.deepEqual(await s.plan(), now)
  await s.go(all)
  assert.deepEqual([await s.plan(), await s.joinedTo(desktop), desktop.turnOns, await s.everJoins()], [null, [laptop.machineId, studio.machineId], 1, 2])
  assert.equal((await s.platform.db.query('select 1 from machines_hub_plans')).rowCount, 0)
})

test('three computers without Tailscale: each goes on by itself after its approval, in any order', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  Object.assign(desktop, { tailscale: 'signed_out' })
  Object.assign(laptop, { tailscale: 'missing' })
  Object.assign(studio, { tailscale: 'needs_approval' })
  await s.go(all, 1)
  await s.started(desktop, [laptop, studio])
  await s.go(all, 2)
  assert.deepEqual([await s.says(), await s.requests()], [[['needs_approval', null], ['needs_tailscale', null], ['needs_approval', null]], []])
  studio.tailscale = 'running'
  await s.go(all, 2)
  assert.deepEqual([await s.says(), await s.joins()], [[['needs_approval', null], ['needs_tailscale', null], ['joining', null]], []])
  desktop.tailscale = 'running'
  await s.go(all)
  assert.deepEqual([await s.says(), desktop.turnOns], [[['on', null], ['needs_tailscale', null], ['joined', null]], 1])
  laptop.tailscale = 'signed_out'
  await s.go(all, 2)
  assert.deepEqual(await s.says(), [['on', null], ['needs_approval', null], ['joined', null]])
  laptop.tailscale = 'running'
  await s.go(all)
  assert.deepEqual([await s.plan(), await s.everJoins()], [null, 2])
})

for (const [what, aways, says] of [['server', [0], true], ['hub', [0, 90_000, 20 * 60_000], true], ['hub of an older runner', [0, 90_000, 20 * 60_000], false], ['computer', [0, 20 * 60_000], true]] as const)
  test(`stopped after any step, the ${what} goes on where it was, and no step is done twice`, async t => {
  const s = await setup(t)
  let stops = 0
  let tries = 0
  for (const awayMs of aways) for (let nth = 1; nth < 20; nth++) {
    const names = `${what} after ${nth}, away for ${awayMs}`
    const [desktop, laptop] = [await s.pair(`Desktop ${awayMs} ${nth}`), await s.pair(`Laptop ${awayMs} ${nth}`)]
    const both = [desktop, laptop]
    desktop.says = says
    const settle = async (rounds: number) => { for (let i = 0; i < rounds && await s.plan(); i++) await s.go(both, 1) }
    await s.go(both, 1)
    await s.started(desktop, [laptop])
    const before = await s.everJoins() ?? 0
    let left = nth
    const target = what === 'computer' ? laptop : desktop
    const step = () => { if (--left === 0) throw new Stopped() }
    for (let round = 0; round < 12; round++) {
      if (left <= 0 || !await s.plan()) break
      for (const one of both) {
        try {
          await s.beat(one, what === 'server' || one === target ? step : undefined)
        } catch (error) {
          if (!(error instanceof Stopped)) throw error
          stops++
          if (what === 'server') await s.newServer()
          for (let i = 0; i < (awayMs ? 3 : 0); i++) {
            s.away(awayMs / 3)
            await s.go(both.filter(it => it !== target), 1)
          }
        }
      }
      s.away(1000)
    }
    if (left > 0) break
    await settle(6)
    for (let i = 0; i < 2 && await s.plan(); i++) {
      s.away(30_000)
      await settle(3)
    }
    if (await s.plan()) {
      const hub = (await s.plan())?.hub
      assert.deepEqual([names, hub?.state, hub?.reason, desktop.turnOns, desktop.left], [names, says ? 'off' : 'blocked', says ? null : 'no_answer', 0, null])
      assert.ok(says || awayMs > 5 * 60_000, names)
      tries++
      await s.again(desktop)
      await settle(6)
    }
    assert.deepEqual([names, await s.says(), await s.joinedTo(desktop), desktop.turnOns, (await s.everJoins() ?? 0) - before], [names, null, [laptop.machineId], 1, 1])
  }
  assert.ok(stops >= 4 * aways.length, `${stops} stops`)
  assert.equal(tries, what === 'computer' ? 0 : says ? aways.length : 1)
})

test('two tabs or two servers at the same moment make one plan and one request, and each computer joins once', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  const other = await s.secondServer()
  const both = await Promise.all([s.app, other.app, s.app, other.app].map(app => s.start(desktop, [laptop, studio], s.person.headers, app)))
  assert.deepEqual(both.map(({ status }) => status), [200, 200, 200, 200])
  assert.equal(new Set(both.map(({ body }) => (body as { plan: HubPlan }).plan.id)).size, 1)
  assert.equal((await s.requests()).length, 1)
  const [request] = await s.requests()
  await Promise.all(all.flatMap(one => [s.poll(one), s.poll(one, other.app)]))
  assert.deepEqual(await s.requests(), [request])
  desktop.on = true
  await Promise.all(Array.from({ length: 4 }, () => all.flatMap(one => [s.poll(one), s.poll(one, other.app)])).flat())
  assert.deepEqual([(await s.joins()).length, await s.everJoins()], [2, 2])
})

test('an "again" from two servers at the same moment asks once, and one that comes while the hub works asks nothing', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  desktop.fails = 'port_taken'
  await s.started(desktop, [laptop])
  await s.go(all, 2)
  const [first] = await s.requests()
  assert.deepEqual(await s.says(), [['blocked', 'port_taken'], ['joining', null]])
  const other = await s.secondServer()
  assert.deepEqual((await Promise.all([s.again(desktop), s.again(desktop, other.app), s.again(undefined, other.app)])).map(({ status }) => status), [200, 200, 200])
  const [second] = await s.requests()
  assert.notEqual(second?.id, first?.id)
  await s.again(desktop)
  assert.deepEqual(await s.requests(), [second])
  await s.go(all, 4)
  assert.deepEqual([await s.says(), await s.requests()], [[['blocked', 'port_taken'], ['joining', null]], [second]])
})

test('a press that keeps the computer of the hub on is no word about its hub, and the plan goes on', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  desktop.tailscale = 'signed_out'
  await s.beat(desktop)
  await s.started(desktop, [laptop])
  for (const action of ['keep_awake', 'start_after_restart']) {
    assert.equal((await s.turn(desktop, action)).status, 202)
    assert.deepEqual(await s.says(), [['needs_approval', null], ['joining', null]])
    s.away(61_000)
    await s.beat(desktop)
  }
  desktop.tailscale = 'running'
  await s.go(all)
  assert.deepEqual([await s.plan(), desktop.turnOns, await s.joinedTo(desktop)], [null, 1, [laptop.machineId]])
})

test('a hub that a person turned off is never turned on again by the plan, whatever the reports say', async t => {
  for (const how of ['by the terminal', 'by Router', 'before it was up', 'in a poll that Legan missed'] as const) {
    const s = await setup(t)
    const { desktop, laptop, studio, all } = await s.three()
    laptop.tailscale = 'signed_out'
    await s.go(all, 1)
    if (how === 'before it was up') desktop.fails = 'turned_off'
    await s.started(desktop, [laptop, studio])
    await s.go(all)
    if (how === 'by Router') {
      s.away(1000)
      assert.equal((await s.turn(desktop, 'hub_off')).status, 202)
      await s.go(all, 1)
      assert.equal(desktop.on, false)
    }
    desktop.on = false
    desktop.fails = null
    const turnOns = desktop.turnOns
    const asked = (await s.requests()).filter(({ action }) => action === 'hub_on')
    if (how === 'in a poll that Legan missed') await s.platform.db.query('update machines_hub_plans set on_from = press')
    for (const change of [{}, { tailscale: 'stopped' }, { tailscale: 'running' }, { net: OTHER_NET }, { net: NET }] as const) {
      Object.assign(desktop, change)
      s.away(70_000)
      await s.go(all, 2)
    }
    laptop.tailscale = 'running'
    await s.go(all, 3)
    s.away(6 * 60_000)
    await s.go(all, 3)
    assert.deepEqual([how, desktop.turnOns, (await s.requests()).filter(({ action }) => action === 'hub_on')], [how, turnOns, asked])
    assert.deepEqual([how, (await s.says())?.slice(0, 2)], [how, [['off', null], ['joining', null]]])
    if (how === 'by the terminal') {
      desktop.on = true
      await s.go(all)
      assert.equal(await s.plan(), null)
      continue
    }
    assert.equal((await s.again()).status, 200)
    await s.go(all, 2)
    assert.equal(desktop.turnOns, turnOns)
    await s.again(desktop)
    await s.go(all)
    assert.deepEqual([how, await s.plan(), desktop.turnOns], [how, null, turnOns + 1])
  }
})

test('a hub that is set to off after a turn-on began is not turned on again by itself, also when the answer never came, but by "Try again"', async t => {
  for (const comes of ['within a minute', 'within five minutes', 'days later'] as const) {
    const s = await setup(t)
    const { desktop, laptop, all } = await s.three()
    await s.started(desktop, [laptop])
    const [asked] = await s.requests()
    assert.ok(asked)
    await s.poll(desktop)
    assert.equal((await s.call('POST', '/runner/hub/requests/start', by(desktop), { request: asked.id })).status, 200)
    desktop.left = asked.id
    await s.poll(desktop)
    desktop.left = null
    s.away(comes === 'within a minute' ? 1000 : comes === 'days later' ? 3 * DAY_MS : 70_000)
    for (const change of [{}, { net: OTHER_NET }, { net: NET }, { says: false }]) {
      Object.assign(desktop, change)
      await s.go(all, 2)
      s.away(61_000)
    }
    await s.go(all, 2)
    assert.deepEqual([comes, (await s.says())?.[0], desktop.turnOns, await s.requests()], [comes, ['off', null], 0, [asked]])
    await s.again()
    assert.deepEqual(await s.requests(), [asked])
    await s.again(desktop)
    await s.go(all)
    assert.deepEqual([comes, await s.plan(), desktop.turnOns], [comes, null, 1])
  }
})

test('while the hub’s computer still works on a request, a changed network asks for nothing more', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  Object.assign(desktop, { fails: 'no_tailscale', says: false })
  await s.started(desktop, [laptop])
  await s.go(all, 2)
  const asked = await s.requests()
  Object.assign(desktop, { net: OTHER_NET, left: `hrq_${randomUUID()}` })
  await s.poll(desktop)
  await s.poll(laptop)
  assert.deepEqual(await s.requests(), asked)
  desktop.left = null
  await s.poll(desktop)
  assert.notDeepEqual(await s.requests(), asked)
})

test('a hub that is set to on is asked again when its answer got lost', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  await s.started(desktop, [laptop])
  const [asked] = await s.requests()
  await s.poll(desktop)
  await s.call('POST', '/runner/hub/requests/start', by(desktop), { request: asked?.id })
  desktop.setOn = true
  s.away(70_000)
  await s.go(all)
  assert.deepEqual([await s.plan(), desktop.turnOns], [null, 1])
})

test('an "off" that a person pressed in Router ends the plan’s wish, also when the hub never ran and its computer is connected again', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  Object.assign(desktop, { fails: 'no_tailscale', says: false })
  await s.started(desktop, [laptop])
  await s.go(all, 3)
  assert.deepEqual((await s.says())?.[0], ['blocked', 'no_tailscale'])
  assert.equal((await s.turn(desktop, 'hub_off')).status, 202)
  desktop.fails = null
  desktop.net = OTHER_NET
  await s.go(all, 4)
  assert.deepEqual([(await s.says())?.[0], desktop.turnOns], [['off', null], 0])
  const next = await s.pair('Desktop', { previousToken: desktop.token })
  await s.go([next, laptop], 4)
  assert.deepEqual([(await s.plan())?.hub, next.turnOns], [{ machine: next.machineId, state: 'off', reason: null }, 0])
})

test('a hub that ran and was turned off on its computer while it was paused stays off when it is resumed', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  const pause = (paused: boolean) => s.call('PUT', `/machines/${desktop.machineId}/paused`, s.person.headers, { paused })
  await pause(true)
  await s.started(desktop, [laptop])
  for (const on of [true, false]) {
    desktop.on = on
    await s.go(all, 2)
  }
  assert.deepEqual((await s.says())?.[0], ['blocked', 'paused'])
  await pause(false)
  await s.go(all, 3)
  assert.deepEqual([(await s.says())?.[0], desktop.turnOns, await s.requests()], [['off', null], 0, []])
})

test('a hub’s computer that has never reported yet is turned on at its first report, and a computer joins once Legan knows its network', async t => {
  const s = await setup(t)
  const [desktop, laptop] = [await s.pair('Desktop'), await s.pair('Laptop')]
  laptop.sees = false
  await s.started(desktop, [laptop])
  s.away(1000)
  await s.go([desktop, laptop])
  assert.deepEqual([await s.says(), desktop.turnOns, await s.joins()], [[['on', null], ['joining', null]], 1, []])
  laptop.sees = true
  await s.go([desktop, laptop])
  assert.deepEqual([await s.plan(), await s.joinedTo(desktop)], [null, [laptop.machineId]])
})

test('"Try again" on a computer that isn’t out doesn’t bring it back when it is taken out later', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  studio.tailscale = 'signed_out'
  laptop.net = OTHER_NET
  await s.go(all, 1)
  await s.started(desktop, [laptop, studio])
  await s.go(all, 2)
  await s.again(laptop)
  await s.joinToday(laptop, desktop)
  await s.go(all, 3)
  assert.deepEqual((await s.says())?.[1], ['joined', null])
  await s.stopToday(laptop)
  laptop.net = NET
  await s.go(all, 3)
  assert.deepEqual([(await s.says())?.[1], await s.joinedTo(desktop)], [['left_out', 'removed'], []])
})

test('an older runner’s turn-on that nobody answered is repeated three times at most, only while the runner doesn’t work on it, and never after a while', async t => {
  const s = await setup(t)
  const { desktop, laptop } = await s.three()
  desktop.says = false
  await s.started(desktop, [laptop])
  const claimed: string[] = []
  const claims = async () => {
    for (const command of await s.poll(desktop)) {
      if (command.type !== 'hub_request') continue
      assert.equal((await s.call('POST', '/runner/hub/requests/start', by(desktop), { request: command.request })).status, 200)
      claimed.push(command.request)
    }
  }
  await claims()
  desktop.left = claimed[0] ?? null
  s.away(70_000)
  await claims()
  await s.poll(laptop)
  assert.deepEqual([claimed.length, await s.says()], [1, [['turning_on', null], ['joining', null]]])
  desktop.left = null
  for (let i = 0; i < 6; i++) {
    await claims()
    s.away(61_000)
  }
  await claims()
  assert.deepEqual([new Set(claimed).size, await s.says()], [4, [['blocked', 'no_answer'], ['joining', null]]])
  await s.again(desktop)
  await claims()
  s.away(6 * 60_000)
  for (let i = 0; i < 3; i++) await claims()
  assert.deepEqual([new Set(claimed).size, await s.says()], [5, [['blocked', 'no_answer'], ['joining', null]]])
})

test('an older runner’s hub that couldn’t turn on is asked again when its network changes, once, and not when its setting may be on; a newer one waits for the person', async t => {
  for (const [reason, more, says] of [['no_tailscale', 1, false], ['no_tailscale', 0, true], ['port_taken', 0, false], ['port_taken', 0, true], ['waits_for_tailscale', 0, false], ['service_refused', 0, false]] as const) {
    const s = await setup(t)
    const { desktop, laptop, all } = await s.three()
    Object.assign(desktop, { fails: reason, says, setOn: more === 0 && reason !== 'no_tailscale' })
    await s.started(desktop, [laptop])
    await s.beat(desktop)
    await s.poll(desktop)
    assert.deepEqual((await s.says())?.[0], ['blocked', reason])
    await s.go(all, 3)
    const ids = new Set((await s.requests()).map(({ id }) => id))
    assert.deepEqual([ids.size, await s.says()], [1, [['blocked', reason], ['joining', null]]])
    desktop.tailscale = 'stopped'
    await s.go(all, 2)
    assert.deepEqual(await s.says(), [['blocked', 'tailscale_stopped'], ['joining', null]])
    desktop.tailscale = 'running'
    for (let i = 0; i < 4; i++) {
      await s.go(all, 1)
      for (const { id } of await s.requests()) ids.add(id)
    }
    assert.deepEqual([reason, ids.size, (await s.says())?.[0]], [reason, 1 + more, ['blocked', reason]])
    desktop.fails = null
    await s.again()
    await s.go(all)
    assert.deepEqual([reason, await s.plan(), desktop.turnOns], [reason, null, 1])
  }
})

test('a join that was refused is not tried again with the same facts, but when they change or the person says so', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  studio.tailscale = 'signed_out'
  desktop.refuses = 'other_user'
  await s.go(all, 1)
  await s.started(desktop, [laptop, studio])
  await s.go(all)
  assert.deepEqual([await s.says(), await s.everJoins()], [[['on', null], ['blocked', 'other_user'], ['needs_approval', null]], 1])
  await s.go(all, 8)
  assert.equal(await s.everJoins(), 1)
  laptop.net = OTHER_NET
  await s.go(all, 3)
  assert.deepEqual([(await s.says())?.[1], await s.everJoins()], [['blocked', 'two_networks'], 1])
  laptop.net = NET
  await s.go(all, 6)
  assert.deepEqual([(await s.says())?.[1], await s.everJoins()], [['blocked', 'other_user'], 2])
  desktop.refuses = null
  await s.go(all, 3)
  assert.equal(await s.everJoins(), 2)
  await s.again(laptop)
  await s.go(all, 3)
  assert.deepEqual([(await s.says())?.[1], await s.everJoins()], [['joined', null], 3])
  desktop.turnsAway = [...desktop.letIn]
  await s.go(all, 5)
  assert.deepEqual((await s.says())?.[1], ['blocked', 'other_user'])
})

test('the page finds the plan where it was, on any device', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  laptop.tailscale = 'missing'
  await s.go(all, 1)
  const plan = await s.started(desktop, [laptop])
  await s.go(all)
  const at = await s.plan()
  assert.equal(at?.id, plan?.id)
  await s.newServer()
  assert.deepEqual(await s.plan(), at)
  const { records } = (await s.call('GET', '/sync/snapshot', s.person.headers)).body as { records: Array<{ collection: string; data: object }> }
  assert.deepEqual(records.filter(({ collection }) => collection === 'hubPlans').map(({ data }) => data), [{ hub: at?.hub, computers: at?.computers, press: at?.press, askedAt: at?.askedAt, endsAt: at?.endsAt }])
})

test('a computer that is off joins when it is back, days later too, and after thirty days the plan drops it', async t => {
  for (const days of [PLAN_DAYS - 1, PLAN_DAYS]) for (const swept of [true, false]) {
    const s = await setup(t)
    const { desktop, laptop, studio } = await s.three()
    s.away(10 * 60_000)
    await s.started(desktop, [laptop, studio])
    await s.go([desktop, studio])
    assert.deepEqual([await s.says(), await s.joinedTo(desktop)], [[['on', null], ['joining', null], ['joined', null]], [studio.machineId]])
    assert.equal((await s.joins()).length, 1)
    s.away(days * DAY_MS)
    if (swept) await s.handle.sweep()
    await s.go([laptop, desktop, studio])
    assert.deepEqual([days, isDone(await s.plan()), await s.joinedTo(desktop)], [days, true, days < PLAN_DAYS ? [laptop.machineId, studio.machineId] : [studio.machineId]])
  }
})

test('a join that is still open when the plan ends after thirty days, or is cancelled, is taken back; a joined computer and the hub stay', async t => {
  for (const how of ['cancel', 'days'] as const) {
    const s = await setup(t)
    const { desktop, laptop, studio } = await s.three()
    await s.started(desktop, [laptop, studio])
    await s.beat(desktop)
    await s.poll(desktop)
    await s.poll(laptop)
    await s.go([desktop, studio], 3)
    assert.deepEqual((await s.joins()).map(({ state }) => state), ['asked', 'joined'])
    const id = (await s.plan())?.id
    if (how === 'cancel') for (let i = 0; i < 2; i++) assert.equal((await s.call('DELETE', `/hub-plan/${id}`, s.person.headers)).status, 204)
    else {
      s.away(PLAN_DAYS * DAY_MS)
      await s.handle.sweep()
    }
    assert.deepEqual([await s.plan(), await s.joins()], [null, [{ caller_id: studio.machineId, hub_id: desktop.machineId, state: 'joined' }]])
    await s.go([desktop, laptop, studio])
    assert.deepEqual([desktop.on, await s.joinedTo(desktop)], [true, [studio.machineId]])
    if (how === 'cancel') assert.deepEqual([(await s.call('POST', `/hub-plan/${id}/again`, s.person.headers, {})).code, (await s.before(desktop)).computers[0]], ['hub_plan_gone', seen(laptop, 'joining')])
  }
})

test('a computer that uses another hub is not moved, and today’s press for this hub counts as joined', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  const mini = await s.pair('Mini')
  studio.on = true
  mini.uses = { mark: 'guest_mini', name: 'Mira', state: 'answers', forms: [] }
  const every = [...all, mini]
  await s.go(every, 1)
  assert.equal((await s.joinToday(laptop, studio)).status, 200)
  await s.go(every, 2)
  assert.deepEqual((await s.before(desktop)).computers, [seen(laptop, 'left_out', 'other_hub'), seen(studio, 'joining'), seen(mini, 'left_out', 'teammates_hub')])
  studio.tailscale = 'signed_out'
  await s.go(every, 1)
  await s.started(desktop, [laptop, studio, mini])
  await s.go(every)
  assert.deepEqual([await s.says(), await s.joinedTo(studio)], [[['on', null], ['left_out', 'other_hub'], ['needs_approval', null], ['left_out', 'teammates_hub']], [laptop.machineId]])
  assert.equal((await s.joinToday(laptop, desktop)).status, 200)
  await s.go(every, 3)
  assert.deepEqual([(await s.says())?.[1], await s.joinedTo(desktop)], [['joined', null], [laptop.machineId]])
})

test('a computer that was taken out of this hub on purpose isn’t added again, during the plan or by a later one', async t => {
  for (const where of ['Router', 'the hub'] as const) {
    const s = await setup(t)
    const { desktop, laptop, studio, all } = await s.three()
    studio.tailscale = 'signed_out'
    await s.go(all, 1)
    await s.started(desktop, [laptop, studio])
    await s.go(all)
    if (where === 'Router') assert.equal((await s.stopToday(laptop)).status, 204)
    else await s.call('POST', '/runner/hub/answer', by(desktop), { join: desktop.letIn[0], refused: 'removed_on_hub' })
    laptop.net = OTHER_NET
    await s.go(all, 2)
    laptop.net = NET
    await s.go(all)
    assert.deepEqual([where, (await s.says())?.[1], await s.joinedTo(desktop)], [where, ['left_out', 'removed'], []])
    await s.call('DELETE', `/hub-plan/${(await s.plan())?.id}`, s.person.headers)
    assert.deepEqual((await s.before(desktop)).computers[0], seen(laptop, 'left_out', 'removed'))
    if (where === 'the hub') {
      await s.joinToday(laptop, desktop)
      await s.go(all, 2)
      await s.call('POST', '/runner/hub/answer', by(desktop), { join: desktop.letIn.at(-1), refused: 'removed_on_hub' })
      await s.platform.db.query('delete from machines_hub_taken_out')
    }
    await s.started(desktop, where === 'Router' ? [studio] : [laptop, studio])
    await s.go(all)
    assert.deepEqual([(await s.says())?.at(where === 'Router' ? 2 : 1) ?? ['left_out', 'removed'], await s.joinedTo(desktop)], [['left_out', 'removed'], []])
    if (where === 'Router') await s.started(desktop, [laptop, studio])
    else await s.again(laptop)
    await s.go(all)
    assert.deepEqual([(await s.says())?.[1], await s.joinedTo(desktop)], [['joined', null], [laptop.machineId]])
  }
})

test('a computer that an earlier version of the server took out of the hub isn’t added again, and "Try again" brings it back', async t => {
  for (const how of ['the plan', 'the person'] as const) {
    const s = await setup(t)
    const { desktop, laptop, studio, all } = await s.three()
    studio.tailscale = 'signed_out'
    desktop.on = how === 'the person'
    await s.go(all, 1)
    if (how === 'the person') {
      await s.joinToday(laptop, desktop)
      await s.go(all, 3)
    }
    await s.started(desktop, [laptop, studio])
    await s.go(all)
    assert.deepEqual([how, await s.joinedTo(desktop)], [how, [laptop.machineId]])
    await s.platform.db.query('delete from machines_hub_joins where caller_id = $1', [laptop.machineId])
    await s.go(all)
    assert.deepEqual([how, (await s.says())?.[1], await s.joins(), await leftOutOf(s, desktop)], [how, ['left_out', 'removed'], [], [laptop.machineId]])
    await s.again(laptop)
    await s.go(all)
    assert.deepEqual([how, (await s.says())?.[1], await s.joinedTo(desktop)], [how, ['joined', null], [laptop.machineId]])
  }
})

test('a join that ends because its hub was removed or connected again isn’t taken for a computer that was taken out', async t => {
  for (const how of ['removed', 'connected again'] as const) {
    const s = await setup(t)
    const { desktop, laptop, studio, all } = await s.three()
    const mini = await s.pair('Mini')
    mini.tailscale = 'signed_out'
    await s.go([...all, mini], 1)
    await s.started(desktop, [laptop, mini])
    await s.go([...all, mini])
    assert.deepEqual([how, await s.joinedTo(desktop)], [how, [laptop.machineId]])
    let hub = studio
    if (how === 'removed') {
      studio.tailscale = 'signed_out'
      await s.go([studio], 1)
      await s.started(studio, [laptop, mini])
      await s.call('DELETE', `/machines/${desktop.machineId}`, s.person.headers)
      studio.tailscale = 'running'
    } else hub = await s.pair('Desktop', { previousToken: desktop.token })
    await s.go([hub, laptop, mini])
    if ((await s.says())?.[0]?.[0] !== 'on') await s.again(hub)
    await s.go([hub, laptop, mini])
    assert.deepEqual([how, await s.says(), await s.joinedTo(hub)], [how, [['on', null], ['joined', null], ['needs_approval', null]], [laptop.machineId]])
  }
})

test('a computer that joined by the person’s own press stays there when the plan goes to another hub', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  const mini = await s.pair('Mini')
  mini.tailscale = 'signed_out'
  desktop.on = true
  await s.go([...all, mini], 1)
  await s.joinToday(laptop, desktop)
  await s.go([...all, mini], 3)
  await s.started(desktop, [laptop, mini])
  await s.go([...all, mini], 3)
  await s.started(studio, [laptop, mini])
  await s.go([...all, mini])
  assert.deepEqual([(await s.says())?.find(([state]) => state === 'left_out'), await s.joinedTo(desktop)], [['left_out', 'other_hub'], [laptop.machineId]])
})

test('a computer that is added to Legan later doesn’t join by itself, and joins when the person adds it to the plan', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  studio.tailscale = 'signed_out'
  await s.go(all, 1)
  const plan = await s.started(desktop, [laptop, studio])
  const mini = await s.pair('Mini')
  await s.go([...all, mini])
  assert.deepEqual([(await s.plan())?.computers.length, await s.joinedTo(desktop)], [2, [laptop.machineId]])
  assert.deepEqual((await s.before(desktop)).computers.at(-1), seen(mini, 'joining'))
  assert.equal((await s.started(desktop, [laptop, mini]))?.id, plan?.id)
  await s.go([...all, mini])
  assert.deepEqual([await s.plan(), await s.joinedTo(desktop), desktop.turnOns, await s.everJoins()], [null, [laptop.machineId, mini.machineId], 1, 2])
})

test('a computer on another network says so, and the others go on', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  laptop.net = OTHER_NET
  await s.go(all, 1)
  await s.started(desktop, [laptop, studio])
  await s.go(all)
  assert.deepEqual([await s.says(), await s.everJoins()], [[['on', null], ['blocked', 'two_networks'], ['joined', null]], 1])
  laptop.net = NET
  await s.go(all)
  assert.deepEqual([await s.plan(), await s.everJoins()], [null, 2])
})

test('Windows, paused and too old computers are left out with the reason, and go on when that changes while the plan is open', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  const [travel, attic] = [await s.pair('Travel', { os: 'Windows 11' }), await s.pair('Attic')]
  attic.version = OLD
  laptop.tailscale = 'stopped'
  const every = [...all, travel, attic]
  await s.go(every, 1)
  const pause = (paused: boolean) => s.call('PUT', `/machines/${studio.machineId}/paused`, s.person.headers, { paused })
  await pause(true)
  await s.started(desktop, [laptop, studio, travel, attic])
  await s.go(every)
  assert.deepEqual(await s.says(), [['on', null], ['blocked', 'tailscale_stopped'], ['left_out', 'paused'], ['left_out', 'windows'], ['left_out', 'too_old']])
  await pause(false)
  assert.deepEqual((await s.says())?.[2], ['joining', null])
  attic.version = LATEST_RUNNER_VERSION
  await s.go(every)
  assert.deepEqual((await s.says())?.slice(1), [['blocked', 'tailscale_stopped'], ['joined', null], ['left_out', 'windows'], ['joined', null]])
  laptop.tailscale = 'running'
  await s.go(every)
  assert.equal(await s.plan(), null)
  assert.equal((await s.start(travel, [laptop])).code, 'windows_hub')
  assert.deepEqual((await s.before(travel)).hub, { machine: travel.machineId, state: 'blocked', reason: 'windows' })
})

test('a hub that is paused, too old or closed to others says so, and goes on when that is over', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  const pause = (paused: boolean) => s.call('PUT', `/machines/${desktop.machineId}/paused`, s.person.headers, { paused })
  await pause(true)
  desktop.version = '0.2.200'
  desktop.blocks = true
  await s.go(all, 1)
  await s.started(desktop, [laptop])
  const hub = async () => { await s.go(all, 2); return (await s.plan())?.hub.reason }
  assert.equal(await hub(), 'paused')
  await pause(false)
  assert.equal(await hub(), 'blocks_incoming')
  desktop.blocks = false
  assert.deepEqual([await hub(), await s.requests()], ['too_old', []])
  desktop.version = LATEST_RUNNER_VERSION
  await s.go(all)
  assert.deepEqual([await s.plan(), desktop.turnOns], [null, 1])
})

test('joining waits while the hub is off in the middle, and goes on when it is back', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  laptop.tailscale = 'signed_out'
  await s.go(all, 1)
  await s.started(desktop, [laptop, studio])
  await s.go(all)
  desktop.on = false
  laptop.tailscale = 'running'
  await s.go(all)
  assert.deepEqual([await s.says(), await s.everJoins()], [[['off', null], ['joining', null], ['joined', null]], 1])
  Object.assign(desktop, { on: true, blocks: true })
  await s.go(all)
  assert.deepEqual([await s.says(), await s.everJoins()], [[['blocked', 'blocks_incoming'], ['joining', null], ['joined', null]], 1])
  desktop.blocks = false
  await s.go(all)
  assert.deepEqual([await s.plan(), await s.joinedTo(desktop), desktop.turnOns], [null, [laptop.machineId, studio.machineId], 1])
})

test('another hub in the middle starts the plan again for it, moves what this plan had joined, and leaves the first hub on', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  const mini = await s.pair('Mini')
  mini.tailscale = 'signed_out'
  const every = [...all, mini]
  await s.go(every, 1)
  const first = await s.started(desktop, [laptop, studio, mini])
  await s.go(every)
  assert.deepEqual(await s.joinedTo(desktop), [laptop.machineId, studio.machineId])
  assert.deepEqual((await s.before(studio)).computers.map(({ state }) => state), ['joining', 'joining', 'needs_approval'])
  const second = await s.started(studio, [desktop, laptop, mini])
  assert.notEqual(second?.id, first?.id)
  assert.equal((await s.call('POST', `/hub-plan/${first?.id}/again`, s.person.headers, {})).code, 'hub_plan_gone')
  await s.call('DELETE', `/hub-plan/${first?.id}`, s.person.headers)
  await s.go(every)
  assert.deepEqual([await s.says(), await s.joinedTo(studio), await s.joinedTo(desktop), desktop.on, studio.turnOns], [[['on', null], ['joined', null], ['joined', null], ['needs_approval', null]], [desktop.machineId, laptop.machineId], [], true, 1])
  mini.tailscale = 'running'
  await s.go(every)
  assert.equal(await s.plan(), null)
})

test('two people in one workspace set up hubs at the same time and never see or touch each other’s computers', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  const mira = await testSignIn(s.app, s.platform)
  const [attic, cellar] = [await s.pair('Attic', { owner: mira.accountId }), await s.pair('Cellar', { owner: mira.accountId })]
  const every = [...all, attic, cellar]
  await s.go(every, 1)
  assert.equal((await s.before(desktop)).computers.length, 2)
  await s.started(desktop, [laptop])
  await s.platform.db.query("insert into machines_hub_plans (id, account_id, person, hub_id, asked_at, on_from) values ($1, $2, $3, $4, $5, 1)", [`hpl_${randomUUID()}`, s.person.accountId, mira.accountId, attic.machineId, s.platform.clock.now()])
  await s.platform.db.query('insert into machines_hub_plan_computers (plan_id, machine_id, account_id) select id, unnest($2::text[]), account_id from machines_hub_plans where person = $1', [mira.accountId, [cellar.machineId, laptop.machineId]])
  await Promise.all(every.map(one => s.poll(one)))
  const [mine, theirs] = [await s.plans(), await s.plans(mira.accountId)]
  assert.deepEqual([mine.length, theirs.length], [1, 1])
  for (const { machineId } of [attic, cellar]) assert.ok(!JSON.stringify(mine).includes(machineId))
  for (const { machineId } of all) assert.ok(!JSON.stringify(theirs).includes(machineId))
  await s.go(every)
  assert.deepEqual([await s.joinedTo(desktop), await s.joinedTo(attic)], [[laptop.machineId], [cellar.machineId]])
})

test('a computer of somebody else is the same "not found" as one that doesn’t exist, and nothing of it is named', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio } = await s.three()
  const mira = await testSignIn(s.app, s.platform)
  const theirs = await s.pair('Secret attic', { owner: mira.accountId })
  await s.go([theirs, studio], 1)
  assert.equal((await s.call('DELETE', `/machines/${studio.machineId}`, s.person.headers)).status, 204)
  const nobody = { ...theirs, machineId: `mach_${'0'.repeat(26)}` as MachineId }
  const plan = await s.started(desktop, [laptop])
  const asks = (it: Runner) => [
    s.call('GET', `/machines/${it.machineId}/hub/plan`, s.person.headers), s.start(it, [laptop]), s.start(desktop, [laptop, it]), s.start(desktop, [laptop], s.person.headers, s.app, [it]),
    s.call('POST', `/hub-plan/${plan?.id}/again`, s.person.headers, { machine: it.machineId }),
  ]
  const missing = await Promise.all(asks(nobody))
  for (const { status, code } of missing) assert.deepEqual([status, code], [404, 'computer_not_found'])
  for (const it of [theirs, studio]) assert.deepEqual(await Promise.all(asks(it)), missing)
  const answers = JSON.stringify([await s.before(desktop), await s.plan()])
  for (const word of [theirs.machineId, theirs.name, studio.machineId]) assert.ok(!answers.includes(word))
  assert.equal((await s.plan())?.id, plan?.id)
  assert.equal((await s.call('POST', `/hub-plan/${plan?.id}/again`, mira.headers, {})).code, 'hub_plan_gone')
  await s.call('DELETE', `/hub-plan/${plan?.id}`, mira.headers)
  assert.equal((await s.plan())?.id, plan?.id)
})

test('a computer that is removed leaves the plan, a removed hub ends it, and one that is connected again keeps its place', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  for (const one of all) one.tailscale = 'signed_out'
  await s.go(all, 1)
  await s.started(desktop, [laptop, studio])
  const next = await s.pair('Laptop', { previousToken: laptop.token })
  await s.go([desktop, next, studio], 1)
  assert.deepEqual((await s.plan())?.computers.map(({ machine }) => machine).toSorted(), [next.machineId, studio.machineId].toSorted())
  const hub = await s.pair('Desktop', { previousToken: desktop.token })
  await s.go([hub, next, studio], 1)
  assert.equal((await s.plan())?.hub.machine, hub.machineId)
  await s.call('DELETE', `/machines/${studio.machineId}`, s.person.headers)
  assert.deepEqual((await s.plan())?.computers.map(({ machine }) => machine), [next.machineId])
  Object.assign(hub, { tailscale: 'running' })
  Object.assign(next, { tailscale: 'running' })
  await s.go([hub, next], 2)
  await s.call('DELETE', `/machines/${hub.machineId}`, s.person.headers)
  assert.deepEqual([await s.plan(), await s.joins()], [null, []])
  assert.equal((await s.platform.db.query('select 1 from machines_hub_plan_computers')).rowCount, 0)
})

test('reports, presses, pauses and removals at the same moment never block each other for good', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio } = await s.three()
  const more = [await s.pair('Mini'), await s.pair('Attic'), await s.pair('Cellar')]
  const every = [desktop, laptop, studio, ...more]
  await s.go(every, 1)
  const other = await s.secondServer()
  await s.started(desktop, every.slice(1))
  for (let round = 0; round < 12; round++) {
    const hub = round % 2 ? desktop : studio
    desktop.on = studio.on = round % 3 > 0
    laptop.net = round % 4 ? NET : OTHER_NET
    if (round === 8) every.pop()
    const statuses = (await Promise.all([
      ...every.map(async one => { await s.poll(one, round % 2 ? s.app : other.app); return 200 }),
      s.start(hub, every, s.person.headers, other.app).then(({ status }) => status),
      s.joinToday(laptop, studio).then(({ status }) => status),
      s.stopToday(more[0]!).then(({ status }) => status),
      s.call('PUT', `/machines/${more[1]!.machineId}/paused`, s.person.headers, { paused: round % 2 === 0 }).then(({ status }) => status),
      s.again().then(({ status }) => status),
      ...(round === 8 ? [s.call('DELETE', `/machines/${more[2]!.machineId}`, s.person.headers, undefined, other.app).then(({ status }) => status)] : []),
    ])).filter(status => ![200, 204, 404, 409].includes(status))
    assert.deepEqual([round, statuses], [round, []])
    s.platform.clock.advance(1000)
    other.platform.clock.advance(1000)
  }
  assert.ok((await s.plans()).length <= 1)
})

type Three = Awaited<ReturnType<Bench['three']>>
type Now = 'asked' | 'taken' | 'on' | 'off'

const HUB_OFF: Row['shows'] = [['off', null], ['joined', null]]
const ANSWERS = '/runner/hub/requests'

async function inState(s: Bench, now: Now) {
  const { desktop, laptop, studio, all } = await s.three()
  studio.tailscale = 'signed_out'
  await s.go(all, 1)
  await s.started(desktop, [laptop, studio])
  if (now === 'asked') return { desktop, laptop, studio, all }
  if (now === 'taken') {
    const [request] = await s.requests()
    assert.equal((await s.call('POST', `${ANSWERS}/start`, by(desktop), { request: request?.id })).status, 200)
    desktop.left = request?.id ?? null
    return { desktop, laptop, studio, all }
  }
  await s.go(all)
  if (now === 'off') {
    desktop.on = false
    await s.go(all, 2)
  }
  assert.deepEqual((await s.says())?.slice(0, 2), [[now, null], ['joined', null]])
  return { desktop, laptop, studio, all }
}

const pressedOff = async (s: Bench, { desktop }: Three) => {
  s.away(1000)
  const { status, body } = await s.turn(desktop, 'hub_off')
  assert.equal(status, 202)
  return (body as { request: { id: string } }).request.id
}
const offFails = async (s: Bench, at: Three) => {
  const request = await pressedOff(s, at)
  assert.equal((await s.call('POST', `${ANSWERS}/start`, by(at.desktop), { request })).status, 200)
  assert.equal((await s.call('POST', `${ANSWERS}/answer`, by(at.desktop), { request, failed: 'busy' })).status, 204)
  await s.poll(at.desktop)
}
const studioIsReady = async (s: Bench, { studio }: Three) => {
  studio.tailscale = 'running'
  await s.poll(studio)
}
const asks = async (s: Bench, { studio }: Three) => (await s.joins()).some(({ caller_id }) => caller_id === studio.machineId)
const whileOffline = async (s: Bench, { desktop, laptop, studio }: Three) => {
  await s.stopToday(laptop)
  s.away(10 * 60_000)
  await s.go([desktop, studio], 2)
  assert.equal((await s.again(laptop)).status, 200)
  assert.deepEqual((await s.says())?.[1], ['joining', null])
}
const toStudio = async (s: Bench, { laptop, studio, all }: Three) => {
  studio.on = true
  await s.go(all, 1)
  assert.equal((await s.joinToday(laptop, studio)).status, 200)
  await s.go(all, 3)
}

const offWithoutTailscale = async (s: Bench, { desktop, all }: Three, laterMs: number) => {
  desktop.tailscale = 'signed_out'
  await s.poll(desktop)
  assert.equal((await s.again(desktop)).status, 200)
  s.away(laterMs)
  desktop.on = false
  await s.go(all, 1)
  desktop.tailscale = 'running'
}

type Row = { road: string; now: Now; press(s: Bench, at: Three): Promise<unknown>; shows: string[][] | (string | null)[][] | null; hubOn: boolean; turnOns: number }

const ROADS: Row[] = [
  { road: 'the same hub is picked again', now: 'off', press: (s, { desktop, laptop, studio }) => s.started(desktop, [laptop, studio]), shows: HUB_OFF, hubOn: false, turnOns: 1 },
  { road: 'the plan is cancelled', now: 'asked', press: async s => s.call('DELETE', `/hub-plan/${(await s.plan())?.id}`, s.person.headers), shows: null, hubOn: false, turnOns: 0 },
  { road: 'another hub is picked', now: 'asked', press: (s, { laptop, studio }) => s.started(studio, [laptop]), shows: [['needs_approval', null], ['joining', null]], hubOn: false, turnOns: 0 },
  { road: '"Try again" on the hub', now: 'off', press: (s, { desktop }) => s.again(desktop), shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 2 },
  { road: '"Try again" on a computer', now: 'off', press: (s, { laptop }) => s.again(laptop), shows: HUB_OFF, hubOn: false, turnOns: 1 },
  { road: 'today’s "turn on"', now: 'off', press: (s, { desktop }) => s.turn(desktop, 'hub_on'), shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 2 },
  {
    road: 'today’s "turn on", then off in the terminal before any report', now: 'off', hubOn: false, turnOns: 2, shows: HUB_OFF,
    async press(s, { desktop, all }) {
      await s.turn(desktop, 'hub_on')
      await s.beat(desktop)
      assert.equal(desktop.on, true)
      desktop.on = false
      await s.go(all, 3)
      s.away(60_000)
    },
  },
  { road: 'today’s "turn off"', now: 'on', press: pressedOff, shows: HUB_OFF, hubOn: false, turnOns: 1 },
  { road: 'today’s "turn off" that couldn’t', now: 'on', press: offFails, shows: HUB_OFF, hubOn: true, turnOns: 1 },
  { road: 'today’s "turn off" that couldn’t, then "Try again" on the hub', now: 'on', press: async (s, at) => { await offFails(s, at); await s.again(at.desktop) }, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
  {
    road: 'today’s "turn off", then on in the terminal', now: 'on', hubOn: true, turnOns: 1, shows: [['on', null], ['joined', null]],
    async press(s, at) {
      await pressedOff(s, at)
      await s.go(at.all, 2)
      assert.deepEqual([at.desktop.on, (await s.says())?.[0]], [false, ['off', null]])
      at.desktop.on = true
    },
  },
  {
    road: 'today’s "turn off", then on in the terminal of an older runner that doesn’t say its setting', now: 'on', hubOn: true, turnOns: 1, shows: [['on', null], ['joined', null]],
    async press(s, at) {
      at.desktop.says = false
      await pressedOff(s, at)
      await s.go(at.all, 2)
      assert.deepEqual((await s.says())?.[0], ['off', null])
      at.desktop.on = true
    },
  },
  { road: 'today’s "turn off" that couldn’t, then today’s "turn on"', now: 'on', press: async (s, at) => { await offFails(s, at); assert.equal((await s.turn(at.desktop, 'hub_on')).status, 202) }, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
  { road: 'today’s "restart" after a "turn off" that couldn’t and "Try again" on the hub', now: 'on', press: async (s, at) => { await offFails(s, at); await s.again(at.desktop); assert.equal((await s.turn(at.desktop, 'hub_restart')).status, 202) }, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
  { road: 'today’s "restart"', now: 'on', press: async (s, { desktop }) => { assert.equal((await s.turn(desktop, 'hub_restart')).status, 202) }, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
  {
    road: 'today’s "turn off", on in the terminal, "Try again" on the hub while Tailscale is signed out, then off in the terminal', now: 'on', hubOn: false, turnOns: 1, shows: HUB_OFF,
    async press(s, at) {
      await pressedOff(s, at)
      await s.go(at.all, 2)
      at.desktop.on = true
      await s.go(at.all, 1)
      await offWithoutTailscale(s, at, 30_000)
    },
  },
  { road: 'today’s "turn off" that couldn’t, "Try again" on the hub while Tailscale is signed out, then off in the terminal', now: 'on', press: async (s, at) => { await offFails(s, at); await offWithoutTailscale(s, at, 1000) }, shows: HUB_OFF, hubOn: false, turnOns: 1 },
  {
    road: 'today’s "turn off", on in the terminal, then a "turn off" that nobody answers', now: 'on', hubOn: true, turnOns: 1, shows: HUB_OFF,
    async press(s, at) {
      await pressedOff(s, at)
      await s.go(at.all, 2)
      at.desktop.on = true
      await s.go(at.all, 1)
      await pressedOff(s, at)
      s.away(70_000)
    },
  },
  { road: 'today’s "turn on" of another hub', now: 'off', press: (s, { studio }) => s.turn(studio, 'hub_on'), shows: HUB_OFF, hubOn: false, turnOns: 1 },
  { road: 'today’s "turn off" of another hub', now: 'on', press: async (s, { studio, all }) => { studio.on = true; await s.go(all, 1); assert.equal((await s.turn(studio, 'hub_off')).status, 202) }, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
  { road: 'off in the terminal', now: 'on', press: async (_s, { desktop }) => { desktop.on = false }, shows: HUB_OFF, hubOn: false, turnOns: 1 },
  { road: 'on in the terminal', now: 'off', press: async (_s, { desktop }) => { desktop.on = true }, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
  { road: 'today’s "no hub" on a computer', now: 'on', press: (s, { laptop }) => s.stopToday(laptop), shows: [['on', null], ['left_out', 'removed']], hubOn: true, turnOns: 1 },
  { road: 'a computer taken out in the hub’s terminal', now: 'on', press: (s, { desktop }) => s.call('POST', '/runner/hub/answer', by(desktop), { join: desktop.letIn[0], refused: 'removed_on_hub' }), shows: [['on', null], ['left_out', 'removed']], hubOn: true, turnOns: 1 },
  { road: '"Try again" on a computer that was taken out', now: 'on', press: whileOffline, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
  { road: '"Try again" on an offline computer, then today’s "no hub"', now: 'on', press: async (s, at) => { await whileOffline(s, at); await s.stopToday(at.laptop) }, shows: [['on', null], ['left_out', 'removed']], hubOn: true, turnOns: 1 },
  { road: '"Try again" on an offline computer, then joined and taken out today', now: 'on', press: async (s, at) => { await whileOffline(s, at); await s.joinToday(at.laptop, at.desktop); await s.stopToday(at.laptop) }, shows: [['on', null], ['left_out', 'removed']], hubOn: true, turnOns: 1 },
  { road: 'a computer moved to another hub today', now: 'on', press: toStudio, shows: [['on', null], ['left_out', 'other_hub']], hubOn: true, turnOns: 1 },
  { road: 'a computer moved to another hub today and taken out there', now: 'on', press: async (s, at) => { await toStudio(s, at); await s.stopToday(at.laptop) }, shows: [['on', null], ['left_out', 'removed']], hubOn: true, turnOns: 1 },
  { road: 'a computer moved to another hub today and taken out there, then "Try again" on it', now: 'on', press: async (s, at) => { await toStudio(s, at); await s.stopToday(at.laptop); await s.again(at.laptop) }, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
  { road: 'a computer moved to another hub today and back', now: 'on', press: async (s, at) => { await toStudio(s, at); await s.joinToday(at.laptop, at.desktop) }, shows: [['on', null], ['joined', null]], hubOn: true, turnOns: 1 },
]

for (const { road, now, press, shows, hubOn, turnOns } of ROADS) {
  test(`the newest press counts: ${road}, while the hub is ${now}`, async t => {
    const s = await setup(t)
    const at = await inState(s, now)
    await press(s, at)
    await s.go(at.all, 4)
    assert.deepEqual([(await s.says())?.slice(0, 2) ?? null, at.desktop.on, at.desktop.turnOns], [shows, hubOn, turnOns])
    if (!shows || shows === HUB_OFF) {
      await studioIsReady(s, at)
      assert.equal(await asks(s, at), false)
    }
  })
}

test('a turn-on that the computer has taken can’t be taken back: cancel and another hub are refused until it has ended', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await inState(s, 'taken')
  const now = await s.plan()
  const cancel = () => s.call('DELETE', `/hub-plan/${now?.id}`, s.person.headers)
  assert.deepEqual([(await cancel()).code, (await s.start(studio, [laptop])).code], ['hub_turning_on', 'hub_turning_on'])
  assert.deepEqual([await s.plan(), (await s.requests()).length], [now, 1])
  await s.go(all, 1)
  await s.poll(desktop)
  assert.equal(desktop.on, true)
  assert.equal((await cancel()).status, 204)
  await s.go(all, 3)
  assert.deepEqual([await s.plan(), desktop.on, desktop.turnOns, await s.joins()], [null, true, 1, []])
})

test('a hub that already answers can be cancelled although the answer to its turn-on is still missing', async t => {
  const s = await setup(t)
  const { desktop } = await inState(s, 'taken')
  Object.assign(desktop, { on: true, left: null })
  const id = (await s.plan())?.id
  await s.poll(desktop)
  assert.equal((await s.call('DELETE', `/hub-plan/${id}`, s.person.headers)).status, 204)
})

test('a turn-on that failed on the computer doesn’t hold up a cancel', async t => {
  const s = await setup(t)
  const { desktop, laptop, all } = await s.three()
  desktop.fails = 'port_taken'
  const plan = await s.started(desktop, [laptop])
  await s.go(all, 1)
  assert.equal((await s.call('DELETE', `/hub-plan/${plan?.id}`, s.person.headers)).status, 204)
})

test('a plan stays open for a paused or too old computer when everything else has joined, and it joins by itself later', async t => {
  for (const why of ['paused', 'too_old'] as const) {
    const s = await setup(t)
    const { desktop, laptop, studio, all } = await s.three()
    const pause = (paused: boolean) => s.call('PUT', `/machines/${studio.machineId}/paused`, s.person.headers, { paused })
    if (why === 'paused') await pause(true)
    else studio.version = OLD
    if (why === 'too_old') await s.platform.db.query('delete from machines_hubs where machine_id = $1', [studio.machineId])
    await s.go(all, 1)
    await s.started(desktop, [laptop, studio])
    await s.go(all)
    s.away(3 * DAY_MS)
    await s.go(all, 1)
    assert.deepEqual([why, await s.says()], [why, [['on', null], ['joined', null], ['left_out', why]]])
    if (why === 'paused') await pause(false)
    else studio.version = LATEST_RUNNER_VERSION
    await s.go(all)
    assert.deepEqual([why, await s.plan(), await s.joinedTo(desktop)], [why, null, [laptop.machineId, studio.machineId]])
  }
})

const leftOutOf = async (s: Bench, hub: Runner) => ((await s.records.snapshot(s.person.accountId, s.person.accountId)).records.find(({ collection, id, deleted }) => collection === 'hubs' && id === hub.machineId && !deleted)?.data as { leftOut?: string[] } | undefined)?.leftOut

test('the hub’s record says which computers the person left out, also after the plan has ended, until one is wanted again', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  const mini = await s.pair('Mini')
  const every = [...all, mini]
  await s.go(every, 1)
  const leftOut = (hub: Runner) => leftOutOf(s, hub)
  studio.tailscale = 'signed_out'
  await s.go(every, 1)
  await s.started(desktop, [laptop, studio])
  await s.go(every)
  assert.equal(await leftOut(desktop), undefined)
  await s.started(desktop, [laptop, studio], [studio])
  assert.equal(await leftOut(desktop), undefined)
  assert.equal(await s.started(desktop, [laptop], [studio, laptop]), null)
  assert.deepEqual([await s.plan(), await leftOut(desktop)], [null, [studio.machineId]])
  assert.deepEqual((await s.before(desktop)).computers.find(({ machine }) => machine === studio.machineId), seen(studio, 'left_out', 'removed'))
  await s.stopToday(laptop)
  assert.deepEqual(await leftOut(desktop), [laptop.machineId, studio.machineId].toSorted())
  const again = await s.pair('Laptop', { previousToken: laptop.token })
  assert.deepEqual(await leftOut(desktop), [again.machineId, studio.machineId].toSorted())
  await s.go([desktop, again], 1)
  assert.equal((await s.joinToday(again, desktop)).status, 200)
  assert.deepEqual(await leftOut(desktop), [studio.machineId])
  await s.started(desktop, [again, studio])
  assert.equal(await leftOut(desktop), undefined)
  studio.tailscale = 'running'
  await s.go([desktop, again, studio, mini])
  assert.deepEqual([await s.plan(), await s.joinedTo(desktop)], [null, [again.machineId, studio.machineId].toSorted()])
  assert.equal(await s.started(desktop, [], [studio]), null)
  assert.equal(await leftOut(desktop), undefined)
  for (const wanted of [undefined, [mini.machineId], undefined]) {
    if (wanted) await s.started(desktop, [], [mini])
    else assert.equal((await s.joinToday(mini, desktop)).status, 200)
    assert.deepEqual(await leftOut(desktop), wanted)
  }
})

for (const [how, leaves] of [
  ['is removed', (s: Bench, { laptop }: Three) => s.call('DELETE', `/machines/${laptop.machineId}`, s.person.headers)],
  ['is connected again for somebody else', async (s: Bench, { laptop }: Three) => s.pair('Laptop', { owner: (await testSignIn(s.app, s.platform)).accountId, previousToken: laptop.token })],
] as const) test(`a computer that was left out and ${how} is gone from the hub’s record at once, and one that is connected again stays in it`, async t => {
  const s = await setup(t)
  const at = await s.three()
  const { desktop, laptop, studio, all } = at
  desktop.on = true
  await s.go(all, 1)
  assert.equal(await s.started(desktop, [], [laptop, studio]), null)
  assert.deepEqual(await leftOutOf(s, desktop), [laptop.machineId, studio.machineId].toSorted())
  await leaves(s, at)
  assert.deepEqual(await leftOutOf(s, desktop), [studio.machineId])
  const again = await s.pair('Studio', { previousToken: studio.token })
  assert.deepEqual(await leftOutOf(s, desktop), [again.machineId])
})

test('leaving a computer out takes back its open join from today’s button, and keeps one that has joined', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  desktop.on = true
  await s.go(all, 1)
  for (const [one, joined] of [[laptop, true], [studio, false]] as const) {
    assert.equal((await s.joinToday(one, desktop)).status, 200)
    if (joined) await s.go(all, 3)
  }
  assert.deepEqual((await s.joins()).map(({ caller_id, state }) => [caller_id, state]), [[laptop.machineId, 'joined'], [studio.machineId, 'asked']])
  assert.equal(await s.started(desktop, [], [laptop, studio]), null)
  await s.go(all, 3)
  assert.deepEqual([await s.joinedTo(desktop), (await s.joins()).length, await leftOutOf(s, desktop)], [[laptop.machineId], 1, [studio.machineId]])
})

test('a computer the person moved to another hub stays there when the next pick names it with the others, and one taken out there is left out here', async t => {
  const s = await setup(t)
  const at = await inState(s, 'on')
  const { desktop, laptop, studio, all } = at
  await toStudio(s, at)
  await s.started(desktop, [laptop, studio])
  await s.go(all, 2)
  assert.deepEqual([(await s.says())?.[1], await s.joinedTo(studio)], [['left_out', 'other_hub'], [laptop.machineId]])
  await s.stopToday(laptop)
  assert.deepEqual(await s.platform.db.query('select 1 from machines_hub_taken_out where machine_id = $1 and hub_id = $2', [laptop.machineId, desktop.machineId]).then(({ rowCount }) => rowCount), 1)
  await s.started(desktop, [laptop, studio])
  await s.go(all, 3)
  assert.deepEqual([(await s.says())?.[1], await s.joinedTo(desktop)], [['joined', null], [laptop.machineId]])
})

const pressOf = async (res: Promise<{ body: unknown }>) => ((await res).body as { plan: HubPlan }).plan.press

const planIdOf = async (res: Promise<{ status: number; body: unknown }>) => {
  const { status, body } = await res
  assert.equal(status, 200)
  return (body as { plan: HubPlan }).plan.id
}

test('a press for a plan that was cancelled, has ended or was replaced changes nothing', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  const put = (plan: string | undefined, hub: Runner, computers: readonly Runner[], leftOut: readonly Runner[] = []) =>
    s.call('PUT', '/hub-plan', s.person.headers, { plan, hub: hub.machineId, computers: computers.map(({ machineId }) => machineId), leftOut: leftOut.map(({ machineId }) => machineId) })
  const kept = async () => [await s.plan(), await s.joins(), await s.requests(), (await s.platform.db.query('select 1 from machines_hub_taken_out')).rowCount]
  const stale = async (id: string) => {
    const was = await kept()
    const again = (body: object) => s.call('POST', `/hub-plan/${id}/again`, s.person.headers, body)
    const answers = await Promise.all([put(id, desktop, [laptop, studio]), put(id, desktop, [laptop], [studio]), put(id, studio, [laptop]), again({}), again({ machine: desktop.machineId })])
    assert.deepEqual(answers.map(({ status, code }) => [status, code]), answers.map(() => [409, 'hub_plan_gone']))
    assert.equal((await s.call('DELETE', `/hub-plan/${id}`, s.person.headers)).status, 204)
    assert.deepEqual(await kept(), was)
  }
  const first = await planIdOf(put(undefined, desktop, [laptop]))
  assert.equal(await planIdOf(put(first, desktop, [laptop, studio])), first)
  assert.equal((await s.call('DELETE', `/hub-plan/${first}`, s.person.headers)).status, 204)
  await stale(first)
  const second = await planIdOf(put(undefined, desktop, [laptop]))
  await stale(first)
  const third = await planIdOf(put(second, studio, [laptop]))
  assert.notEqual(third, second)
  await stale(second)
  await s.go(all)
  assert.equal(await s.plan(), null)
  await stale(third)
  assert.equal(desktop.turnOns, 0)
})

test('each press has a higher number than the one before, also in the same moment, for another hub, and on a server whose clock is behind', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio } = await s.three()
  const behind = await s.secondServer()
  s.away(5000)
  const presses = [
    await pressOf(s.start(desktop, [laptop])), await pressOf(s.start(desktop, [laptop, studio])), await pressOf(s.start(studio, [laptop])),
    await pressOf(s.start(studio, [laptop, desktop], s.person.headers, behind.app)), await pressOf(s.again(laptop, behind.app)),
  ]
  assert.deepEqual(presses, [...new Set(presses)].toSorted((a, b) => a - b))
})

test('the newest press counts by the order in Legan, whatever the clocks of its servers say', async t => {
  const s = await setup(t)
  const { desktop, all } = await inState(s, 'on')
  const ahead = await s.secondServer()
  ahead.platform.clock.advance(5000)
  const { body } = await s.call('POST', `/machines/${desktop.machineId}/hub/requests`, s.person.headers, { action: 'hub_off' }, ahead.app)
  const { id } = (body as { request: { id: string } }).request
  assert.equal((await s.call('POST', `${ANSWERS}/start`, by(desktop), { request: id }, ahead.app)).status, 200)
  desktop.on = false
  await s.poll(desktop, ahead.app)
  assert.equal((await s.call('POST', `${ANSWERS}/answer`, by(desktop), { request: id, done: true }, ahead.app)).status, 204)
  assert.deepEqual((await s.says())?.[0], ['off', null])
  assert.equal((await s.again(desktop)).status, 200)
  await s.go(all, 3)
  assert.deepEqual([(await s.says())?.[0], desktop.on, desktop.turnOns], [['on', null], true, 2])
})

test('a report of the "turn off" that comes after a newer "Try again" on the hub doesn’t count as another one, and off in the terminal afterwards does', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await inState(s, 'on')
  assert.equal((await s.turn(desktop, 'hub_off')).status, 202)
  await s.beat(desktop)
  assert.equal(desktop.on, false)
  assert.equal((await s.again(desktop)).status, 200)
  await s.beat(desktop)
  await s.beat(desktop)
  await s.poll(desktop)
  assert.deepEqual([(await s.says())?.[0], desktop.on, desktop.turnOns], [['on', null], true, 2])
  desktop.on = false
  await s.go(all, 3)
  s.away(30_000)
  await s.go([desktop, laptop, studio], 3)
  assert.deepEqual([(await s.says())?.[0], desktop.on, desktop.turnOns], [['off', null], false, 2])
})

test('off in the terminal stays off when an older runner turned the hub on after a "turn off", without Tailscale, and never said so', async t => {
  const s = await setup(t)
  const at = await inState(s, 'on')
  const { desktop, all } = at
  desktop.says = false
  await pressedOff(s, at)
  await s.beat(desktop)
  assert.equal((await s.again(desktop)).status, 200)
  await s.poll(desktop)
  const request = (await s.poll(desktop)).find(command => command.type === 'hub_request')?.request
  assert.equal((await s.call('POST', `${ANSWERS}/start`, by(desktop), { request })).status, 200)
  desktop.tailscale = 'signed_out'
  for (const on of [true, false]) {
    desktop.on = on
    await s.poll(desktop)
  }
  desktop.tailscale = 'running'
  s.away(70_000)
  await s.go(all, 3)
  assert.deepEqual([(await s.says())?.[0], desktop.on, desktop.turnOns], [['off', null], false, 1])
})

test('a pressed "turn off" stops new joins from the press on, before the hub’s computer has heard of it', async t => {
  const s = await setup(t)
  const at = await inState(s, 'on')
  await pressedOff(s, at)
  assert.deepEqual((await s.says())?.[0], ['off', null])
  await studioIsReady(s, at)
  assert.equal(await asks(s, at), false)
})

test('a computer that the plan would still move stays where it is once the person presses for its hub today', async t => {
  for (const pressed of [true, false]) {
    const s = await setup(t)
    const { desktop, laptop, studio, all } = await inState(s, 'on')
    Object.assign(studio, { on: true, tailscale: 'signed_out' })
    await s.go(all, 1)
    await s.started(studio, [laptop])
    assert.deepEqual((await s.says())?.[1], ['joining', null])
    if (pressed) assert.equal((await s.joinToday(laptop, desktop)).status, 200)
    if (pressed) assert.deepEqual((await s.says())?.[1], ['left_out', 'other_hub'])
    studio.tailscale = 'running'
    await s.go(all)
    assert.deepEqual([pressed, await s.joinedTo(desktop)], [pressed, pressed ? [laptop.machineId] : []])
  }
})

test('a computer that was taken out in the terminal of another hub stays out when that hub is removed', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio } = await s.three()
  const mini = await s.pair('Mini')
  studio.on = true
  mini.tailscale = 'signed_out'
  const every = [desktop, laptop, studio, mini]
  await s.go(every, 1)
  await s.joinToday(laptop, studio)
  await s.go(every, 3)
  await s.started(desktop, [laptop, mini])
  await s.go(every)
  assert.deepEqual((await s.says())?.[1], ['left_out', 'other_hub'])
  await s.call('POST', '/runner/hub/answer', by(studio), { join: studio.letIn[0], refused: 'removed_on_hub' })
  await s.call('DELETE', `/machines/${studio.machineId}`, s.person.headers)
  await s.go([desktop, laptop, mini])
  assert.deepEqual([(await s.says())?.[1], await s.joins()], [['left_out', 'removed'], []])
})

test('a hub that is picked while its "turn off" is still open gets no joins, and stays off', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  desktop.on = true
  await s.go(all, 1)
  assert.equal((await s.turn(desktop, 'hub_off')).status, 202)
  await s.started(desktop, [laptop, studio])
  await s.poll(laptop)
  assert.deepEqual([(await s.says())?.[0], await s.joins()], [['off', null], []])
  await s.go(all)
  assert.deepEqual([(await s.says())?.[0], desktop.on, desktop.turnOns, await s.joins()], [['off', null], false, 0, []])
  await s.again(desktop)
  await s.go(all)
  assert.deepEqual([await s.plan(), desktop.on, desktop.turnOns, await s.joinedTo(desktop)], [null, true, 1, [laptop.machineId, studio.machineId]])
})

test('a press in the plan or on today’s buttons shows in the plan at once, without a report in between', async t => {
  const s = await setup(t)
  const { desktop, laptop } = await inState(s, 'on')
  await s.stopToday(laptop)
  assert.deepEqual((await s.says())?.[1], ['left_out', 'removed'])
  await s.joinToday(laptop, desktop)
  assert.deepEqual((await s.says())?.[1], ['joining', null])
})

test('every road takes the computers, then the plan, then the joins and hubs, and only then the workspace', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await inState(s, 'on')
  const mini = await s.pair('Mini')
  studio.on = true
  await s.go([...all, mini], 1)
  const inTurn = async (road: string, run: () => Promise<unknown>) => {
    const taken = s.platform.recordLocks(LOCKS)
    await run()
    const steps = taken().filter(({ kinds }) => kinds.includes('plan'))
    assert.ok(steps.length > 0, road)
    const order = LOCKS.map(({ kind }) => kind)
    for (const { kinds } of steps) assert.deepEqual([road, kinds], [road, order.filter(kind => kinds.includes(kind))])
  }
  const pause = (paused: boolean) => s.call('PUT', `/machines/${laptop.machineId}/paused`, s.person.headers, { paused })
  await inTurn('a report', () => s.poll(desktop))
  s.away(20 * 60_000)
  const twin = await s.pair('Laptop')
  await s.poll(twin)
  s.away(20 * 60_000)
  await inTurn('a report that settles a computer of the same name', () => s.poll(laptop))
  assert.equal((await s.platform.db.query('select 1 from machines_computers where same_as is not null')).rowCount, 0)
  await inTurn('today’s turn off', () => s.turn(desktop, 'hub_off'))
  await inTurn('pause', () => pause(true))
  await inTurn('resume', () => pause(false))
  await inTurn('no hub today', () => s.stopToday(laptop))
  await inTurn('a hub today', () => s.joinToday(laptop, studio))
  await inTurn('an offer', () => s.beat(laptop))
  await inTurn('another hub', () => s.started(studio, [desktop, laptop, mini]))
  await inTurn('"Try again"', () => s.again())
  await inTurn('an answer', () => s.beat(studio))
  await inTurn('connected again', () => s.pair('Mini', { previousToken: mini.token }))
  await inTurn('removed', () => s.call('DELETE', `/machines/${desktop.machineId}`, s.person.headers))
  studio.tailscale = 'stopped'
  await s.started(studio, [laptop])
  await inTurn('cancel', async () => s.call('DELETE', `/hub-plan/${(await s.plan())?.id}`, s.person.headers))
})

test('a new pick waits for the new hub before it takes the workspace', async t => {
  const s = await setup(t)
  const { laptop, studio, all } = await inState(s, 'on')
  studio.on = true
  await s.go(all, 1)
  let going: Promise<{ status: number }> | undefined
  await s.platform.db.tx(async tx => {
    await tx.query('select 1 from machines_hubs where machine_id = $1 for update', [studio.machineId])
    going = s.start(studio, [laptop])
    await untilWaiting(s.platform, 1)
    const { rows } = await tx.query<{ free: boolean }>("select pg_try_advisory_xact_lock(hashtextextended('workspace:' || $1, 0)) as free", [s.person.accountId])
    assert.equal(rows[0]?.free, true)
  })
  assert.equal((await going)?.status, 200)
})

test('when the hubs of a workspace close, what it remembered as taken out goes too, with or without a plan', async t => {
  const accounts = new Set<string>()
  const s = await setup(t, { hub: { mode: 'list', accounts } })
  const left = async () => (await s.platform.db.query('select 1 from machines_hub_taken_out')).rowCount
  accounts.add(s.person.accountId)
  const { desktop, laptop, studio } = await inState(s, 'on')
  for (const planned of [true, false]) {
    accounts.add(s.person.accountId)
    if (!planned) await s.joinToday(laptop, desktop)
    await s.stopToday(laptop)
    assert.equal(await left(), 1)
    await s.handle.sweep()
    assert.equal(await left(), 1)
    accounts.clear()
    if (planned) await s.poll(studio)
    else await s.handle.sweep()
    assert.deepEqual([planned, await left()], [planned, 0])
  }
})

test('a workspace without hubs has no plan, and one whose hubs close loses it', async t => {
  const accounts = new Set<string>()
  const s = await setup(t, { hub: { mode: 'list', accounts } })
  const { desktop, laptop, all } = await s.three()
  const codes = async () => [(await s.start(desktop, [laptop])).code, (await s.call('GET', `/machines/${desktop.machineId}/hub/plan`, s.person.headers)).code, (await s.call('POST', '/hub-plan/hpl_1/again', s.person.headers, {})).code]
  const left = async () => (await s.platform.db.query('select 1 from machines_hub_plans')).rowCount
  await s.go(all, 2)
  assert.deepEqual([await codes(), await left()], [['hub_closed', 'hub_closed', 'hub_closed'], 0])
  for (const swept of [true, false]) {
    accounts.add(s.person.accountId)
    await s.started(desktop, [laptop])
    accounts.clear()
    if (swept) await s.handle.sweep()
    else await s.poll(laptop)
    assert.deepEqual([await s.plan(), await left(), await s.joins()], [null, 0, []])
  }
})

test('the plan holds no name, link, address or network mark, and goes with the account', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.three()
  laptop.tailscale = studio.tailscale = 'signed_out'
  await s.go(all)
  await s.started(desktop, [laptop, studio])
  await s.go(all)
  await s.stopToday(laptop)
  const { rows } = await s.platform.db.query('select p.*, c.* from machines_hub_plans p join machines_hub_plan_computers c on c.plan_id = p.id')
  assert.equal(rows.length, 2)
  for (const word of ['Desktop', 'Laptop', '100.64', 'http', NET]) assert.ok(!JSON.stringify(rows).includes(word), word)
  const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
  t.after(() => own.close())
  const handles = startModules([identity, workspace, machines], own)
  const whole = { db: own.db, log: own.log, files: s.platform.files }
  await eraseAccount(whole, handles, s.person.accountId, { settleMs: 0, stopMs: 0 })
  assert.deepEqual(await countAccount(whole, handles, s.person.accountId), { rows: {}, rawMails: 0 })
})
