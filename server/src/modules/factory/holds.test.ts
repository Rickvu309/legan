import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, newId, startModules } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { withFactory } from './testing/bench.ts'
import { orderIn, setupPresses } from './testing/presses.ts'
import { giveDeskTo, somebodyElse } from './testing/twoPeople.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const GO_ON = 'The account’s limit was reached. Select Go on to start.'
const NO_TIME = 'The account’s limit was reached, and Legan doesn’t know when it ends. Select Go on to start.'
const TRIAL = 'One build goes first, to see if the account has room again.'

const ordersOf = (specs: readonly RunSpec[]) => specs.map(orderIn)

async function holding({ on = true, atOnce = 1 } = {}) {
  const limitHold = new Set([newId('acct')])
  const s = await setupPresses(on ? { limitHold } : {})
  if (on) limitHold.add(s.person.accountId)
  const { clock } = s.platform
  const allow = (n: number) => s.call(s.person, 'PUT', `/machines/${s.desk.machineId}/at-once`, { atOnce: n })
  assert.equal((await allow(atOnce)).status, 200)
  const pressed = async (n: number, extra: Record<string, unknown> = {}) => {
    const ids: string[] = []
    for (let i = 0; i < n; i++) ids.push(await s.add())
    assert.deepEqual((await s.pressAll(ids, { anyway: true, ...extra })).body.press.started, ids)
    return ids
  }
  const sweep = async () => { for (let i = 0; i < 5; i++) await s.runs.sweep() }
  const claim = async (running: string[] = []) => {
    await sweep()
    return s.desk.claim(running)
  }
  const inMs = (ms: number) => new Date(clock.now().getTime() + ms).toISOString()
  const stops = (spec: RunSpec, resetsAt?: string, window = 'five_hour') => s.desk.report(spec, [{ seq: 1, type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window, ...(resetsAt && { resetsAt }) } }])
  const first = async (): Promise<RunSpec> => {
    const [spec] = await claim()
    assert.ok(spec)
    return spec
  }
  const run = async (id: string) => {
    const found = await s.runs.get(s.person.accountId, (await s.attemptOf(id))!.run as RunSpec['id'])
    assert.ok(found)
    return found
  }
  const said = async (ids: readonly string[]) => {
    await sweep()
    return Promise.all(ids.map(async id => (await run(id)).queuedReason))
  }
  const holdOf = async (id: string) => (await s.attemptOf(id))?.hold
  const waits = (ids: readonly string[]) => Promise.all(ids.map(async id => (await holdOf(id))?.waits ?? null))
  const pass = async (ms: number) => {
    clock.advance(ms)
    await s.desk.claim()
    await s.look()
  }
  const goOn = (id: string) => s.post<{ hold: string }>(`/factory/holds/${id}/go-on`)
  const openHolds = async () => (await s.platform.db.query<{ n: number }>('select count(*)::int as n from factory_holds where ended_at is null')).rows[0]?.n
  const limited = async (n: number, resetsAt?: string) => {
    const [stopped, ...rest] = await pressed(n)
    assert.ok(stopped)
    const spec = await first()
    assert.equal(orderIn(spec), stopped)
    assert.equal(await stops(spec, resetsAt), 200)
    return { stopped, rest }
  }
  const mixed = async (models: readonly (string | null)[]) => {
    const ids: string[] = []
    for (const model of models) {
      const id = await s.add()
      ids.push(id)
      assert.equal((await s.post(`/factory/work-orders/${id}/attempts`, { pick: { ...s.pick, model } })).status, 200)
      await s.desk.report(await first(), [{ seq: 1, type: 'failed', error: 'It broke.' }])
    }
    const made = await s.pressAll(ids, { anyway: true, pick: undefined })
    assert.deepEqual(made.body.press?.started, ids, JSON.stringify(made.body))
    return ids
  }
  const modelOf = async (id: string) => (await s.attemptOf(id, 2))?.target.model
  const waitsNow = (ids: readonly string[]) => Promise.all(ids.map(async id => (await s.attemptOf(id, 2))?.hold?.waits ?? null))
  const saidNow = async (ids: readonly string[]) => {
    await sweep()
    return Promise.all(ids.map(async id => (await s.runs.get(s.person.accountId, (await s.attemptOf(id, 2))!.run as RunSpec['id']))?.queuedReason))
  }
  return { ...s, mixed, modelOf, waitsNow, saidNow, clock, limitHold, allow, pressed, sweep, claim, inMs, stops, first, run, said, holdOf, waits, pass, goOn, openHolds, limited }
}

test('one of four builds stops at the limit: the three others wait, say why, and one starts two minutes after the reset', async () => {
  const s = await holding()
  const resetsAt = s.inMs(HOUR)
  const { stopped, rest } = await s.limited(4, resetsAt)
  assert.deepEqual(await s.claim(), [])
  assert.deepEqual(await s.said(rest), Array(3).fill('Waiting for the account’s limit to reset.'))
  assert.deepEqual((await s.holdOf(rest[0]!)), { id: (await s.holdOf(rest[1]!))?.id, waits: 'reset', resetsAt })
  assert.deepEqual([await s.stage(stopped), (await s.orderOf(stopped)).data.attempts], ['failed', 1], 'the build that stopped stays stopped')
  await s.pass(HOUR + MINUTE)
  assert.deepEqual(await s.claim(), [])
  await s.pass(MINUTE)
  const given = await s.claim()
  assert.deepEqual(ordersOf(given), [rest[0]])
  assert.deepEqual([await s.said(rest.slice(1)), await s.waits(rest)], [[TRIAL, TRIAL], [null, 'trial', 'trial']])
  await s.done(given[0]!)
  await s.allow(2)
  assert.deepEqual(ordersOf(await s.claim()), rest.slice(1))
  assert.deepEqual([await s.openHolds(), await s.waits(rest)], [0, [null, null, null]])
})

test('when the build that tries meets the limit again, the rest wait for Go on, which releases them once', async () => {
  const s = await holding()
  const { rest } = await s.limited(4, s.inMs(HOUR))
  await s.pass(HOUR + 2 * MINUTE)
  await s.stops(await s.first(), s.inMs(HOUR))
  assert.deepEqual([await s.claim(), await s.said(rest.slice(1)), await s.waits(rest)], [[], [GO_ON, GO_ON], [null, 'go_on', 'go_on']])
  await s.pass(3 * HOUR)
  assert.deepEqual(await s.claim(), [], 'nothing tries a second time by itself')
  const { id } = (await s.holdOf(rest[1]!))!
  for (let i = 0; i < 2; i++) assert.deepEqual([(await s.goOn(id)).status, await s.openHolds()], [200, 0])
  s.clock.advance(MINUTE)
  const next = await s.first()
  assert.equal(orderIn(next), rest[1])
  await s.stops(next, s.inMs(HOUR))
  assert.deepEqual([await s.claim(), await s.waits(rest.slice(2)), await s.openHolds()], [[], ['reset'], 1], 'a later limit is a new hold')
  assert.equal((await s.goOn(id)).status, 200)
  assert.deepEqual([await s.claim(), await s.openHolds(), await s.waits(rest.slice(2))], [[], 1, ['reset']], 'the ended hold releases nothing more')
})

for (const [why, resetsIn, words] of [['has no reset time', null, NO_TIME], ['resets in more than six hours', 6 * HOUR + 1, GO_ON]] as const) test(`a limit that ${why} waits for Go on from the start, and says ${resetsIn === null ? 'that Legan doesn’t know when it ends' : 'only that it was reached'}`, async () => {
  const s = await holding()
  const { rest } = await s.limited(3, resetsIn === null ? undefined : s.inMs(resetsIn))
  assert.deepEqual([await s.said(rest), await s.waits(rest)], [[words, words], ['go_on', 'go_on']])
  await s.pass(8 * HOUR)
  assert.deepEqual(await s.claim(), [])
  await s.goOn((await s.holdOf(rest[0]!))!.id)
  assert.deepEqual(ordersOf(await s.claim()), rest.slice(0, 1))
})

test('when the build that tries meets a limit without a time, the rest say that Legan doesn’t know when it ends', async () => {
  const s = await holding()
  const { rest } = await s.limited(4, s.inMs(HOUR))
  await s.pass(HOUR + 2 * MINUTE)
  await s.stops(await s.first())
  assert.deepEqual([await s.claim(), await s.said(rest.slice(1)), await s.waits(rest)], [[], [NO_TIME, NO_TIME], [null, 'go_on', 'go_on']])
})

test('a build that a person stops while it tries, or whose computer goes away, frees the next one and not all', async () => {
  const s = await holding()
  const { rest } = await s.limited(5, s.inMs(HOUR))
  await s.pass(HOUR + 2 * MINUTE)
  await s.settle(s.runs.stop(s.person.accountId, (await s.run(rest[0]!)).id))
  assert.deepEqual(await s.waits(rest), [null, null, 'trial', 'trial'])
  const trying = await s.first()
  assert.equal(orderIn(trying), rest[1])
  assert.equal(await s.desk.report(trying, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }]), 200)
  await s.lose()
  await s.sweep()
  await s.platform.outbox.drain()
  assert.deepEqual([await s.stage(rest[1]!), await s.waits(rest.slice(2))], ['failed', [null, 'trial']])
  assert.deepEqual(ordersOf(await s.claim()), [rest[2]])
})

test('a build that broke before the AI worked frees the next one, and one that worked shows that the plan has room', async () => {
  const s = await holding()
  const { rest } = await s.limited(5, s.inMs(HOUR))
  await s.pass(HOUR + 2 * MINUTE)
  await s.desk.report(await s.first(), [{ seq: 1, type: 'failed', error: 'No code.', reason: 'fetch_failed' }])
  assert.deepEqual(await s.waits(rest), [null, null, 'trial', 'trial'])
  await s.desk.report(await s.first(), [{ seq: 1, type: 'failed', error: 'Nothing changed.', reason: 'no_changes', tokens: { total: { haiku: { fresh: 5, cached: 0, written: 0, output: 7 } } } }])
  assert.deepEqual([await s.waits(rest), await s.openHolds()], [[null, null, null, null], 0])
})

test('only the builds of that press on that account are held', async () => {
  const s = await holding({ atOnce: 4 })
  const laptop = await s.computer(s.person, 'Laptop')
  const [stopped] = await s.pressed(1)
  const [other] = await s.pressed(1)
  const single = await s.add()
  const given = await s.claim()
  assert.deepEqual(ordersOf(given), [stopped, other])
  await s.stops(given[0]!, s.inMs(HOUR))
  assert.equal((await s.post(`/factory/work-orders/${single}/attempts`, { pick: s.pick })).status, 200)
  const more = await s.pressed(1)
  assert.deepEqual(ordersOf(await s.claim([given[1]!.id])), [single, ...more])
  await s.pressed(1, { pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } })
  assert.equal((await laptop.claim()).length, 1)
})

test('a build that joins the queue while its account is held is not taken, also by a computer that asks at once', async () => {
  const s = await holding()
  const [a, b, late] = [await s.add(), await s.add(), await s.add([s.id])]
  const delivery = await s.open()
  assert.deepEqual((await s.pressAll([a, b, late])).body.press.waiting, [late])
  await s.stops(await s.first(), s.inMs(HOUR))
  await s.see(delivery, 'merged')
  await s.look()
  assert.equal(await s.stage(late), 'queued')
  assert.deepEqual(await s.desk.claim(), [])
  assert.deepEqual([await s.waits([b, late]), (await s.run(late)).state], [['reset', 'reset'], 'queued'])
})

test('a server that started after the limit frees the build, and two that look at once free one', async () => {
  const s = await holding({ atOnce: 2 })
  const pressed = await s.pressed(5)
  const given = await s.claim()
  assert.deepEqual(ordersOf(given), pressed.slice(0, 2))
  await s.stops(given[0]!, s.inMs(HOUR))
  const later = await Promise.all([1, 2].map(() => s.secondServer({ limitHold: s.limitHold })))
  s.clock.advance(HOUR + 2 * MINUTE)
  for (const one of later) one.platform.clock.set(s.clock.now())
  await Promise.all(later.map(one => one.look()))
  await s.platform.outbox.drain()
  assert.deepEqual([await s.waits(pressed.slice(2)), await s.openHolds()], [[null, 'trial', 'trial'], 1])
})

test('of two builds that stop at the limit the later reset counts, and one that ran on changes nothing while another tries', async () => {
  const s = await holding({ atOnce: 3 })
  const pressed = await s.pressed(6)
  const [a, b, c] = await s.claim()
  const rest = pressed.slice(3)
  await s.stops(a!, s.inMs(HOUR))
  const later = s.inMs(2 * HOUR)
  await s.stops(b!, later)
  assert.deepEqual([(await s.holdOf(rest[0]!))?.resetsAt, await s.openHolds()], [later, 1])
  s.clock.advance(HOUR + 2 * MINUTE)
  await s.look()
  assert.deepEqual(await s.waits(rest), ['reset', 'reset', 'reset'])
  s.clock.advance(HOUR)
  await s.look()
  assert.deepEqual(await s.waits(rest), [null, 'trial', 'trial'])
  await s.stops(c!, s.inMs(HOUR))
  assert.deepEqual([await s.waits(rest), await s.openHolds()], [[null, 'trial', 'trial'], 1])
})

test('a second build that stops with a reset more than six hours away makes the rest wait for Go on', async () => {
  const s = await holding({ atOnce: 2 })
  const rest = (await s.pressed(3)).slice(2)
  const [a, b] = await s.claim()
  await s.stops(a!, s.inMs(HOUR))
  await s.stops(b!, s.inMs(7 * HOUR))
  assert.deepEqual(await s.waits(rest), ['go_on'])
  await s.pass(8 * HOUR)
  assert.deepEqual(await s.waits(rest), ['go_on'])
})

test('without the switch every build starts and stops by itself, and nothing is stored', async () => {
  const s = await holding({ on: false })
  const { rest } = await s.limited(3, s.inMs(HOUR))
  assert.deepEqual([await s.waits(rest), await s.openHolds()], [[null, null], 0])
  for (const id of rest) {
    const spec = await s.first()
    assert.equal(orderIn(spec), id)
    await s.stops(spec, s.inMs(HOUR))
  }
  assert.equal(await s.openHolds(), 0)
})

test('only the person whose builds wait can select Go on', async () => {
  const s = await holding()
  const { rest } = await s.limited(3)
  const { id } = (await s.holdOf(rest[0]!))!
  const other = await s.someone('binh@example.com', 'site')
  assert.equal((await s.post(`/factory/holds/${id}/go-on`, {}, other)).status, 404)
  assert.deepEqual([await s.openHolds(), await s.waits(rest), await s.claim()], [1, ['go_on', 'go_on'], []])
})

test('Go on is refused while the software factory is off, and releases the builds when it is on again', async () => {
  const s = await holding()
  const { rest } = await s.limited(3)
  const { id } = (await s.holdOf(rest[0]!))!
  await s.turn(s.person, false)
  const { status, body } = await s.call<{ error?: { code: string } }>(s.person, 'POST', `/factory/holds/${id}/go-on`, {})
  assert.deepEqual([status, body.error?.code], [403, 'factory_off'])
  assert.deepEqual([await s.openHolds(), await s.waits(rest)], [1, ['go_on', 'go_on']])
  await s.turn(s.person, true)
  assert.deepEqual([(await s.goOn(id)).status, await s.openHolds(), await s.waits(rest)], [200, 0, [null, null]])
  assert.deepEqual(ordersOf(await s.claim()), [rest[0]])
})

test('with an empty switch the holds are looked at once after the start, and never again', async () => {
  const s = await holding({ on: false })
  const { db } = s.platform
  const { query, tx } = db
  let asked = 0
  const count = (sql: string) => { if (sql.includes('factory_holds')) asked++ }
  db.query = (sql, params) => (count(sql), query.call(db, sql, params)) as never
  db.tx = run => tx.call(db, inner => run({ ...inner, query: (sql, params) => (count(sql), inner.query(sql, params)) })) as never
  await s.look()
  assert.equal(asked, 1)
  const { rest } = await s.limited(3, s.inMs(HOUR))
  await s.look()
  assert.deepEqual(ordersOf(await s.claim()), rest.slice(0, 1))
  Object.assign(db, { query, tx })
  assert.equal(asked, 1)
})

test('a hold ends when the switch is taken out, and holds nothing when it is put back', async () => {
  const s = await holding()
  const { rest } = await s.limited(3, s.inMs(HOUR))
  assert.equal(await s.openHolds(), 1)
  const without = await s.secondServer()
  await without.look()
  assert.equal(await s.openHolds(), 0)
  assert.deepEqual(ordersOf(await s.claim()), rest.slice(0, 1))
})

for (const on of [true, false]) test(`a waiting order starts although the look at the holds fails, with the switch ${on ? 'set' : 'empty'}`, async () => {
  const s = await holding({ on })
  const id = await s.add([s.id])
  assert.deepEqual((await s.pressAll([id])).body.press.waiting, [id])
  const delivery = await s.open()
  const { markdown } = s.documents
  s.documents.markdown = () => Promise.reject(new HttpError(503, 'document_not_ready', 'Try again.'))
  await s.see(delivery, 'merged')
  s.documents.markdown = markdown
  await s.minuteLater()
  assert.equal(await s.stage(id), 'ready')
  const { db } = s.platform
  const { query } = db
  db.query = ((sql, params) => (sql.includes('factory_holds') ? Promise.reject(new Error('No answer.')) : query.call(db, sql, params))) as typeof db.query
  await s.look()
  db.query = query
  assert.equal(await s.stage(id), 'queued')
  assert.equal(s.platform.logs.filter(line => line['event'] === 'factory.holds_not_looked_at').length, 1)
})

test('the holds of an account go with the account', async t => {
  const s = await holding()
  await s.limited(2, s.inMs(HOUR))
  const own = await testPlatform({ database: s.platform.database })
  t.after(() => own.close())
  const handles = startModules(withFactory(), own)
  const { accountId } = s.person
  assert.equal((await countAccount(own, handles, accountId)).rows['factory_holds'], 1)
  await eraseAccount({ db: own.db, log: own.log, files: s.platform.files }, handles, accountId, { settleMs: 0, stopMs: 0 })
  assert.equal((await countAccount(own, handles, accountId)).rows['factory_holds'], undefined)
})

test('Go on keeps a held press on the presser’s own computers', async () => {
  const s = await holding()
  const { rest: [waiting] } = await s.limited(2)
  assert.ok(waiting)
  const hold = await s.holdOf(waiting)
  assert.equal(hold?.waits, 'go_on')
  assert.ok(hold)
  await giveDeskTo(s, somebodyElse())
  assert.equal((await s.goOn(hold.id)).status, 200)
  assert.deepEqual(await s.claim(), [])
  const run = await s.run(waiting)
  assert.deepEqual([run.state, run.reason], ['failed', 'machine_revoked'])
})

test('a limit of one model keeps only the builds on that model, and the others of the press go on', async () => {
  const s = await holding()
  const ids = await s.mixed(['opus', 'sonnet', 'opus', 'sonnet'])
  assert.deepEqual(await Promise.all(ids.map(s.modelOf)), ['opus', 'sonnet', 'opus', 'sonnet'])
  await s.stops(await s.first(), s.inMs(HOUR), 'seven_day_opus')
  assert.deepEqual(await s.waitsNow(ids), [null, null, 'reset', null])
  for (const id of [ids[1], ids[3]]) {
    const spec = await s.first()
    assert.equal(orderIn(spec), id)
    await s.done(spec)
  }
  assert.deepEqual([await s.claim(), await s.openHolds()], [[], 1])
  await s.pass(HOUR + 2 * MINUTE)
  assert.deepEqual(ordersOf(await s.claim()), [ids[2]])
})

test('a limit of the whole account behind a limit of one model keeps every build, and each ends by itself', async () => {
  const s = await holding({ atOnce: 2 })
  const ids = await s.mixed(['opus', 'sonnet', 'opus', 'sonnet', 'sonnet'])
  const [opus, sonnet] = await s.claim()
  await s.stops(opus!, s.inMs(3 * HOUR), 'seven_day_opus')
  await s.stops(sonnet!, s.inMs(HOUR))
  assert.deepEqual([await s.claim(), await s.waitsNow(ids.slice(2)), await s.openHolds()], [[], ['reset', 'reset', 'reset'], 2])
  await s.pass(HOUR + 2 * MINUTE)
  const given = await s.claim()
  assert.deepEqual([ordersOf(given), await s.waitsNow(ids.slice(2))], [[ids[3]], ['trial', null, 'trial']], 'the build that tries is one that the other limit doesn’t keep')
  await s.done(given[0]!)
  assert.deepEqual([ordersOf(await s.claim()), await s.waitsNow([ids[2]!]), await s.openHolds()], [[ids[4]], ['reset'], 1])
})

test('two limits that end at the same time free a build, also when every build waits for both', async () => {
  const s = await holding({ atOnce: 2 })
  const ids = await s.mixed(['opus', 'opus', 'opus', 'opus'])
  const [a, b] = await s.claim()
  await s.stops(a!, s.inMs(HOUR), 'seven_day_opus')
  await s.stops(b!, s.inMs(HOUR))
  await s.pass(HOUR + 2 * MINUTE)
  const given = await s.claim()
  assert.deepEqual(ordersOf(given), [ids[2]])
  await s.done(given[0]!)
  assert.deepEqual([ordersOf(await s.claim()), await s.openHolds()], [[ids[3]], 0])
})

test('a build that tries for the account and meets the limit of its model lets a build on another model try', async () => {
  const s = await holding()
  const ids = await s.mixed(['sonnet', 'opus', 'opus', 'sonnet'])
  await s.stops(await s.first(), s.inMs(HOUR))
  await s.pass(HOUR + 2 * MINUTE)
  const trying = await s.first()
  assert.equal(orderIn(trying), ids[1])
  await s.stops(trying, s.inMs(HOUR), 'seven_day_opus')
  assert.deepEqual(await s.waitsNow(ids.slice(2)), ['trial', null])
  assert.deepEqual(ordersOf(await s.claim()), [ids[3]])
})

test('a hold from before the limits of one model still keeps every build and ends at its time', async () => {
  const s = await holding()
  const ids = await s.mixed(['opus', 'sonnet', 'opus'])
  await s.stops(await s.first(), s.inMs(HOUR))
  const { rows } = await s.platform.db.query<{ window_name: string | null }>('select window_name from factory_holds')
  assert.deepEqual([rows, await s.waitsNow(ids.slice(1))], [[{ window_name: null }], ['reset', 'reset']])
  await s.pass(HOUR + 2 * MINUTE)
  assert.deepEqual(ordersOf(await s.claim()), [ids[1]])
})

test('a build without a named model waits for every limit', async () => {
  const s = await holding()
  const ids = await s.mixed(['opus', null])
  assert.equal(await s.modelOf(ids[1]!), null)
  await s.stops(await s.first(), s.inMs(HOUR), 'seven_day_opus')
  assert.deepEqual([await s.claim(), await s.waitsNow(ids)], [[], [null, 'reset']])
})

test('when the limit of the account is over and the limit of the model is not, the builds offer Go on, and a look writes nothing', async () => {
  const s = await holding({ atOnce: 2 })
  const ids = await s.mixed(['opus', 'opus', 'opus', 'opus'])
  const [a, b] = await s.claim()
  await s.stops(a!, s.inMs(5 * 24 * HOUR), 'seven_day_opus')
  await s.stops(b!, s.inMs(HOUR))
  const rest = ids.slice(2)
  assert.deepEqual(await s.waitsNow(rest), ['reset', 'reset'])
  await s.pass(HOUR + 2 * MINUTE)
  const revs = () => Promise.all(rest.map(async id => (await s.record(s.person, 'workAttempts', `${id}:2`))?.rev))
  const before = await revs()
  assert.deepEqual([await s.claim(), await s.waitsNow(rest), await s.saidNow(rest)], [[], ['go_on', 'go_on'], [GO_ON, GO_ON]])
  await s.pass(HOUR)
  assert.deepEqual([await revs(), await s.openHolds()], [before, 2])
  await s.goOn((await s.attemptOf(rest[0]!, 2))!.hold!.id)
  assert.deepEqual([ordersOf(await s.claim()), await s.waitsNow(rest)], [[rest[0]], [null, 'trial']])
})

for (const [how, next] of [['showed room', 2], ['broke before the AI worked', 1], ['is not known any more', 1]] as const) test(`a hold whose trial ${how}, and that nobody told, heals by itself a minute later`, async () => {
  const s = await holding()
  const { rest } = await s.limited(4, s.inMs(HOUR))
  await s.pass(HOUR + 2 * MINUTE)
  const trying = await s.first()
  if (how === 'showed room') await s.done(trying)
  else await s.desk.report(trying, [{ seq: 1, type: 'failed', error: 'It broke.' }])
  await s.platform.db.query('update factory_holds set ended_at = null, freed = $1', [how === 'is not known any more' ? newId('run') : trying.id])
  await s.allow(2)
  assert.deepEqual(await s.claim(), [])
  if (how !== 'is not known any more') {
    await s.pass(MINUTE / 2)
    assert.deepEqual(await s.claim(), [])
  }
  await s.pass(MINUTE)
  assert.deepEqual(ordersOf(await s.claim()), rest.slice(1, 1 + next))
  assert.equal(await s.openHolds(), how === 'showed room' ? 0 : 1)
  await s.pass(2 * MINUTE)
  assert.equal(await s.openHolds(), how === 'showed room' ? 0 : 1)
})

test('a limit of one model lets a build on that model try before one without a named model', async () => {
  const s = await holding()
  const ids = await s.mixed(['opus', null, 'opus'])
  await s.stops(await s.first(), s.inMs(HOUR), 'seven_day_opus')
  await s.pass(HOUR + 2 * MINUTE)
  assert.deepEqual([ordersOf(await s.claim()), await s.waitsNow(ids.slice(1))], [[ids[2]], ['trial', null]])
})
