import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubPlan, HubPlanBefore, HubPlanMissing, HubWanted } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { account, BEFORE_MOVES, DAY, KEY, MINUTE, setup, usesOnly } from './testing/hubMove.ts'

test('case A: without the go only the new hub turns on; with it every computer changes over, then the old hub turns off, and nobody is without a hub in between', async t => {
  const s = await setup(t)
  const { desktop, laptop, mini, studio, all, callers } = await s.world()
  const before = (await s.call('GET', `/machines/${studio.machineId}/hub/plan?from=${desktop.machineId}`, s.person.headers)).body as HubPlanBefore
  assert.deepEqual([before.from?.machine, before.from?.state, before.from?.go, before.from?.endedAt], [desktop.machineId, 'on', false, null])
  await s.move(studio, callers, desktop, {})
  await s.go(all, 8, () => s.safe(callers))
  assert.deepEqual([studio.on, desktop.on, (await s.plan())?.from?.go, s.now.followed.length], [true, true, false, 0])
  for (const it of callers) assert.deepEqual([(await s.current(it))?.hub_id, it.next?.hub], [desktop.machineId, 'Studio'])
  const early = await s.press('now')
  assert.deepEqual([early.status, early.code], [409, 'hub_move_not_begun'])

  await s.move(studio, callers, desktop)
  await s.go(all, 10, () => s.safe(callers))
  await usesOnly(s, studio, [laptop, mini])
  const end = await s.plan()
  assert.deepEqual([desktop.on, desktop.offs, end?.from?.state, end?.from?.go, typeof end?.from?.endedAt, end?.computers.map(({ state }) => state)], [false, 1, 'off', true, 'string', ['joined', 'joined']])
  assert.deepEqual(s.now.followed.at(-1)?.waiting, [])
})

test('case B: the old hub is off, the computers still change over, and it turns off by itself when it is back after a week and answers nobody', async t => {
  const s = await setup(t)
  const { desktop, laptop, mini, studio, all, callers } = await s.world()
  const others = all.filter(one => one !== desktop)
  s.away(2 * MINUTE)
  await s.move(studio, callers, desktop)
  await s.go(others, 10)
  await usesOnly(s, studio, [laptop, mini])
  const end = await s.plan()
  assert.deepEqual([end?.from?.state, typeof end?.from?.endedAt, desktop.on], ['waits', 'string', true])
  s.away(7 * DAY)
  await s.go(others, 1)
  assert.deepEqual((await s.kept()).map(({ machine_id, kept, answered_at }) => [machine_id, kept, answered_at]), [[desktop.machineId, true, null]])
  const wanted = (await s.call('GET', '/runner/hub', s.by(desktop))).body as HubWanted
  assert.ok(wanted.off, 'what lets a returned hub answer says first that it has to turn off')
  assert.deepEqual(wanted.callers, [])
  await s.go(all, 2)
  assert.deepEqual([desktop.on, desktop.offs, (await s.plan())?.from?.state], [false, 1, 'off'])
  await usesOnly(s, studio, [laptop, mini])
})

test('the new hub turns out not to answer the computer: it stays with the old hub, which stays on', async t => {
  const s = await setup(t)
  const { desktop, studio, all, callers } = await s.world()
  studio.silent = true
  await s.move(studio, callers, desktop)
  await s.go(all, 12, () => s.safe(callers))
  for (const it of callers) assert.deepEqual([(await s.current(it))?.hub_id, it.now?.hub], [desktop.machineId, 'Desktop'])
  assert.deepEqual([desktop.on, (await s.kept()).length], [true, 0])
  studio.silent = false
  await s.go(all, 12, () => s.safe(callers))
  await usesOnly(s, studio, callers)
  assert.equal(desktop.on, false)
})

test('the new hub has nothing that can do work, or refuses a computer: nobody changes over and the old hub stays on', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all, callers } = await s.world()
  studio.accounts = []
  await s.move(studio, callers, desktop)
  await s.go(all, 8, () => s.safe(callers))
  assert.deepEqual([laptop.now?.hub, desktop.on, s.now.followed.length], ['Desktop', true, 0])
  await s.stay()
  await s.go(all, 2, () => s.safe(callers))
  studio.accounts = [account('new-1', 'DeepSeek 2')]
  studio.refuses = true
  await s.move(studio, callers, desktop)
  await s.go(all, 8, () => s.safe(callers))
  assert.deepEqual((await s.plan())?.computers.map(({ state, reason }) => [state, reason]), [['blocked', 'other_user'], ['blocked', 'other_user']])
  assert.deepEqual([laptop.now?.hub, desktop.on], ['Desktop', true])
  studio.refuses = false
  assert.equal((await s.press('again', {})).status, 200)
  await s.go(all, 12, () => s.safe(callers))
  await usesOnly(s, studio, callers)
})

test('a computer that sleeps, is paused or has an older version keeps the old hub on until it has changed over or is left out', async t => {
  for (const how of ['sleeps', 'paused', 'older', 'left out'] as const) {
    const s = await setup(t)
    const { desktop, laptop, mini, studio, all, callers } = await s.world()
    const pause = (on: boolean) => s.call('PUT', `/machines/${mini.machineId}/paused`, s.person.headers, { paused: on })
    if (how === 'older') mini.version = BEFORE_MOVES
    if (how === 'paused') assert.ok((await pause(true)).status < 300)
    const awake = how === 'older' ? all : all.filter(one => one !== mini)
    s.away(2 * MINUTE)
    await s.go(awake, 1)
    await s.move(studio, callers, desktop)
    await s.go(awake, 10, () => s.safe(callers))
    const plan = await s.plan()
    assert.deepEqual([how, laptop.now?.hub, mini.now?.hub, desktop.on, plan?.from?.endedAt], [how, 'Studio', 'Desktop', true, null])
    assert.deepEqual(plan?.computers.map(({ state, reason }) => [state, reason]), [['joined', null], how === 'older' ? ['blocked', 'too_old'] : how === 'paused' ? ['blocked', 'paused'] : ['joining', null]])
    if (how === 'left out') await s.move(studio, [laptop], desktop)
    if (how === 'older') mini.version = studio.version
    if (how === 'paused') assert.ok((await pause(false)).status < 300)
    await s.go(how === 'left out' ? awake : all, 12, () => s.safe(how === 'left out' ? [laptop] : callers))
    assert.deepEqual([how, desktop.on, typeof (await s.plan())?.from?.endedAt], [how, false, 'string'])
    if (how !== 'left out') await usesOnly(s, studio, callers)
  }
})

test('jobs that run through the old hub, own ones and a teammate’s, keep it on until they end, and "Turn off now" doesn’t wait for them', async t => {
  for (const hurry of [false, true]) {
    const s = await setup(t)
    const { desktop, laptop, studio, all, callers } = await s.world()
    s.now.jobs = [{ id: 'run_own', machine: laptop.machineId }, { id: 'run_theirs', machine: null }]
    await s.move(studio, callers, desktop)
    await s.go(all, 10, () => s.safe(callers))
    const { from } = (await s.plan())!
    assert.deepEqual([from?.jobs, from?.teammates, desktop.on, laptop.left?.hub, laptop.now?.hub], [['run_own'], 1, true, 'Desktop', 'Studio'])
    assert.ok(!JSON.stringify(from).includes('run_theirs'))
    if (hurry) {
      assert.equal((await s.press('now')).status, 200)
      await s.go(all, 2, () => s.safe(callers))
      assert.equal(desktop.on, false)
    }
    s.now.jobs = [{ id: 'run_theirs', machine: null }]
    await s.go(all, 3, () => s.safe(callers))
    assert.deepEqual([laptop.left, desktop.on], [null, !hurry])
    s.now.jobs = []
    await s.go(all, 4, () => s.safe(callers))
    await usesOnly(s, studio, callers)
    assert.deepEqual([desktop.on, desktop.offs], [false, 1])
  }
})

test('work that needs an account which the new hub lacks holds the change-over and the old hub, until a pair or "Turn off now"', async t => {
  for (const by of ['pair', 'now'] as const) {
    const s = await setup(t)
    const { desktop, studio, all, callers } = await s.world()
    s.now.needs = [{ by: 'order', agent: 'claude', account: 'old-1' }, { by: 'waiting', agent: 'claude', account: 'old-1' }, { by: 'setting', agent: 'claude', account: null }]
    const missing: HubPlanMissing[] = [{ agent: 'claude', kind: 'account', reason: 'absent', account: 'old-1', label: 'DeepSeek', pair: 'old-1', to: null, by: ['order', 'waiting'] }]
    await s.move(studio, callers, desktop)
    await s.go(all, 8, () => s.safe(callers))
    assert.deepEqual([(await s.plan())?.from?.missing, desktop.on, callers.map(({ now }) => now?.hub)], [missing, true, ['Desktop', 'Desktop']])
    if (by === 'now') assert.equal((await s.press('now')).status, 200)
    else await s.move(studio, callers, desktop, { accounts: { 'old-1': { to: 'new-1', paid: true } } })
    await s.go(all, 10, () => s.safe(callers))
    await usesOnly(s, studio, callers)
    assert.deepEqual([desktop.on, (await s.plan())?.from?.missing], [false, by === 'now' ? missing : []])
  }
})

test('a pair that costs money needs the owner’s yes, which is stored with its time; Legan judges the cost itself and pairs nothing by its name', async t => {
  const s = await setup(t)
  const { desktop, studio, all, callers } = await s.world()
  studio.accounts = [account('new-1', 'DeepSeek'), account('new-2', 'Qwen', 'local'), account('new-3', 'Other')]
  s.now.needs = [{ by: 'order', agent: 'claude', account: 'old-1' }]
  await s.move(studio, callers, desktop)
  await s.go(all, 6)
  assert.deepEqual([(await s.plan())?.from?.accounts, (await s.plan())?.from?.missing.length], [{}, 1], 'the same name is not a pair')
  const pairs = async () => (await s.plan())?.from?.accounts
  const ask = (accounts: object) => s.put(studio, callers, { from: desktop, accounts })
  for (const accounts of [{ 'old-1': { to: 'new-1' } }, { 'old-1': { to: 'new-1', costs: false } }, { 'old-1': { to: 'not-there' } }, { 'old-1': { to: 'new-2' }, 'old-2': { to: 'new-1' } }]) {
    const { status, code } = await ask(accounts)
    assert.deepEqual([status, code, await pairs()], [409, 'hub_pair_costs', {}], JSON.stringify(accounts))
  }
  for (const accounts of [{ 'old-1': 'new-1' }, { 'old-1': { to: 'new-1', paid: { at: '2020-01-01T00:00:00.000Z' } } }]) assert.equal((await ask(accounts)).status, 400)
  const at = s.platform.clock.now().toISOString()
  assert.equal((await ask({ 'old-1': { to: 'new-1', paid: true } })).status, 200)
  assert.deepEqual(await pairs(), { 'old-1': { to: 'new-1', paid: { at } } })
  s.away(MINUTE)
  assert.equal((await ask({ 'old-1': { to: 'new-1' }, 'old-2': { to: 'new-2' } })).status, 200)
  assert.deepEqual(await pairs(), { 'old-1': { to: 'new-1', paid: { at } }, 'old-2': { to: 'new-2', paid: null } }, 'a yes stays with its pair, and a local model needs none')
  assert.equal((await ask({ 'old-1': { to: 'new-3' } })).code, 'hub_pair_costs', 'a yes to one account is not a yes to another')
  assert.equal((await ask({})).status, 200)
  assert.deepEqual(await pairs(), {})
})

test('a sign-in that is only on the old computer holds the end while that computer is off, never the change-over, and "Turn off now" ends that', async t => {
  const s = await setup(t)
  const { desktop, studio, all, callers } = await s.world()
  const others = all.filter(one => one !== desktop)
  s.now.needs = [{ by: 'waiting', agent: 'claude', account: null, signIn: 'claude/mark/one' }]
  s.away(2 * MINUTE)
  await s.move(studio, callers, desktop)
  await s.go(others, 10)
  await usesOnly(s, studio, callers)
  const plan = await s.plan()
  assert.deepEqual([plan?.from?.state, plan?.from?.endedAt, plan?.from?.missing.map(({ kind }) => kind)], ['waits', null, ['subscription']])
  assert.equal((await s.press('now')).status, 200)
  assert.equal(typeof (await s.plan())?.from?.endedAt, 'string')
})

test('"Stay on Desktop": before the change-over nothing has happened, afterwards everyone goes back the same way, and Studio stays on', async t => {
  for (const rounds of [0, 1, 2, 3, 4, 5, 6]) {
    const s = await setup(t)
    const { desktop, laptop, studio, all, callers } = await s.world()
    s.now.jobs = [{ id: 'run_theirs', machine: null }]
    await s.move(studio, callers, desktop)
    await s.go(all, rounds, () => s.safe(callers))
    await s.beat(laptop)
    if (rounds === 1) {
      assert.equal((await s.stay()).code, 'hub_turning_on')
      await s.go(all, 1, () => s.safe(callers))
    }
    const last = (await s.plan())!.press
    assert.equal((await s.stay()).status, 204)
    assert.ok(((await s.plan())?.press ?? last + 1) > last)
    assert.equal((await s.stay()).status, 204)
    if (rounds === 6) assert.equal((await s.put(desktop, callers)).status, 200)
    await s.go(all, 12, () => s.safe(callers))
    await usesOnly(s, desktop, callers)
    assert.deepEqual([rounds, desktop.on, desktop.offs, studio.offs], [rounds, true, 0, 0])
    assert.ok(rounds < 2 || studio.on)
    const { rowCount } = await s.platform.db.query("select 1 from machines_hub_plans where from_id is not null and ended_at is null")
    assert.equal(rowCount, 0)
  }
})

test('another hub can’t be picked while computers change over, and the same move can be asked for again', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all, callers } = await s.world()
  const attic = await s.pair('Attic')
  await s.go([attic], 1)
  s.now.jobs = [{ id: 'run_theirs', machine: null }]
  await s.move(studio, callers, desktop)
  await s.go(all, 8, () => s.safe(callers))
  assert.equal(laptop.now?.hub, 'Studio')
  for (const ask of [() => s.put(attic, callers), () => s.put(attic, callers, { from: studio, go: true }), () => s.put(desktop, callers, { from: studio, go: true })]) assert.deepEqual([(await ask()).code], ['hub_move_open'])
  assert.equal((await s.put(studio, callers, { from: studio, go: true })).code, 'same_hub')
  const { id } = (await s.plan())!
  assert.equal((await s.move(studio, callers, desktop)).id, id)
  s.now.jobs = []
  await s.go([...all, attic], 6, () => s.safe(callers))
  await usesOnly(s, studio, callers)
})

test('only the owner presses: another person of the same workspace can’t start, stop, hurry, repeat or take back anything, and learns nothing', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all, callers } = await s.world()
  const mira = await testSignIn(s.app, s.platform)
  const [attic, cellar] = [await s.pair('Attic', { owner: mira.accountId }), await s.pair('Cellar', { owner: mira.accountId })]
  await s.go([attic, cellar], 1)
  s.now.jobs = [{ id: 'run_theirs', machine: null }]
  await s.move(studio, callers, desktop)
  await s.go(all, 6)
  const { id } = (await s.plan())!
  const before = await s.plan()
  for (const res of [await s.press('now', undefined, mira.headers), await s.press('again', {}, mira.headers), await s.press('again', { machine: desktop.machineId }, mira.headers)]) assert.deepEqual([res.status, res.code], [409, 'hub_plan_gone'])
  await s.stay(mira.headers)
  for (const res of [
    await s.put(studio, callers, { from: desktop, go: true }, mira.headers), await s.put(studio, [], { from: attic }), await s.put(attic, [], { from: desktop }), await s.put(studio, [cellar], { from: desktop }),
    await s.call('GET', `/machines/${studio.machineId}/hub/plan?from=${attic.machineId}`, s.person.headers), await s.call('GET', `/machines/${attic.machineId}/hub/plan?from=${desktop.machineId}`, mira.headers),
  ]) assert.deepEqual([res.status, res.code], [404, 'computer_not_found'])
  assert.deepEqual([await s.plan(), desktop.on, laptop.now?.hub], [before, true, 'Studio'])
  s.now.jobs = []
  s.away(2 * MINUTE)
  await s.press('now')
  await s.go(callers, 2)
  const [off] = await s.kept()
  assert.equal(off?.kept, true)
  assert.equal((await s.call('DELETE', `/machines/${desktop.machineId}/hub/requests/${off?.id}`, mira.headers)).status, 404)
  assert.equal((await s.kept()).length, 1)
  assert.notEqual(id, '')
})

test('the old hub is back after the move: turned on there by hand since, it stays on; a press for it or a removal drops the kept request', async t => {
  for (const how of ['by hand', 'turned on in Router', 'taken back', 'removed', 'busy at first', 'connected again'] as const) {
    const s = await setup(t)
    const { desktop, studio, all, callers } = await s.world()
    const others = all.filter(one => one !== desktop)
    s.away(2 * MINUTE)
    await s.move(studio, callers, desktop)
    await s.go(others, 10)
    const [off] = await s.kept()
    assert.deepEqual([how, off?.kept, (await s.plan())?.from?.state], [how, true, 'waits'])
    s.away(7 * DAY)
    let back = desktop
    if (how === 'by hand') desktop.turn++
    if (how === 'taken back') assert.equal((await s.call('DELETE', `/machines/${desktop.machineId}/hub/requests/${off?.id}`, s.person.headers)).status, 204)
    if (how === 'removed') assert.equal((await s.call('DELETE', `/machines/${desktop.machineId}`, s.person.headers)).status, 204)
    if (how === 'busy at first' || how === 'turned on in Router') desktop.fails = 'busy'
    if (how === 'connected again') {
      back = await s.pair('Desktop', { previousToken: desktop.token, on: true })
      desktop.on = false
    }
    if (how === 'removed') {
      await s.go(others, 2)
      assert.equal((await s.plan())?.from?.state ?? 'off', 'off')
      continue
    }
    await s.go([...others, back], 2)
    if (how === 'busy at first' || how === 'turned on in Router') {
      assert.equal(desktop.on, true)
      desktop.fails = null
      if (how === 'turned on in Router') assert.equal((await s.call('POST', `/machines/${desktop.machineId}/hub/requests`, s.person.headers, { action: 'hub_on' })).status, 202)
      s.away(11 * MINUTE)
      await s.go(all, 2)
    }
    const stays = how === 'by hand' || how === 'turned on in Router' || how === 'taken back'
    assert.deepEqual([how, back.on], [how, stays])
    const from = (await s.plan())?.from
    assert.deepEqual([how, from?.state], [how, stays ? 'on' : 'off'])
    if (how === 'by hand') assert.equal(from?.reason, 'turned_on_since')
    await s.go([...others, back], 3)
    assert.deepEqual([how, back.on], [how, stays], 'it is asked once and not again')
    await usesOnly(s, studio, callers)
  }
})

test('the new hub’s own computer and the old hub’s change over too, if they used the old hub', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all } = await s.world()
  await s.put(desktop, [laptop, studio])
  await s.go(all, 8)
  assert.equal(studio.now?.hub, 'Desktop')
  await s.move(studio, [laptop], desktop)
  await s.go(all, 14, () => s.safe([laptop, studio]))
  await usesOnly(s, studio, [laptop, studio])
  assert.equal(desktop.on, false)
})

test('a computer that is removed leaves the move; the new hub removed in the middle brings everybody back to the old one', async t => {
  for (const gone of ['mini', 'studio'] as const) {
    const s = await setup(t)
    const world = await s.world()
    const { desktop, laptop, studio, all, callers } = world
    s.now.jobs = [{ id: 'run_theirs', machine: null }]
    await s.move(studio, callers, desktop)
    await s.go(all, 8, () => s.safe(callers))
    assert.equal(laptop.now?.hub, 'Studio')
    assert.equal((await s.call('DELETE', `/machines/${world[gone].machineId}`, s.person.headers)).status, 204)
    s.now.jobs = []
    const left = all.filter(one => one !== world[gone])
    await s.go(left, 12)
    await usesOnly(s, gone === 'mini' ? studio : desktop, callers.filter(one => one !== world[gone]))
    assert.equal(desktop.on, gone === 'studio')
  }
})

test('a computer that is connected again in the middle goes on with the move', async t => {
  const s = await setup(t)
  const { desktop, laptop, mini, studio, all } = await s.world()
  await s.move(studio, [laptop, mini], desktop)
  await s.go(all, 2)
  const again = await s.pair('Laptop', { previousToken: laptop.token, now: laptop.now, next: laptop.next, left: laptop.left })
  await s.go([desktop, again, mini, studio], 14)
  await usesOnly(s, studio, [again, mini])
  assert.equal(desktop.on, false)
})

test('an ended move follows the old hub, blocks nothing, and goes with "Done", a new plan or after thirty days; until then the old hub’s record stays', async t => {
  for (const how of ['done', 'new plan', 'thirty days'] as const) {
    const s = await setup(t)
    const { desktop, laptop, studio, all, callers } = await s.world()
    await s.move(studio, callers, desktop)
    await s.go(all, 14, () => s.safe(callers))
    const { endedAt } = (await s.plan())!.from!
    const hubs = async () => (await s.records().snapshot(s.person.accountId, s.person.accountId)).records.filter(({ collection, deleted }) => collection === 'hubs' && !deleted).map(({ data }) => data as { machine: string; on: boolean; callers: unknown[]; accounts: unknown[] })
    const old = async () => (await hubs()).find(({ machine }) => machine === desktop.machineId)
    assert.partialDeepStrictEqual(await old(), { on: false, callers: [], accounts: desktop.accounts })
    const now = await s.press('now')
    assert.deepEqual([now.status, now.code], [409, 'hub_plan_gone'])
    const late = [await s.press('again', { machine: desktop.machineId }), await s.call('PUT', '/hub-plan', s.person.headers, { plan: (await s.plan())?.id, hub: studio.machineId, computers: [laptop.machineId], from: desktop.machineId, go: true })]
    for (const { status, code } of late) assert.deepEqual([status, code], [409, 'hub_plan_gone'], 'a press from a page that is behind changes nothing')
    s.away(DAY)
    await s.go(all, 2)
    assert.equal((await s.plan())?.from?.endedAt, endedAt)
    if (how === 'done') assert.equal((await s.stay()).status, 204)
    if (how === 'new plan') {
      const { status, body } = await s.put(desktop, [laptop], { from: studio, go: true })
      assert.deepEqual([status, (body as { plan: HubPlan }).plan.from?.machine], [200, studio.machineId])
      await s.go(all, 14)
      await usesOnly(s, desktop, [laptop])
      continue
    }
    if (how === 'thirty days') {
      s.away(28 * DAY)
      await s.handle.sweep()
      assert.ok(await s.plan())
      s.away(2 * DAY)
      await s.handle.sweep()
    }
    assert.deepEqual([how, await s.plan(), await old()], [how, null, undefined])
    await s.go(all, 2)
    await usesOnly(s, studio, callers)
  }
})

test('nothing of the move holds a key or an address in the plan, and a planted key is nowhere', async t => {
  const s = await setup(t)
  const { desktop, studio, all, callers } = await s.world()
  s.planted.on = true
  await s.move(studio, callers, desktop)
  await s.go(all, 14, () => s.safe(callers))
  await usesOnly(s, studio, callers)
  const { rows: tables } = await s.platform.db.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = 'public'")
  assert.ok(tables.length > 20)
  for (const { name } of tables) {
    const { rows } = await s.platform.db.query<{ text: string }>(`select to_jsonb(t)::text as text from "${name}" t`)
    assert.equal(rows.some(({ text }) => text.includes(KEY)), false, name)
  }
  assert.ok(!JSON.stringify(await s.plan()).includes('100.64'))
})

test('a computer that says it has changed over before Legan let it is refused, and nothing changes', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all, callers } = await s.world()
  await s.move(studio, callers, desktop, {})
  await s.go(all, 6)
  const before = await s.rows()
  const next = before.find(({ caller_id, place }) => caller_id === laptop.machineId && place === 'next')
  assert.equal(next?.state, 'joined')
  for (const [who, join] of [[laptop, next!.id], [desktop, next!.id], [laptop, `join_${'0'.repeat(26)}`], [laptop, 'x']] as const) {
    const { status, code } = await s.call('POST', '/runner/hub/moved', s.by(who), { join })
    assert.deepEqual([status, code], [404, 'hub_join_gone'])
  }
  assert.deepEqual(await s.rows(), before)
})

test('the newest press counts in the middle of a move: a computer the person leaves out or sends back to the old hub isn’t moved along', async t => {
  for (const how of ['left out', 'no hub', 'back to the old hub'] as const) {
    const s = await setup(t)
    const { desktop, laptop, mini, studio, all, callers } = await s.world()
    s.now.jobs = [{ id: 'run_theirs', machine: null }]
    await s.move(studio, callers, desktop, how === 'left out' ? {} : { go: true })
    await s.go(all, 8, () => s.safe(callers))
    if (how === 'left out') assert.equal((await s.call('PUT', '/hub-plan', s.person.headers, { hub: studio.machineId, computers: [laptop.machineId], leftOut: [mini.machineId], from: desktop.machineId, go: true })).status, 200)
    if (how === 'no hub') assert.equal((await s.call('DELETE', `/machines/${mini.machineId}/hub`, s.person.headers)).status, 204)
    if (how === 'back to the old hub') assert.equal((await s.call('PUT', `/machines/${mini.machineId}/hub`, s.person.headers, { hub: desktop.machineId })).status, 200)
    s.now.jobs = []
    await s.go(all, 12, () => s.safe([laptop]))
    const holds = how === 'back to the old hub'
    assert.deepEqual([how, laptop.now?.hub, desktop.on, (await s.rows()).some(({ caller_id, hub_id }) => caller_id === mini.machineId && hub_id === studio.machineId)], [how, 'Studio', holds, false])
    if (!holds) continue
    assert.deepEqual([mini.now?.hub, s.works(mini)], ['Desktop', true], 'a hub that a computer was sent back to stays on for it')
    assert.equal((await s.press('now')).status, 200)
    await s.go(all, 4, () => s.safe([laptop]))
    assert.deepEqual([desktop.on, typeof (await s.plan())?.from?.endedAt], [false, 'string'])
  }
})

test('"Turn off" for the new hub stops the move where it is, and "Turn on" goes on with it', async t => {
  const s = await setup(t)
  const { desktop, studio, all, callers } = await s.world()
  await s.move(studio, callers, desktop, {})
  await s.go(all, 6)
  const turn = (action: string) => s.call('POST', `/machines/${studio.machineId}/hub/requests`, s.person.headers, { action })
  assert.equal((await turn('hub_off')).status, 202)
  await s.move(studio, callers, desktop)
  await s.go(all, 6, () => s.safe(callers))
  assert.deepEqual([studio.on, desktop.on, callers.map(({ now }) => now?.hub), (await s.plan())?.hub.state], [false, true, ['Desktop', 'Desktop'], 'off'])
  assert.equal((await turn('hub_on')).status, 202)
  await s.go(all, 14, () => s.safe(callers))
  await usesOnly(s, studio, callers)
  assert.equal(desktop.on, false)
})

test('reports, presses and change-overs at the same moment never block each other for good, and the move ends as it should', async t => {
  const s = await setup(t)
  const { desktop, mini, studio, all, callers } = await s.world()
  await s.move(studio, callers, desktop)
  const answers: { status: number }[] = []
  const press = async (run: () => Promise<{ status: number }>) => void answers.push(await run())
  for (let round = 0; round < 8; round++) {
    await Promise.all([
      ...all.map(one => s.beat(one)),
      press(() => s.put(studio, callers, { from: desktop, go: true })),
      press(() => s.press('again', {})),
      press(() => s.call('PUT', `/machines/${mini.machineId}/paused`, s.person.headers, { paused: round % 2 === 0 })),
      press(() => s.call('GET', `/machines/${studio.machineId}/hub/plan?from=${desktop.machineId}`, s.person.headers)),
    ])
    await s.safe(callers)
    s.away(1000)
  }
  assert.deepEqual(answers.filter(({ status }) => status >= 500), [])
  await s.move(studio, callers, desktop)
  await s.go(all, 14, () => s.safe(callers))
  await usesOnly(s, studio, callers)
  assert.equal(desktop.on, false)
})

test('a computer that is sent back to the old hub, while its "turn off" is kept, has a hub when that computer is back', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all, callers } = await s.world()
  const others = all.filter(one => one !== desktop)
  s.away(2 * MINUTE)
  await s.move(studio, callers, desktop)
  await s.go(others, 10)
  assert.equal((await s.call('PUT', `/machines/${laptop.machineId}/hub`, s.person.headers, { hub: desktop.machineId })).status, 200)
  s.away(DAY)
  await s.go(others, 2)
  await s.go(all, 12)
  assert.deepEqual([desktop.on, laptop.now?.hub, s.works(laptop)], [true, 'Desktop', true])
})

test('the first computer is picked as the hub again, while its "turn off" is kept: the newest wish holds', async t => {
  const s = await setup(t)
  const { desktop, studio, all, callers } = await s.world()
  const others = all.filter(one => one !== desktop)
  s.away(2 * MINUTE)
  await s.move(studio, callers, desktop)
  await s.go(others, 10)
  assert.equal((await s.put(desktop, callers)).status, 200)
  s.away(DAY)
  await s.go(others, 2)
  await s.go(all, 12)
  assert.equal(desktop.on, true)
})

test('a computer can’t be sent to a hub that is turning off at this moment, and nothing changes', async t => {
  const s = await setup(t)
  const { desktop, laptop, studio, all, callers } = await s.world()
  s.away(2 * MINUTE)
  await s.move(studio, callers, desktop)
  await s.go(all.filter(one => one !== desktop), 10)
  const [kept] = await s.kept()
  assert.equal((await s.call('POST', '/runner/hub/requests/start', s.by(desktop), { request: kept?.id })).status, 200)
  const join = await s.current(laptop)
  const sent = await s.call('PUT', `/machines/${laptop.machineId}/hub`, s.person.headers, { hub: desktop.machineId })
  const picked = await s.put(desktop, callers)
  assert.deepEqual([sent.status, sent.code, picked.status, picked.code, await s.current(laptop), (await s.kept())[0]?.id], [409, 'hub_turning_off', 409, 'hub_turning_off', join, kept?.id])
})

test('a hub that is connected again keeps what the move changed under its new id', async t => {
  const s = await setup(t)
  const { desktop, studio, all, callers } = await s.world()
  await s.move(studio, callers, desktop)
  await s.go(all, 1)
  await s.platform.db.query('update machines_hub_plans set kept = $1, rest = $2', [JSON.stringify({ routes: { chat: { was: { source: `claude/hub/${desktop.machineId}` }, now: { source: `claude/hub/${studio.machineId}` } } } }), JSON.stringify({ computers: [desktop.machineId] })])
  const again = await s.pair('Desktop', { previousToken: desktop.token })
  const { rows: [plan] } = await s.platform.db.query<{ kept: unknown; rest: unknown }>('select kept, rest from machines_hub_plans')
  assert.notEqual(again.machineId, desktop.machineId)
  assert.deepEqual(plan?.rest, { computers: [again.machineId] })
  assert.deepEqual(plan?.kept, { routes: { chat: { was: { source: `claude/hub/${again.machineId}` }, now: { source: `claude/hub/${studio.machineId}` } } } })
})

test('each press for a move has a higher number than the one before, at the same moment too, and the end keeps the last one', async t => {
  const s = await setup(t)
  const { desktop, studio, all, callers } = await s.world()
  const numbers = [(await s.move(studio, callers, desktop)).press]
  const press = async (run: () => Promise<{ status: number }>) => {
    assert.ok((await run()).status < 300)
    numbers.push((await s.plan())!.press)
  }
  await press(() => s.press('now'))
  await press(() => s.press('again', {}))
  await press(() => s.put(studio, callers, { from: desktop }))
  await s.go(all, 14)
  assert.ok((await s.plan())?.from?.endedAt)
  assert.equal((await s.plan())?.press, numbers.at(-1))
  await press(async () => s.call('PUT', '/hub-plan', s.person.headers, { plan: (await s.plan())!.id, hub: studio.machineId, computers: [], from: desktop.machineId, accounts: {} }))
  assert.deepEqual(numbers, [...new Set(numbers)].toSorted((a, b) => a - b))
})

const JOB = { by: 'waiting', agent: 'claude', account: null } as const

test('after the end the rest follows only while the new hub is on, awake and used, and never for a computer that still uses the old one', async t => {
  const s = await setup(t)
  const { desktop, laptop, mini, studio, all, callers } = await s.world()
  await s.move(studio, callers, desktop)
  await s.go(all, 3)
  assert.equal((await s.call('PUT', `/machines/${mini.machineId}/hub`, s.person.headers, { hub: desktop.machineId })).status, 200)
  await s.go(all, 8)
  assert.equal((await s.press('now')).status, 200)
  await s.go(all, 6)
  const { endedAt } = (await s.plan())!.from!
  assert.deepEqual([typeof endedAt, mini.now?.hub], ['string', 'Desktop'])
  s.now.needs = [JOB]
  const follows = async (rounds = 2, who = all) => {
    s.now.followed.length = 0
    await s.go(who, rounds)
    return s.now.followed.length > 0
  }
  assert.equal(await follows(), true)
  assert.deepEqual(s.now.followed.at(-1)?.waiting, [mini.machineId])
  const pause = (paused: boolean) => s.call('PUT', `/machines/${studio.machineId}/paused`, s.person.headers, { paused })
  await pause(true)
  await s.go(all, 1)
  assert.equal(await follows(), false, 'paused')
  await pause(false)
  await s.go(all, 1)
  assert.equal(await follows(), true)
  studio.on = false
  await s.go(all, 1)
  assert.equal(await follows(), false, 'off')
  studio.on = true
  await s.go(all, 2)
  assert.equal(await follows(), true)
  s.away(2 * MINUTE)
  assert.equal(await follows(2, [laptop, mini]), false, 'asleep')
  await s.go(all, 2)
  assert.equal(await follows(), true)
  const send = async (it: typeof laptop, hub: typeof laptop) => assert.equal((await s.call('PUT', `/machines/${it.machineId}/hub`, s.person.headers, { hub: hub.machineId })).status, 200)
  assert.equal((await s.call('DELETE', `/machines/${laptop.machineId}/hub`, s.person.headers)).status, 204)
  assert.equal(await follows(), false, 'no computer uses it')
  desktop.on = true
  await send(mini, studio)
  await s.go(all, 4)
  assert.equal(await follows(), true)
  await send(mini, desktop)
  await send(laptop, studio)
  await s.go(all, 4)
  assert.deepEqual([mini.now?.hub, laptop.now?.hub, await follows()], ['Desktop', 'Studio', false], 'a computer that had left the old hub is sent back to it')
})

test('after the end a computer that is sent back to the old hub, or work for it, ends the following for good', async t => {
  for (const how of ['a computer', 'work'] as const) {
    const s = await setup(t)
    const { desktop, laptop, studio, all, callers } = await s.world()
    await s.move(studio, callers, desktop)
    await s.go(all, 14)
    s.now.needs = [JOB]
    await s.go(all, 2)
    assert.ok(s.now.followed.length > 0)
    const send = async (hub: typeof laptop) => assert.equal((await s.call('PUT', `/machines/${laptop.machineId}/hub`, s.person.headers, { hub: hub.machineId })).status, 200)
    desktop.on = true
    await s.go(all, 2)
    if (how === 'work') s.now.rest = () => null
    else await send(desktop)
    await s.go(all, 4)
    s.now.rest = last => last
    if (how === 'a computer') await send(studio)
    await s.go(all, 4)
    s.now.followed.length = 0
    await s.go(all, 3)
    assert.deepEqual([how, laptop.now?.hub, s.now.followed.length, (await s.plan())?.from?.missing], [how, 'Studio', 0, []])
  }
})

test('a yes for a move that has ended counts only for its own two hubs', async t => {
  const s = await setup(t)
  const { desktop, laptop, mini, studio, all, callers } = await s.world()
  await s.move(studio, callers, desktop)
  await s.go(all, 14)
  const { id, from } = (await s.plan())!
  assert.ok(from?.endedAt)
  const yes = (more: object) => s.call('PUT', '/hub-plan', s.person.headers, { plan: id, hub: studio.machineId, from: desktop.machineId, computers: [laptop.machineId], accounts: { claude: { to: 'new-1', paid: true } }, ...more })
  for (const more of [{ hub: mini.machineId }, { from: mini.machineId }]) assert.deepEqual([(await yes(more)).code, (await s.plan())?.from?.accounts], ['hub_plan_gone', {}])
  assert.equal((await yes({})).status, 200)
  assert.equal((await s.plan())?.from?.accounts['claude']?.to, 'new-1')
})

test('a computer that went back to the old hub is left out while that hub sleeps: the move ends for the others, and that hub turns off when it is back', async t => {
  const s = await setup(t)
  const { desktop, laptop, mini, studio, all, callers } = await s.world()
  await s.move(studio, callers, desktop)
  await s.go(all, 3)
  assert.equal((await s.call('PUT', `/machines/${mini.machineId}/hub`, s.person.headers, { hub: desktop.machineId })).status, 200)
  await s.go(all, 8)
  s.away(2 * MINUTE)
  const others = [laptop, mini, studio]
  await s.go(others, 2)
  assert.equal((await s.call('PUT', '/hub-plan', s.person.headers, { plan: (await s.plan())?.id, hub: studio.machineId, computers: [laptop.machineId], leftOut: [mini.machineId], from: desktop.machineId, go: true })).status, 200)
  await s.go(others, 6)
  assert.deepEqual([typeof (await s.plan())?.from?.endedAt, (await s.plan())?.from?.state, laptop.now?.hub, mini.now?.hub], ['string', 'waits', 'Studio', 'Desktop'])
  await s.go(all, 4)
  assert.equal(desktop.on, false)
})

test('nobody counts as taken out of a hub because of a move, "Stay on Desktop", or a new hub that is removed, also after "Stay", while a computer that uses it is offline', async t => {
  for (const how of ['move', 'stay', 'removed', 'stay, then removed'] as const) {
    const s = await setup(t)
    const { desktop, laptop, mini, studio, all, callers } = await s.world()
    const outs = async () => (await s.platform.db.query('select machine_id, hub_id from machines_hub_taken_out')).rows
    const nobody = async () => assert.deepEqual(await outs(), [], how)
    await s.move(studio, callers, desktop)
    if (how === 'move') await s.go(all, 14, nobody)
    else {
      s.now.jobs = [{ id: 'run_theirs', machine: null }]
      for (let i = 0; i < 12 && (await s.current(mini))?.hub_id !== studio.machineId; i++) await s.go(all, 1, nobody)
      assert.equal((await s.current(mini))?.hub_id, studio.machineId)
      s.away(2 * MINUTE)
      const awake = all.filter(one => one !== mini && (!how.includes('removed') || one !== studio))
      await s.go(awake, 1, nobody)
      if (how.startsWith('stay')) assert.equal((await s.stay()).status, 204)
      if (how.endsWith('removed')) assert.equal((await s.call('DELETE', `/machines/${studio.machineId}`, s.person.headers)).status, 204)
      await s.go(awake, 4, nobody)
      await s.go([...awake, mini], 10, nobody)
      await usesOnly(s, desktop, [laptop, mini])
    }
    await nobody()
  }
})
