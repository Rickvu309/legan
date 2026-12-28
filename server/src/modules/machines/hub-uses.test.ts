import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { HubCount, HubUse, HubUsedWeek, HubUsageWeek } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const LEDGER = 'ledger-one'
const DAY_MS = 24 * 60 * 60_000
const KEY = [{ form: 'anthropic', kind: 'key' }] as const

type Paired = { token: string; machineId: MachineId }
type Person = Awaited<ReturnType<typeof testSignIn>>

const by = (machine: Paired) => ({ authorization: `Bearer ${machine.token}` })
const never = (text: string, words: readonly string[]) => { for (const word of words) assert.equal(text.includes(word), false, word) }
const NO_IDS = ['nonsense', 'mach_1', `mach_${'a'.repeat(300)}`]
const total = (over: Partial<HubCount> = {}): HubCount => ({ model: 'claude-opus-5-6', kind: null, fresh: 10, cached: 20, written: 30, output: 40, requests: 1, notCounted: 0, ...over })
const use = (over: object = {}) => ({ mark: 'guest_anna', name: 'Mira', state: 'answers', forms: KEY, ...over })

async function setup(t: TestContext, options: TestPlatformOptions = { hub: { mode: 'on' } }) {
  let handle: MachinesHandle | undefined
  let records: WorkspaceHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, uses) {
      handle = uses(machines)
      records = uses(workspace)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  t.after(() => platform.close())
  if (!handle || !records) throw new Error('machines did not start')
  const [computers, workspaceHandle] = [handle, records]
  setPollHold(platform, 0)
  const send = async <T>(method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const answer = (await res.json().catch(() => null)) as (T & { error?: { code: string } }) | null
    return { status: res.status, code: answer?.error?.code, body: answer as T }
  }
  const pair = async (person: Person, name: string) => {
    const { code } = await computers.createPairingCode(person.accountId)
    return (await send<Paired>('POST', '/runner/pair', {}, { code, name, os: 'Linux' })).body
  }
  const beat = async (machine: Paired, hub: object) => assert.equal((await send('POST', '/runner/poll', by(machine), { agents: [], running: [], version: LATEST_RUNNER_VERSION, hub: { rev: null, state: null, ...hub } })).status, 200)
  const recordsOf = async (person: Person) => (await workspaceHandle.snapshot(person.accountId)).records
  const shown = async (person: Person) => (await recordsOf(person)).filter(r => r.collection === 'hubUses').map(r => r.data as Omit<HubUse, 'id'>)
  const today = (shift = 0) => new Date(platform.clock.now().getTime() + shift * DAY_MS).toISOString().slice(0, 10)
  const count = (machine: Paired, totals: HubCount[], more: object = {}) => send('POST', '/runner/hub/used', by(machine), { mark: 'guest_anna', name: 'Mira', ledger: LEDGER, days: [{ day: today(), totals }], ...more })
  const week = (person: Person, machine: Paired) => send<HubUsedWeek>('GET', `/machines/${machine.machineId}/hub/used?from=${today(-6)}`, person.headers)
  const person = () => testSignIn(app, platform)
  return { computers, app, platform, send, pair, beat, records: recordsOf, shown, today, count, week, person }
}

test('a computer that uses a hub by a code shows it in its own account, until it no longer does', async t => {
  const ctx = await setup(t)
  const anna = await ctx.person()
  const laptop = await ctx.pair(anna, 'Laptop')
  await ctx.beat(laptop, {})
  assert.deepEqual(await ctx.shown(anna), [])
  const record = { machine: laptop.machineId, ...use(), limited: null }
  await ctx.beat(laptop, { uses: use() })
  assert.deepEqual(await ctx.shown(anna), [record])
  await ctx.beat(laptop, {})
  assert.deepEqual(await ctx.shown(anna), [record])
  const silent = { mark: 'guest_anna', name: 'Mira', state: 'silent' }
  await ctx.beat(laptop, { uses: silent })
  assert.deepEqual(await ctx.shown(anna), [{ ...record, state: 'silent' }])
  await ctx.beat(laptop, { uses: { ...silent, mark: 'guest_new' } })
  assert.deepEqual(await ctx.shown(anna), [{ ...record, mark: 'guest_new', state: 'silent', forms: [] }])
  await ctx.beat(laptop, { uses: null })
  assert.deepEqual(await ctx.shown(anna), [])
})

test('the name of another person’s hub is cleaned, cut and never a link', async t => {
  const ctx = await setup(t)
  const anna = await ctx.person()
  const laptop = await ctx.pair(anna, 'Laptop')
  for (const [name, kept] of [
    ['Tuấn  Đỗ', 'Tuấn Đỗ'], ['J. R. Smith', 'J. R. Smith'], ['Nguyễn 🎉', 'Nguyễn 🎉'],
    ['https://evil.example/x', 'https evil example x'], ['[click](//evil.example)', 'click ( evil example)'], ['mira@evil.example', 'mira evil example'],
    ['Desk \ud83d', 'Desk'], ['Q\u202eu\u200ban\nDo', 'Q u an Do'], ['x'.repeat(500), 'x'.repeat(60)], ['  ', null], [null, null], [`lgh_${'a'.repeat(43)}`, null],
  ] as const) {
    await ctx.beat(laptop, { uses: use({ name }) })
    assert.deepEqual((await ctx.shown(anna)).map(each => each.name), [kept])
  }
})

test('own totals are absolute, and stay readable by their hub’s name after the computer left it', async t => {
  const ctx = await setup(t)
  const anna = await ctx.person()
  const laptop = await ctx.pair(anna, 'Laptop')
  const later = total({ fresh: 100, cached: 200, written: 300, output: 400, requests: 5, notCounted: 2 })
  for (const each of [total(), later, later, total()]) assert.equal((await ctx.count(laptop, [each])).status, 200)
  await ctx.count(laptop, [total({ kind: 'build' })], { ledger: 'ledger-two' })
  await ctx.beat(laptop, { uses: null })
  const { body } = await ctx.week(anna, laptop)
  assert.deepEqual([body.first, body.hubs], [ctx.today(), [{ id: 'guest_anna', name: 'Mira' }]])
  assert.deepEqual(body.rows, [{ ...later, day: ctx.today(), hub: 'guest_anna' }, { ...total({ kind: 'build' }), day: ctx.today(), hub: 'guest_anna' }])
  assert.equal((await ctx.count(laptop, [total(), total()])).status, 400)
  assert.equal((await ctx.count(laptop, [total()], { days: [{ day: '2020-01-01', totals: [total()] }] })).code, 'hub_day_out_of_range')
  assert.equal((await ctx.count(laptop, [total({ model: `sk-${'a'.repeat(30)}` })])).code, 'key_refused')
})

test('a computer’s own totals are asked for by the id of a computer, and anything else is not found', async t => {
  const ctx = await setup(t)
  const anna = await ctx.person()
  const laptop = await ctx.pair(anna, 'Laptop')
  assert.equal((await ctx.week(anna, laptop)).status, 200)
  for (const id of NO_IDS) assert.equal((await ctx.send('GET', `/machines/${id}/hub/used?from=${ctx.today(-6)}`, anna.headers)).code, 'computer_not_found', id)
})

test('removing a computer that waits for its use of a hub never holds the workspace meanwhile', async t => {
  const ctx = await setup(t)
  const anna = await ctx.person()
  const laptop = await ctx.pair(anna, 'Laptop')
  await ctx.beat(laptop, { uses: use() })
  const key = "hashtextextended('workspace:' || $1, 0)"
  ctx.computers.onChange(async tx => void (await tx.query(`select pg_advisory_xact_lock(${key})`, [anna.accountId])))
  let removing: Promise<unknown> | undefined
  await ctx.platform.db.tx(async tx => {
    await tx.query('select 1 from machines_hub_uses where machine_id = $1 for share', [laptop.machineId])
    removing = ctx.computers.revoke(anna.accountId, laptop.machineId)
    removing.catch(() => {})
    const waits = async () => (await ctx.platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount === 1
    for (const end = Date.now() + 5000; !(await waits()); await new Promise(resolve => setTimeout(resolve, 10))) assert.ok(Date.now() < end, 'the removal waits')
    assert.deepEqual((await tx.query(`select pg_try_advisory_xact_lock(${key}) as free`, [anna.accountId])).rows, [{ free: true }])
  })
  assert.equal(await removing, true)
  assert.deepEqual(await ctx.shown(anna), [])
})

test('three people and one hub: each reads only their own numbers, names and computers', async t => {
  const ctx = await setup(t)
  const [mira, anna, ben] = [await ctx.person(), await ctx.person(), await ctx.person()]
  const [desktop, annas, bens] = [await ctx.pair(mira, 'Miras-desktop'), await ctx.pair(anna, 'Annas-laptop'), await ctx.pair(ben, 'Bens-laptop')]
  const guests = [['guest_anna', 'Anna', 'annas-mac', 111], ['guest_ben', 'Ben', 'bens-mac', 222]] as const
  await ctx.beat(desktop, { state: {
    address: '100.64.0.9:47820', version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work-key', kind: 'key', form: 'anthropic', on: true }], callers: [],
    guests: guests.map(([id, name, computer]) => ({ id, name, computer, lastUsedAt: null })),
  } })
  const all = guests.map(([caller, , , fresh]) => ({ ...total({ fresh }), caller, account: 'acc-1' }))
  assert.equal((await ctx.send('POST', '/runner/hub/usage', by(desktop), { ledger: LEDGER, names: { guest_anna: 'Anna', guest_ben: 'Ben', 'acc-1': 'Work-key' }, days: [{ day: ctx.today(), totals: all }] })).status, 200)
  for (const [machine, [mark, , , fresh]] of [[annas, guests[0]], [bens, guests[1]]] as const) {
    await ctx.beat(machine, { uses: use({ mark }) })
    assert.equal((await ctx.count(machine, [total({ fresh })], { mark })).status, 200)
  }

  const hubWeek = await ctx.send<HubUsageWeek>('GET', `/machines/${desktop.machineId}/hub/usage?from=${ctx.today(-6)}`, mira.headers)
  assert.deepEqual(hubWeek.body.callers, [{ id: 'guest_anna', machine: null, name: 'Anna' }, { id: 'guest_ben', machine: null, name: 'Ben' }])
  assert.deepEqual((await ctx.week(anna, annas)).body.rows.map(row => [row.hub, row.fresh]), [['guest_anna', 111]])
  assert.deepEqual((await ctx.week(ben, bens)).body.rows.map(row => [row.hub, row.fresh]), [['guest_ben', 222]])

  const sees = async (person: Person) => {
    const snapshot = await ctx.records(person)
    const computers = await ctx.send('GET', '/machines', person.headers)
    const pages = await Promise.all([desktop, annas, bens].flatMap(({ machineId }) => ['usage', 'used'].map(kind => ctx.send('GET', `/machines/${machineId}/hub/${kind}?from=${ctx.today(-6)}`, person.headers))))
    assert.equal(computers.status, 200)
    return { text: JSON.stringify([snapshot, computers.body, pages.map(page => page.body)]), statuses: pages.map(page => page.status) }
  }
  const [owners, annaSees, benSees] = [await sees(mira), await sees(anna), await sees(ben)]
  assert.deepEqual([owners.statuses, annaSees.statuses, benSees.statuses], [[200, 200, 404, 404, 404, 404], [404, 404, 200, 200, 404, 404], [404, 404, 404, 404, 200, 200]])
  never(owners.text, ['Annas-laptop', 'Bens-laptop', annas.machineId, bens.machineId, anna.accountId, ben.accountId])
  never(annaSees.text, ['"Ben"', '"fresh":222', 'bens-mac', 'Bens-laptop', 'Work-key', 'Miras-desktop', '100.64.0.9', desktop.machineId, bens.machineId, mira.accountId, ben.accountId])
  never(benSees.text, ['"Anna"', '"fresh":111', 'annas-mac', 'Annas-laptop', 'Work-key', 'Miras-desktop', '100.64.0.9', desktop.machineId, annas.machineId, mira.accountId, anna.accountId])
})

test('a removed computer takes its use of a hub and its numbers with it, and a closed workspace has neither', async t => {
  const open = new Set<string>()
  const ctx = await setup(t, { hub: { mode: 'list', accounts: open } })
  const anna = await ctx.person()
  const laptop = await ctx.pair(anna, 'Laptop')
  await ctx.beat(laptop, { uses: use() })
  assert.deepEqual(await ctx.shown(anna), [])
  assert.equal((await ctx.count(laptop, [total()])).code, 'hub_closed')
  assert.equal((await ctx.week(anna, laptop)).code, 'hub_closed')
  open.add(anna.accountId)
  await ctx.beat(laptop, { uses: use() })
  await ctx.count(laptop, [total()])
  assert.equal((await ctx.shown(anna)).length, 1)
  assert.equal((await ctx.send('DELETE', `/machines/${laptop.machineId}`, anna.headers)).status, 204)
  assert.deepEqual(await ctx.shown(anna), [])
  const left = await ctx.platform.db.query('select 1 from machines_hub_uses union all select 1 from machines_hub_used')
  assert.equal(left.rowCount, 0)
})

test('a computer that is connected again keeps its use of a hub until it reports, and never takes it into another account', async t => {
  const ctx = await setup(t)
  const [anna, ben] = [await ctx.person(), await ctx.person()]
  const again = async (person: Person, before: Paired) => {
    const { code } = await ctx.computers.createPairingCode(person.accountId)
    const { status, body } = await ctx.send<Paired>('POST', '/runner/pair', {}, { code, name: 'Laptop', os: 'Linux', previousToken: before.token })
    assert.equal(status, 200)
    return body
  }
  const first = await ctx.pair(anna, 'Laptop')
  await ctx.beat(first, { uses: use() })
  const second = await again(anna, first)
  assert.deepEqual(await ctx.shown(anna), [{ machine: second.machineId, ...use({ state: 'silent', limited: null }) }])
  await ctx.beat(second, { uses: null })
  assert.deepEqual(await ctx.shown(anna), [])
  await ctx.beat(second, { uses: use({ state: 'refused' }) })
  const third = await again(anna, second)
  assert.deepEqual(await ctx.shown(anna), [{ machine: third.machineId, ...use({ state: 'refused', limited: null }) }])
  await ctx.beat(third, { uses: use() })
  await again(ben, third)
  assert.deepEqual([await ctx.shown(anna), await ctx.shown(ben)], [[], []])
  assert.equal((await ctx.platform.db.query('select 1 from machines_hub_uses')).rowCount, 0)
})

test('a reached limit shows its end in the teammate’s own account only, and no number of it', async t => {
  const ctx = await setup(t)
  const [mira, anna] = [await ctx.person(), await ctx.person()]
  const [desktop, laptop] = [await ctx.pair(mira, 'Desktop'), await ctx.pair(anna, 'Laptop')]
  const limited = { until: '2026-01-02T00:00:00.000Z' }
  await ctx.beat(desktop, {})
  await ctx.beat(laptop, { uses: use({ limited: { ...limited, max: 73_551, tokens: 73_552 } }) })
  assert.deepEqual((await ctx.shown(anna)).map(each => each.limited), [limited])
  never(JSON.stringify(await ctx.records(anna)), ['73551', '73552'])
  assert.deepEqual(await ctx.shown(mira), [])
  for (const odd of [{ until: 'soon' }, 'yes', undefined, null]) {
    await ctx.beat(laptop, { uses: use({ limited: odd }) })
    assert.deepEqual((await ctx.shown(anna)).map(each => each.limited), [null])
    await ctx.beat(laptop, { uses: use({ limited }) })
  }
})

test('two calls at the same moment keep no more than a day may hold', async t => {
  const ctx = await setup(t)
  const laptop = await ctx.pair(await ctx.person(), 'Laptop')
  const full = (ledger: string) => ctx.count(laptop, Array.from({ length: 1000 }, (_, i) => total({ model: `m${i}` })), { ledger })
  for (const ledger of ['ledger-01', 'ledger-02']) assert.equal((await full(ledger)).status, 200)
  await ctx.platform.db.query('create function slow() returns trigger language plpgsql as $$ begin perform pg_sleep(0.4); return null; end $$')
  await ctx.platform.db.query("create constraint trigger slow after insert on machines_hub_used deferrable initially deferred for each row when (new.model = 'm0') execute function slow()")
  assert.deepEqual((await Promise.all([full('ledger-03'), full('ledger-04')])).map(({ status }) => status).toSorted(), [200, 400])
})

test('one report says the system’s oldest version, the hub’s teammates and the use of another hub', async t => {
  const ctx = await setup(t)
  const person = await ctx.person()
  const pair = async (name: string, os: string) => {
    const { code } = await ctx.computers.createPairingCode(person.accountId)
    return (await ctx.send<Paired>('POST', '/runner/pair', {}, { code, name, os })).body
  }
  const state = { address: '100.64.0.9:47820', version: '0.2.177', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [], guests: [{ id: 'guest_bo', by: 'code', name: 'Bo', computer: 'bos-computer', lastUsedAt: null }] }
  for (const [os, problem] of [['macOS 15.6', 'outdated'], ['Linux', undefined]] as const) {
    const machine = await pair('Desk', os)
    const res = await ctx.send('POST', '/runner/poll', by(machine), { agents: [{ id: 'codex', name: 'Codex', version: '0.140.0' }], running: [], version: LATEST_RUNNER_VERSION, hub: { rev: null, state, uses: use() } })
    assert.equal(res.status, 200)
    const mine = (await ctx.records(person)).filter(r => r.id === machine.machineId)
    const data = (name: string) => mine.find(r => r.collection === name)?.data as Record<string, unknown> | undefined
    const agent = (data('computers')?.['agents'] as { id: string; problem?: string }[] | undefined)?.find(one => one.id === 'codex')
    assert.equal(agent?.problem ?? undefined, problem, os)
    assert.deepEqual((data('hubs')?.['guests'] as { name: string }[] | undefined)?.map(({ name }) => name), ['Bo'])
    assert.deepEqual([data('hubUses')?.['name'], data('hubUses')?.['state']], ['Mira', 'answers'])
  }
})
