import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { HubTotal, HubUsageWeek } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, type MachinesHandle } from './index.ts'

const LEDGER = 'ledger-one'
const HAND = 'by-hand-1'
const DAY_MS = 24 * 60 * 60_000

type Paired = { token: string; machineId: MachineId }
type Person = Awaited<ReturnType<typeof testSignIn>>

const total = (over: Partial<HubTotal> = {}): HubTotal => ({ caller: HAND, account: 'acc-1', model: 'claude-opus-5-6', kind: null, fresh: 10, cached: 20, written: 30, output: 40, requests: 1, notCounted: 0, ...over })

const by = (machine: Paired) => ({ authorization: `Bearer ${machine.token}` })

async function setup(t: TestContext, options: TestPlatformOptions = { hub: { mode: 'on' } }) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const computers = handle
  const send = async <T>(method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const answer = (await res.json().catch(() => null)) as (T & { error?: { code: string } }) | null
    return { status: res.status, code: answer?.error?.code, body: answer as T }
  }
  const pair = async (person: Person, name: string) => {
    const { code } = await computers.createPairingCode(person.accountId)
    return (await send<Paired>('POST', '/runner/pair', {}, { code, name, os: 'Linux' })).body
  }
  const owner = await testSignIn(app, platform)
  const [laptop, desktop] = [await pair(owner, 'Laptop'), await pair(owner, 'Desktop')]
  const today = (shift = 0) => new Date(platform.clock.now().getTime() + shift * DAY_MS).toISOString().slice(0, 10)
  const count = (machine: Paired, days: Record<string, HubTotal[]>, more: object = {}) =>
    send('POST', '/runner/hub/usage', by(machine), { ledger: LEDGER, days: Object.entries(days).map(([day, totals]) => ({ day, totals })), ...more })
  const week = (from = today(-6), person = owner, machine = desktop) => send<HubUsageWeek>('GET', `/machines/${machine.machineId}/hub/usage?from=${from}`, person.headers)
  const kept = async () => (await platform.db.query<{ n: number }>('select count(*)::int as n from machines_hub_usage')).rows[0]!.n
  const joined = async () => {
    const id = `join_${'0'.repeat(26)}`
    await platform.db.query(
      "insert into machines_hub_joins (id, account_id, caller_id, hub_id, state, hash, address) values ($1, $2, $3, $4, 'joined', $5, '100.64.0.7')",
      [id, owner.accountId, laptop.machineId, desktop.machineId, 'a'.repeat(64)],
    )
    return id
  }
  return { app, platform, computers, send, pair, owner, laptop, desktop, today, count, week, kept, joined }
}

test('totals are absolute: sent twice they count once, a late older one lowers nothing, and a new ledger adds', async t => {
  const ctx = await setup(t)
  const day = ctx.today()
  const later = total({ fresh: 100, cached: 200, written: 300, output: 400, requests: 5, notCounted: 2 })
  assert.equal((await ctx.count(ctx.desktop, { [day]: [total()] })).status, 200)
  for (let i = 0; i < 2; i++) assert.equal((await ctx.count(ctx.desktop, { [day]: [later] })).status, 200)
  assert.equal((await ctx.count(ctx.desktop, { [day]: [total()] })).status, 200)
  assert.deepEqual((await ctx.week()).body.rows, [{ ...later, day }])

  await ctx.count(ctx.desktop, { [day]: [total()] }, { ledger: 'ledger-two' })
  assert.deepEqual((await ctx.week()).body.rows, [{ day, ...total({ fresh: 110, cached: 220, written: 330, output: 440, requests: 6, notCounted: 2 }) }])
})

test('a week holds its seven days, by caller, account, model and kind, and says when the count began', async t => {
  const ctx = await setup(t)
  assert.deepEqual((await ctx.week()).body, { from: ctx.today(-6), first: null, callers: [], accounts: [], rows: [] })
  await ctx.count(ctx.desktop, {
    [ctx.today(-7)]: [total()],
    [ctx.today(-6)]: [total({ kind: 'build' }), total(), total({ account: 'acc-2' }), total({ model: 'other' })],
    [ctx.today()]: [total({ caller: 'by-hand-2', notCounted: 1, fresh: 0, cached: 0, written: 0, output: 0 })],
  })
  const { rows, first } = (await ctx.week()).body
  assert.equal(first, ctx.today(-7))
  assert.deepEqual(rows.map(({ day, caller, account, model, kind }) => [day, caller, account, model, kind]), [
    [ctx.today(-6), HAND, 'acc-1', 'claude-opus-5-6', null],
    [ctx.today(-6), HAND, 'acc-1', 'claude-opus-5-6', 'build'],
    [ctx.today(-6), HAND, 'acc-1', 'other', null],
    [ctx.today(-6), HAND, 'acc-2', 'claude-opus-5-6', null],
    [ctx.today(), 'by-hand-2', 'acc-1', 'claude-opus-5-6', null],
  ])
  assert.deepEqual((await ctx.week(ctx.today(-13))).body.rows.map(row => row.day), [ctx.today(-7)])
})

test('a computer has one name, by hand or joined, and keeps it after it was removed', async t => {
  const ctx = await setup(t)
  const id = await ctx.joined()
  const day = ctx.today()
  await ctx.count(ctx.desktop, { [day]: [total({ caller: id }), total(), total({ caller: 'nameless', account: 'acc-2' })] }, { names: { [HAND]: 'Mini', 'acc-1': 'Work key' } })
  const names = async () => {
    const { callers, accounts } = (await ctx.week()).body
    return { callers: Object.fromEntries(callers.map(one => [one.id, one.name])), accounts: Object.fromEntries(accounts.map(one => [one.id, one.name])) }
  }
  const all = { callers: { [ctx.laptop.machineId]: 'Laptop', [HAND]: 'Mini', nameless: null }, accounts: { 'acc-1': 'Work key', 'acc-2': null } }
  assert.deepEqual(await names(), all)

  await ctx.platform.db.query('delete from machines_hub_joins')
  await ctx.count(ctx.desktop, { [day]: [total({ caller: id, requests: 2 }), total({ requests: 2 })] })
  assert.deepEqual(await names(), all)
  assert.equal(await ctx.computers.revoke(ctx.owner.accountId, ctx.laptop.machineId), true)
  assert.deepEqual(await names(), all)
  assert.equal((await ctx.week()).body.rows.find(row => row.caller === ctx.laptop.machineId)?.requests, 2)
})

test('a computer whose join ended keeps its place in a week that begins after it', async t => {
  const ctx = await setup(t)
  const id = await ctx.joined()
  await ctx.count(ctx.desktop, { [ctx.today(-8)]: [total({ caller: id })] })
  await ctx.platform.db.query('delete from machines_hub_joins')
  assert.equal((await ctx.count(ctx.desktop, { [ctx.today()]: [total({ caller: id }), total()] })).status, 200)
  const { callers, rows } = (await ctx.week()).body
  assert.deepEqual(callers.map(one => [one.id, one.machine, one.name]).toSorted(), [[HAND, null, null], [ctx.laptop.machineId, ctx.laptop.machineId, 'Laptop']].toSorted())
  assert.deepEqual(rows.map(row => row.caller).toSorted(), [HAND, ctx.laptop.machineId].toSorted())
})

test('a late older call puts no older name back, and a newer one brings the new name', async t => {
  const ctx = await setup(t)
  const send = (requests: number, caller: string, account: string) =>
    ctx.count(ctx.desktop, { [ctx.today()]: [total({ requests })] }, { names: { [HAND]: caller, 'acc-1': account } })
  const names = async () => {
    const { callers, accounts } = (await ctx.week()).body
    return [callers[0]?.name, accounts[0]?.name]
  }
  await send(5, 'Mini', 'Work key')
  await send(4, 'Old mini', 'Old key')
  assert.deepEqual(await names(), ['Mini', 'Work key'])
  await send(5, 'Mini 2', 'Work key 2')
  assert.deepEqual(await names(), ['Mini 2', 'Work key 2'])
})

test('names are cleaned before they are kept', async t => {
  const ctx = await setup(t)
  const send = (name: string) => ctx.count(ctx.desktop, { [ctx.today()]: [total()] }, { names: { [HAND]: name } })
  assert.equal((await send(`mini_sk-${'planted-'.repeat(3)}`)).code, 'key_refused')
  assert.equal((await send('Front-desk-in-the-meeting-room')).status, 200)
})

test('a removed hub keeps no numbers, and nobody else reads them', async t => {
  const ctx = await setup(t)
  const other = await testSignIn(ctx.app, ctx.platform)
  await ctx.count(ctx.desktop, { [ctx.today()]: [total()] })
  await ctx.count(ctx.laptop, { [ctx.today()]: [total()] })
  assert.deepEqual([(await ctx.week(undefined, other)).status, (await ctx.week(undefined, other)).code], [404, 'computer_not_found'])
  assert.equal((await ctx.send('GET', `/machines/${ctx.desktop.machineId}/hub/usage?from=${ctx.today()}`, {})).status, 401)
  assert.equal(await ctx.computers.revoke(ctx.owner.accountId, ctx.desktop.machineId), true)
  assert.equal(await ctx.kept(), 1)
  assert.equal((await ctx.week()).code, 'computer_not_found')
  assert.equal((await ctx.count(ctx.desktop, { [ctx.today()]: [total()] })).status, 401)
})

test('once a day, and when the server starts, only the days that Legan would no longer take are deleted', async t => {
  const jobs: Array<{ ms: number; job: () => unknown; atOnce: boolean | undefined }> = []
  const start = new Date('2026-12-27T10:00:00.000Z')
  const ctx = await setup(t, { hub: { mode: 'on' }, start, every: (ms, job, options) => void jobs.push({ ms, job, atOnce: options?.atOnce }) })
  const daily = jobs.filter(({ ms }) => ms === DAY_MS)
  assert.deepEqual(daily.map(({ atOnce }) => atOnce), [true])
  const tick = () => daily[0]!.job()
  const days = async () => (await ctx.platform.db.query<{ day: string }>("select to_char(day, 'YYYY-MM-DD') as day from machines_hub_usage order by machines_hub_usage.day")).rows.map(({ day }) => day)

  const [oldest, next] = [ctx.today(-399), ctx.today(-398)]
  for (const day of [oldest, next, ctx.today()]) assert.equal((await ctx.count(ctx.desktop, { [day]: [total()] })).status, 200)
  await tick()
  assert.deepEqual(await days(), [oldest, next, ctx.today()])

  const today = ctx.today()
  ctx.platform.clock.advance(14 * 60 * 60_000)
  assert.equal((await ctx.count(ctx.desktop, { [oldest]: [total()] })).status, 200)
  await tick()
  assert.deepEqual(await days(), [oldest, next, today])

  ctx.platform.clock.advance(1)
  assert.equal((await ctx.count(ctx.desktop, { [oldest]: [total()] })).code, 'hub_day_out_of_range')
  await tick()
  assert.deepEqual(await days(), [next, today])
})

test('a call that breaks a limit is refused and changes nothing', async t => {
  const ctx = await setup(t)
  const day = ctx.today()
  const bad: Array<[string, Record<string, HubTotal[]>, object?]> = [
    ['a number below zero', { [day]: [total({ output: -1 })] }],
    ['half a token', { [day]: [total({ fresh: 0.5 })] }],
    ['a number too large to count with', { [day]: [total({ fresh: 2 ** 53 })] }],
    ['more not counted than asked', { [day]: [total({ notCounted: 2 })] }],
    ['a model too long', { [day]: [total({ model: 'm'.repeat(101) })] }],
    ['a control character', { [day]: [total({ model: 'a\u001B[1m' })] }],
    ['a kind that is a sentence', { [day]: [total({ kind: 'Write a letter' })] }],
    ['the same total twice', { [day]: [total(), total()] }],
    ['a day that does not exist', { '2026-02-30': [total()] }],
    ['a day long ago', { [ctx.today(-402)]: [total()] }],
    ['a day to come', { [ctx.today(3)]: [total()] }],
    ['no day', {}],
    ['too many days', Object.fromEntries(Array.from({ length: 32 }, (_, i) => [ctx.today(-i), [total()]]))],
    ['too many totals of one day', { [day]: Array.from({ length: 1001 }, (_, i) => total({ model: `m${i}` })) }],
    ['too many totals', Object.fromEntries([0, -1, -2].map(back => [ctx.today(back), Array.from({ length: 700 }, (_, i) => total({ model: `m${i}` }))]))],
    ['a ledger with a space', { [day]: [total()] }, { ledger: 'not a ledger' }],
    ['a name too long', { [day]: [total()] }, { names: { [HAND]: 'n'.repeat(101) } }],
  ]
  for (const [what, days, more] of bad) assert.equal((await ctx.count(ctx.desktop, days, more)).status, 400, what)
  const key = `sk-${'planted-key-'.repeat(3)}`
  for (const more of [{ days: [{ day, totals: [total({ model: key })] }] }, { names: { [HAND]: key } }, { note: key }]) {
    assert.equal((await ctx.count(ctx.desktop, { [day]: [total()] }, more)).code, 'key_refused')
  }
  assert.equal(await ctx.kept(), 0)

  const full = (ledger: string) => ctx.count(ctx.desktop, { [day]: Array.from({ length: 1000 }, (_, i) => total({ model: `m${i}` })) }, { ledger })
  for (const ledger of ['ledger-01', 'ledger-02', 'ledger-03', 'ledger-01']) assert.equal((await full(ledger)).status, 200)
  assert.equal((await full('ledger-04')).code, 'hub_usage_too_many')
  assert.equal(await ctx.kept(), 3000)
})

test('two calls at the same moment keep no more than a day may hold', async t => {
  const ctx = await setup(t)
  const full = (ledger: string) => ctx.count(ctx.desktop, { [ctx.today()]: Array.from({ length: 1000 }, (_, i) => total({ model: `m${i}` })) }, { ledger })
  for (const ledger of ['ledger-01', 'ledger-02']) assert.equal((await full(ledger)).status, 200)
  await ctx.platform.db.query('create function slow() returns trigger language plpgsql as $$ begin perform pg_sleep(0.4); return null; end $$')
  await ctx.platform.db.query("create constraint trigger slow after insert on machines_hub_usage deferrable initially deferred for each row when (new.model = 'm0') execute function slow()")
  const both = await Promise.all([full('ledger-03'), full('ledger-04')])
  assert.deepEqual([both.map(({ status }) => status).toSorted(), await ctx.kept()], [[200, 400], 3000])
})

test('while hubs are closed for a workspace nothing is taken and nothing is shown', async t => {
  const ctx = await setup(t, { hub: { mode: 'off' } })
  const closed = async () => {
    assert.equal((await ctx.count(ctx.desktop, { [ctx.today()]: [total()] })).code, 'hub_closed')
    assert.equal((await ctx.week()).code, 'hub_closed')
  }
  await closed()
  Object.assign(ctx.platform.config.hub, { mode: 'list', accounts: new Set() })
  await closed()
  Object.assign(ctx.platform.config.hub, { mode: 'list', accounts: new Set([ctx.owner.accountId]) })
  assert.equal((await ctx.count(ctx.desktop, { [ctx.today()]: [total()] })).status, 200)
  assert.equal((await ctx.week()).body.rows.length, 1)
  assert.equal(await ctx.kept(), 1)
})
