import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { HubTotal, HubUsageWeek } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'
import { ownedBy } from './testing/install.ts'

const LEDGER = 'ledger-one'
const HAND = 'by-hand-1'
const DAY_MS = 24 * 60 * 60_000

type Paired = { token: string; machineId: MachineId }
type Person = Awaited<ReturnType<typeof testSignIn>>

const total = (over: Partial<HubTotal> = {}): HubTotal => ({ caller: HAND, account: 'acc-1', model: 'claude-opus-5-6', kind: null, fresh: 10, cached: 20, written: 30, output: 40, requests: 1, notCounted: 0, ...over })

const by = (machine: Paired) => ({ authorization: `Bearer ${machine.token}` })

async function setup(t: TestContext, options: TestPlatformOptions = { hub: { mode: 'on' } }) {
  let handle: MachinesHandle | undefined
  let records: WorkspaceHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      records = use(workspace)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  t.after(() => platform.close())
  if (!handle || !records) throw new Error('machines did not start')
  const [computers, workspaceHandle] = [handle, records]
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
  return { app, platform, computers, workspaceHandle, send, pair, owner, laptop, desktop, today, count, week, kept, joined }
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

const ANNA = 'guest_anna'
const BEN = 'guest_ben'
const CLEO = '0b9f6a52-7c1e-4d3a-9b8f-1a2b3c4d5e6f'
const DAN = '1c8e7b63-8d2f-4e4b-8c90-2b3c4d5e6f70'
const listed = (id: string, before?: string[]) => ({ id, ...(before && { before }), by: id.startsWith('guest_') ? 'code' : 'command', name: `Listed ${id.slice(6)}`, computer: null, lastUsedAt: null, limit: null, used: null, reached: false, change: null })

async function leaving(t: TestContext, options?: TestPlatformOptions) {
  const ctx = await setup(t, options)
  setPollHold(ctx.platform, 0)
  const lists = async (guests: string[] | undefined, machine = ctx.desktop, before: Record<string, string[]> = {}, on = true) => {
    const report = on ? { address: '100.64.0.9:47820', version: null, accounts: [], callers: [], ...(guests && { guests: guests.map(id => listed(id, before[id])) }) } : null
    const { status } = await ctx.send('POST', '/runner/poll', by(machine), { agents: [], running: [], version: LATEST_RUNNER_VERSION, hub: { rev: null, state: report } })
    assert.equal(status, 200)
  }
  const former = async (person = ctx.owner, machine = ctx.desktop) => {
    const { status, code, body } = await ctx.send<{ guests: { id: string; name: string }[] }>('GET', `/machines/${machine.machineId}/hub/former`, person.headers)
    return status === 200 ? body.guests.map(({ id, name }) => [id, name]) : code
  }
  const unname = async (guest = ANNA, person = ctx.owner, machine = ctx.desktop) => {
    const { status, code } = await ctx.send('DELETE', `/machines/${machine.machineId}/hub/former/${guest}/name`, person.headers)
    return code ?? status
  }
  const remove = (guest = ANNA) => ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${guest}`, ctx.owner.headers)
  const names = { [ANNA]: 'Anna', [BEN]: 'Ben', [CLEO]: 'Cleo', [DAN]: 'Dan', [HAND]: 'My laptop' }
  const stored = async () => (await ctx.platform.db.query<{ caller: string; name: string | null; n: number }>(
    'select caller, caller_name as name, sum(requests)::int as n from machines_hub_usage group by caller, caller_name order by caller, caller_name',
  )).rows.map(({ caller, name, n }) => [caller, name, n])
  const marks = async () => (await ctx.platform.db.query<{ hub_id: string; caller: string }>('select hub_id, caller from machines_hub_unnamed order by hub_id, caller')).rows.map(({ hub_id, caller }) => [hub_id, caller])
  const callers = async (machine = ctx.desktop) => (await ctx.week(undefined, ctx.owner, machine)).body.callers.map(({ id, name, former: gone }) => [id, name, gone])
  const again = async (person: Person, before: Paired) => {
    const { code } = await ctx.computers.createPairingCode(person.accountId)
    const { status, body } = await ctx.send<Paired>('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: before.token })
    assert.equal(status, 200)
    return body
  }
  const waiting = async (n: number) => {
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 10))) {
      const { rows } = await ctx.platform.db.query<{ n: number }>("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
      if (rows[0]!.n === n) return
    }
    throw new Error(`Timed out waiting for ${n} calls to wait`)
  }
  return { ...ctx, lists, former, unname, remove, names, stored, marks, callers, waiting, again }
}

test('a name leaves the counts of every day and ledger, the counts stay, and no later report brings it back', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today } = ctx
  await ctx.lists([])
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA, requests: 5 }), total({ caller: BEN })], [today(-60)]: [total({ caller: ANNA })] }, { names })
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA, model: 'other' })] }, { names, ledger: 'ledger-two' })
  assert.deepEqual(await ctx.former(), [[ANNA, 'Anna'], [BEN, 'Ben']])
  const before = (await ctx.week()).body

  for (let i = 0; i < 2; i++) assert.equal(await ctx.unname(), 204)
  assert.deepEqual(await ctx.stored(), [[ANNA, null, 7], [BEN, 'Ben', 1]])
  assert.deepEqual(await ctx.former(), [[BEN, 'Ben']])
  const after = (await ctx.week()).body
  assert.deepEqual(after, { ...before, callers: [{ id: ANNA, machine: null, name: null, former: true }, { id: BEN, machine: null, name: 'Ben' }] })

  await ctx.count(desktop, { [today()]: [total({ caller: ANNA, requests: 3 })] }, { names })
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA, requests: 9 })] }, { names })
  await ctx.count(desktop, { [today(-1)]: [total({ caller: ANNA })] }, { names })
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA })] }, { names, ledger: 'ledger-new' })
  assert.deepEqual(await ctx.stored(), [[ANNA, null, 13], [BEN, 'Ben', 1]])
  assert.deepEqual(await ctx.marks(), [[desktop.machineId, ANNA]])
})

test('once the last counts of a person are deleted as too old, their name is no longer offered, and a removed name stays removed', async t => {
  const daily: Array<() => unknown> = []
  const ctx = await leaving(t, { hub: { mode: 'on' }, start: new Date('2026-12-27T10:00:00.000Z'), every: (ms, job) => void (ms === DAY_MS && daily.push(job)) })
  const { names, desktop, today } = ctx
  const count = (day: string) => ctx.count(desktop, { [day]: [total({ caller: ANNA }), total({ caller: BEN })] }, { names })
  await ctx.lists([])
  assert.equal((await count(today(-399))).status, 200)
  assert.equal(await ctx.unname(), 204)
  assert.deepEqual([await ctx.former(), await ctx.stored()], [[[BEN, 'Ben']], [[ANNA, null, 1], [BEN, 'Ben', 1]]])

  ctx.platform.clock.advance(DAY_MS)
  assert.equal(daily.length, 1)
  await daily[0]!()
  assert.deepEqual([await ctx.former(), await ctx.stored()], [[], []])
  assert.deepEqual(await ctx.marks(), [[desktop.machineId, ANNA]])

  assert.equal((await count(today())).status, 200)
  assert.deepEqual([await ctx.former(), await ctx.stored()], [[[BEN, 'Ben']], [[ANNA, null, 1], [BEN, 'Ben', 1]]])
})

test('a report and the press at the same moment leave no name, whichever comes first', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today, platform, waiting } = ctx
  await ctx.lists([])
  for (const [guest, first] of [[ANNA, 'report'], [BEN, 'press']] as const) {
    await ctx.count(desktop, { [today()]: [total({ caller: guest })] }, { names })
    const calls = { report: () => ctx.count(desktop, { [today()]: [total({ caller: guest, requests: 4 })] }, { names }).then(({ status }) => status), press: () => ctx.unname(guest) }
    const answers = await platform.db.tx(async tx => {
      await tx.query('select 1 from machines_computers where id = $1 for update', [desktop.machineId])
      const one = calls[first]()
      await waiting(1)
      const two = calls[first === 'report' ? 'press' : 'report']()
      await waiting(2)
      return [one, two]
    })
    assert.deepEqual((await Promise.all(answers)).toSorted(), [200, 204], first)
  }
  assert.deepEqual(await ctx.stored(), [[ANNA, null, 4], [BEN, null, 4]])
})

test('a name is offered only once the hub’s whole list no longer has the person', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today } = ctx
  const kept = async (what: string) => {
    assert.deepEqual([await ctx.former(), await ctx.unname(), await ctx.marks()], [[], 'hub_guest_stays', []], what)
    assert.deepEqual(await ctx.stored(), [[ANNA, 'Anna', 1]], what)
  }
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA })] }, { names })
  await kept('the hub never reported')
  await ctx.lists(undefined)
  await kept('the hub does not say who its teammates are')
  await ctx.lists([ANNA])
  await kept('the person is listed')
  assert.equal((await ctx.remove()).status, 204)
  await kept('the removal waits for the hub')
  await ctx.lists(undefined)
  await kept('the hub left its list out')
  await ctx.lists(Array.from({ length: 200 }, (_, i) => `guest_n${i}`))
  await kept('the list is full')
  await ctx.lists([BEN])
  assert.deepEqual(await ctx.former(), [[ANNA, 'Anna']])
  assert.equal(await ctx.unname(), 204)
  assert.deepEqual(await ctx.stored(), [[ANNA, null, 1]])
})

test('the hub’s owner sees and removes the name of a teammate the hub told Legan about', async t => {
  const ctx = await leaving(t)
  const { names, desktop, laptop, today } = ctx
  await ctx.lists([])
  await ctx.lists([], laptop)
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA }), total({ caller: BEN }), total({ caller: CLEO }), total()] }, { names: { [ANNA]: 'Anna', [BEN]: 'Anna', [CLEO]: 'Anna', [HAND]: 'Anna' } })
  await ctx.count(laptop, { [today()]: [total({ caller: ANNA })] }, { names })
  const other = await testSignIn(ctx.app, ctx.platform)
  assert.deepEqual([await ctx.former(other), await ctx.unname(ANNA, other)], ['computer_not_found', 'computer_not_found'])
  assert.equal((await ctx.send('GET', `/machines/${desktop.machineId}/hub/former`, {})).status, 401)
  assert.deepEqual(await ctx.former(), [[ANNA, 'Anna'], [BEN, 'Anna']])
  for (const id of [CLEO, HAND, 'nonsense', 'guest_nobody']) assert.equal(await ctx.unname(id), 204, id)
  assert.deepEqual(await ctx.marks(), [])
  assert.equal(await ctx.unname(), 204)
  assert.deepEqual(await ctx.callers(), [[CLEO, 'Anna', undefined], [HAND, 'Anna', undefined], [ANNA, null, true], [BEN, 'Anna', undefined]].toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))))
  assert.deepEqual(await ctx.former(ctx.owner, laptop), [[ANNA, 'Anna']])
  Object.assign(ctx.platform.config.hub, { mode: 'off' })
  assert.equal(await ctx.former(), 'hub_closed')
})

test('a person who joined again still stands in the hub’s list, also under each earlier mark', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today, workspaceHandle } = ctx
  const NOW = 'guest_anna-again'
  const all = { ...names, [NOW]: 'Anna' }
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA }), total({ caller: BEN }), total({ caller: NOW })] }, { names: all })
  await ctx.lists([NOW], desktop, { [NOW]: [BEN, ANNA] })
  assert.deepEqual([await ctx.former(), await ctx.unname(ANNA), await ctx.unname(BEN), await ctx.unname(NOW)], [[], 'hub_guest_stays', 'hub_guest_stays', 'hub_guest_stays'])
  await ctx.lists(undefined)
  assert.deepEqual(await ctx.former(), [])
  const entry = (await workspaceHandle.snapshot(ctx.owner.accountId)).records.find(one => one.collection === 'hubs')
  assert.ok(entry)
  assert.deepEqual((entry.data as { guests: { id: string }[] }).guests.map(one => [one.id, 'before' in one]), [[NOW, false]])

  await ctx.lists([])
  assert.deepEqual(await ctx.former(), [[ANNA, 'Anna'], [NOW, 'Anna'], [BEN, 'Ben']])
  assert.equal(await ctx.unname(ANNA), 204)
  assert.deepEqual((await ctx.callers()).find(([id]) => id === ANNA), [ANNA, null, true])
  await ctx.lists([NOW], desktop, { [NOW]: [ANNA] })
  assert.deepEqual((await ctx.callers()).find(([id]) => id === ANNA), [ANNA, 'Listed anna-again', undefined])
  assert.deepEqual(await ctx.former(), [[BEN, 'Ben']])
  assert.deepEqual(await ctx.stored(), [[ANNA, null, 1], [NOW, 'Anna', 1], [BEN, 'Ben', 1]])
})

test('earlier marks are stored only while the teammate is in the hub’s entry', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today, platform, workspaceHandle } = ctx
  const NOW = 'guest_anna-again'
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA })] }, { names })
  const holds = async () => {
    const { rows: [row] } = await platform.db.query<{ whole: string }>('select to_jsonb(h)::text as whole from machines_hubs h where machine_id = $1', [desktop.machineId])
    const entry = (await workspaceHandle.snapshot(ctx.owner.accountId)).records.find(one => one.collection === 'hubs')
    return { mark: !!row?.whole.includes(`"${ANNA}"`), entry: !!entry }
  }
  const again = () => ctx.lists([NOW, BEN], desktop, { [NOW]: [ANNA] })
  await again()
  assert.deepEqual(await holds(), { mark: true, entry: true })
  await ctx.lists([BEN])
  assert.deepEqual(await holds(), { mark: false, entry: true }, 'the teammate is gone from the report')

  await again()
  assert.equal((await ctx.send('POST', '/runner/poll', by(desktop), { agents: [], running: [], version: LATEST_RUNNER_VERSION, hub: { rev: null, state: null } })).status, 200)
  assert.deepEqual(await holds(), { mark: false, entry: false }, 'the hub is off')

  await again()
  Object.assign(platform.config.hub, { mode: 'off' })
  assert.equal((await ctx.remove(BEN)).status, 204)
  assert.deepEqual(await holds(), { mark: false, entry: false }, 'hubs are closed for the workspace')
  assert.equal(await ctx.unname(), 'hub_guest_stays')
  assert.deepEqual(await ctx.stored(), [[ANNA, 'Anna', 1]])

  Object.assign(platform.config.hub, { mode: 'on' })
  await again()
  assert.deepEqual(await holds(), { mark: true, entry: true })
  assert.equal((await ctx.send('DELETE', `/machines/${desktop.machineId}`, ctx.owner.headers)).status, 204)
  assert.deepEqual(await holds(), { mark: false, entry: false }, 'the hub’s computer is removed')
})

test('an entry that went while hubs were closed is back with the next report, also when the report is the same', async t => {
  const { lists, remove, platform, workspaceHandle, owner } = await leaving(t)
  const entry = async () => (await workspaceHandle.snapshot(owner.accountId)).records.find(one => one.collection === 'hubs')
  const saved = async () => (await platform.db.query<{ saved: string }>('select xmin::text as saved from machines_hubs')).rows
  await lists([ANNA, BEN])
  Object.assign(platform.config.hub, { mode: 'off' })
  assert.equal((await remove(BEN)).status, 204)
  assert.equal(await entry(), undefined)

  Object.assign(platform.config.hub, { mode: 'on' })
  await lists([ANNA, BEN])
  const back = await entry()
  assert.deepEqual((back?.data as { guests: { id: string; removed: boolean }[] } | undefined)?.guests.map(({ id, removed }) => [id, removed]), [[ANNA, false], [BEN, true]])
  const before = await saved()
  await lists([ANNA, BEN])
  assert.deepEqual([await entry(), await saved()], [back, before])
})

test('a name that both the old and the new entry of a computer hold as removed is held once after they join', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today, platform } = ctx
  await ctx.lists([])
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA }), total({ caller: BEN })] }, { names })
  assert.deepEqual([await ctx.unname(ANNA), await ctx.unname(BEN)], [204, 204])
  await platform.db.query(`create function held() returns trigger language plpgsql as $$ begin insert into machines_hub_unnamed (hub_id, caller, account_id) values (new.id, '${ANNA}', new.account_id); return null; end $$`)
  await platform.db.query('create trigger held after insert on machines_computers for each row execute function held()')
  const { code } = await ctx.computers.createPairingCode(ctx.owner.accountId)
  const { status, body } = await ctx.send<Paired>('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: desktop.token })
  assert.equal(status, 200)
  assert.deepEqual(await ctx.marks(), [[body.machineId, ANNA], [body.machineId, BEN]])
})

async function ofColleague(t: TestContext) {
  const ctx = await leaving(t)
  await ctx.lists([])
  await ctx.count(ctx.desktop, { [ctx.today()]: [total({ caller: ANNA })] }, { names: ctx.names })
  const colleague = await testSignIn(ctx.app, ctx.platform)
  await ownedBy(ctx.platform.db, ctx.desktop.machineId, colleague.accountId)
  return ctx
}

test('a page opened before the hub’s computer was connected again lists and removes the names of its hub now', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today, owner } = ctx
  await ctx.lists([])
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA }), total({ caller: BEN })] }, { names })
  const pairing = await ctx.send<{ code: string }>('POST', '/machines/pairing', owner.headers)
  const next = (await ctx.send<typeof desktop>('POST', '/runner/pair', {}, { code: pairing.body.code, name: 'Desktop', os: 'Linux', previousToken: desktop.token })).body
  assert.notEqual(next.machineId, desktop.machineId)
  await ctx.lists([], next)
  await ctx.count(next, { [today()]: [total({ caller: ANNA }), total({ caller: BEN })] }, { names })
  assert.deepEqual(await ctx.former(), [[ANNA, 'Anna'], [BEN, 'Ben']])
  assert.equal(await ctx.unname(), 204)
  assert.deepEqual([await ctx.former(), await ctx.former(owner, next), await ctx.marks()], [[[BEN, 'Ben']], [[BEN, 'Ben']], [[next.machineId, ANNA]]])
  const other = await testSignIn(ctx.app, ctx.platform)
  assert.deepEqual([await ctx.former(other), await ctx.unname(BEN, other)], ['computer_not_found', 'computer_not_found'])
})

test('names in the counts of a colleague’s hub are listed to nobody else in the account', async t => {
  const ctx = await ofColleague(t)
  assert.equal(await ctx.former(), 'computer_not_found')
})

test('a name in the counts of a colleague’s hub is removed by nobody else in the account', async t => {
  const ctx = await ofColleague(t)
  assert.equal(await ctx.unname(), 'computer_not_found')
  assert.deepEqual([await ctx.stored(), await ctx.marks()], [[[ANNA, 'Anna', 1]], []])
})

test('while the hub lists a person whose name was removed, the week shows the list’s name and stores none', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today } = ctx
  await ctx.lists([])
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA })] }, { names })
  assert.equal(await ctx.unname(), 204)
  await ctx.lists([ANNA])
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA, requests: 2 })] }, { names })
  assert.deepEqual(await ctx.callers(), [[ANNA, 'Listed anna', undefined]])
  assert.deepEqual(await ctx.stored(), [[ANNA, null, 2]])
  await ctx.lists([])
  assert.deepEqual(await ctx.callers(), [[ANNA, null, true]])
  assert.deepEqual(await ctx.former(), [])
})

test('a removed name stays removed when the same account connects the hub’s computer again, and goes with the computer', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today, platform } = ctx
  await ctx.lists([])
  await ctx.count(desktop, { [today()]: [total({ caller: ANNA })] }, { names })
  assert.equal(await ctx.unname(), 204)

  await platform.db.query('create function stop() returns trigger language plpgsql as $$ begin raise exception $q$stopped$q$; end $$')
  await platform.db.query('create trigger stop before delete on machines_hub_unnamed for each row execute function stop()')
  const { code } = await ctx.computers.createPairingCode(ctx.owner.accountId)
  assert.equal((await ctx.send('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: desktop.token })).status, 500)
  assert.deepEqual([await ctx.marks(), await ctx.stored()], [[[desktop.machineId, ANNA]], [[ANNA, null, 1]]])
  await platform.db.query('drop trigger stop on machines_hub_unnamed')

  const second = await ctx.again(ctx.owner, desktop)
  assert.deepEqual([await ctx.marks(), await ctx.stored()], [[[second.machineId, ANNA]], []])
  await ctx.lists([], second)
  await ctx.count(second, { [today()]: [total({ caller: ANNA })] }, { names })
  assert.deepEqual([await ctx.stored(), await ctx.callers(second), await ctx.former(ctx.owner, second)], [[[ANNA, null, 1]], [[ANNA, null, true]], []])

  await platform.db.query('delete from machines_hub_unnamed')
  await ctx.count(second, { [today()]: [total({ caller: ANNA, requests: 2 })] }, { names })
  assert.deepEqual([await ctx.stored(), await ctx.former(ctx.owner, second)], [[[ANNA, 'Anna', 2]], [[ANNA, 'Anna']]])
  assert.equal(await ctx.unname(ANNA, ctx.owner, second), 204)

  const other = await testSignIn(ctx.app, platform)
  await ctx.again(other, second)
  assert.deepEqual([await ctx.marks(), await ctx.stored()], [[], []])
})

test('a person let in with a command is offered once the hub’s whole list no longer has them, like one with a code', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today } = ctx
  const kept = async (what: string) => {
    assert.deepEqual([await ctx.former(), await ctx.unname(CLEO), await ctx.marks()], [[], 'hub_guest_stays', []], what)
    assert.deepEqual(await ctx.stored(), [[CLEO, 'Cleo', 1]], what)
  }
  await ctx.lists([CLEO])
  await ctx.count(desktop, { [today()]: [total({ caller: CLEO })] }, { names })
  await kept('the person is listed')
  await ctx.lists(undefined)
  await kept('the hub left its list out')
  await ctx.lists(undefined, desktop, {}, false)
  await kept('the hub is off')
  await ctx.lists(Array.from({ length: 200 }, (_, i) => `guest_n${i}`))
  await kept('the list is full')
  await ctx.lists([])
  assert.deepEqual(await ctx.former(), [[CLEO, 'Cleo']])
  assert.equal(await ctx.unname(CLEO), 204)
  await ctx.count(desktop, { [today()]: [total({ caller: CLEO, requests: 3 })], [today(-1)]: [total({ caller: CLEO })] }, { names })
  assert.deepEqual([await ctx.former(), await ctx.stored(), await ctx.callers()], [[], [[CLEO, null, 4]], [[CLEO, null, true]]])
})

test('a former teammate let in with a command is offered when the same account reconnects the hub’s computer and stays out of another account', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today } = ctx
  await ctx.lists([CLEO])
  await ctx.lists([])
  const second = await ctx.again(ctx.owner, await ctx.again(ctx.owner, desktop))
  await ctx.count(second, { [today()]: [total({ caller: CLEO }), total()] }, { names })
  assert.deepEqual(await ctx.former(ctx.owner, second), [[CLEO, 'Cleo']], 'before the hub sent its first list')
  await ctx.lists([], second)
  assert.deepEqual(await ctx.former(ctx.owner, second), [[CLEO, 'Cleo']])
  const other = await testSignIn(ctx.app, ctx.platform)
  const theirs = await ctx.again(other, second)
  await ctx.lists([], theirs)
  await ctx.count(theirs, { [today()]: [total({ caller: CLEO })] }, { names })
  assert.deepEqual([await ctx.former(other, theirs), await ctx.unname(CLEO, other, theirs), await ctx.stored()], [[], 204, [[CLEO, 'Cleo', 1]]])
})

test('a page opened before reconnecting can remove a former teammate’s name, and the first new list can show it again', async t => {
  const ctx = await leaving(t)
  const { desktop, names, owner, today } = ctx
  await ctx.lists([CLEO])
  await ctx.lists([])
  const second = await ctx.again(owner, desktop)
  const count = (requests: number) => ctx.count(second, { [today()]: [total({ caller: CLEO, requests })] }, { names })
  assert.equal((await count(1)).status, 200)
  assert.deepEqual(await ctx.former(), [[CLEO, 'Cleo']])
  assert.equal(await ctx.unname(CLEO), 204)
  assert.deepEqual(await ctx.marks(), [[second.machineId, CLEO]])
  assert.equal((await count(2)).status, 200)
  assert.deepEqual(await ctx.callers(second), [[CLEO, null, true]])
  await ctx.lists([CLEO], second)
  assert.deepEqual(await ctx.callers(second), [[CLEO, listed(CLEO).name, undefined]])
  assert.deepEqual(await ctx.stored(), [[CLEO, null, 2]])
  await ctx.lists([], second)
  assert.deepEqual([await ctx.former(), await ctx.callers(second)], [[], [[CLEO, null, true]]])
})

test('a mark kept for a teammate let in with a command offers no name once the counts are older than 400 days', async t => {
  const daily: Array<() => unknown> = []
  const ctx = await leaving(t, { hub: { mode: 'on' }, start: new Date('2026-12-27T10:00:00.000Z'), every: (ms, job) => void (ms === DAY_MS && daily.push(job)) })
  const { desktop, names, platform, today } = ctx
  await ctx.lists([CLEO])
  await ctx.lists([])
  assert.equal((await ctx.count(desktop, { [today(-399)]: [total({ caller: CLEO })] }, { names })).status, 200)
  assert.deepEqual(await ctx.former(), [[CLEO, 'Cleo']])
  platform.clock.advance(DAY_MS)
  assert.equal(daily.length, 1)
  await daily[0]!()
  assert.deepEqual([await ctx.stored(), await ctx.former()], [[], []])
  assert.deepEqual((await platform.db.query('select let_in from machines_hubs where machine_id = $1', [desktop.machineId])).rows, [{ let_in: [CLEO] }])
})

test('a person let in with a command whom no report of this hub had is not offered, and the owner’s own computers never are', async t => {
  const ctx = await leaving(t)
  const { names, desktop, laptop, today } = ctx
  await ctx.lists([DAN])
  await ctx.lists([CLEO], laptop)
  await ctx.count(desktop, { [today()]: [total({ caller: CLEO }), total({ caller: DAN }), total()] }, { names })
  await ctx.lists([])
  assert.deepEqual(await ctx.former(), [[DAN, 'Dan']])
  for (const id of [CLEO, HAND]) assert.equal(await ctx.unname(id), 204, id)
  assert.deepEqual([await ctx.marks(), await ctx.stored()], [[], [[CLEO, 'Cleo', 1], [DAN, 'Dan', 1], [HAND, 'My laptop', 1]].toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))])
})

test('a person who comes back is no longer offered, and a removed name stays removed, with a code or a command', async t => {
  for (const guest of [ANNA, CLEO] as const) {
    const ctx = await leaving(t)
    const { names, desktop, today } = ctx
    const name = names[guest]
    await ctx.lists([guest])
    await ctx.count(desktop, { [today()]: [total({ caller: guest })] }, { names })
    await ctx.lists([])
    assert.deepEqual(await ctx.former(), [[guest, name]])
    await ctx.lists([guest])
    assert.deepEqual([await ctx.former(), await ctx.unname(guest)], [[], 'hub_guest_stays'])
    await ctx.lists([])
    assert.equal(await ctx.unname(guest), 204)
    await ctx.lists([guest])
    await ctx.count(desktop, { [today()]: [total({ caller: guest, requests: 2 })] }, { names })
    assert.deepEqual([await ctx.former(), await ctx.callers(), await ctx.stored()], [[], [[guest, listed(guest).name, undefined]], [[guest, null, 2]]])
    await ctx.lists([])
    assert.deepEqual([await ctx.former(), await ctx.callers(), await ctx.marks()], [[], [[guest, null, true]], [[desktop.machineId, guest]]])
  }
})

test('the hub’s list and the press at the same moment: the first one counts for both', async t => {
  const ctx = await leaving(t)
  const { names, desktop, today, platform, waiting } = ctx
  await ctx.lists([CLEO, DAN])
  await ctx.count(desktop, { [today()]: [total({ caller: CLEO }), total({ caller: DAN })] }, { names })
  await ctx.lists([])
  const together = async (calls: (() => Promise<unknown>)[]) => Promise.all(await platform.db.tx(async tx => {
    await tx.query('select 1 from machines_computers where id = $1 for update', [desktop.machineId])
    const started = []
    for (const call of calls) {
      started.push(call())
      await waiting(started.length)
    }
    return started
  }))
  assert.deepEqual(await together([() => ctx.lists([CLEO]), () => ctx.unname(CLEO)]), [undefined, 'hub_guest_stays'])
  assert.deepEqual(await together([() => ctx.unname(DAN), () => ctx.lists([CLEO, DAN])]), [204, undefined])
  assert.deepEqual([await ctx.stored(), await ctx.marks()], [[[CLEO, 'Cleo', 1], [DAN, null, 1]], [[desktop.machineId, DAN]]])
  assert.deepEqual(await together([() => ctx.lists([]), () => ctx.unname(CLEO)]), [undefined, 204])
  assert.deepEqual(await ctx.stored(), [[CLEO, null, 1], [DAN, null, 1]])
})
