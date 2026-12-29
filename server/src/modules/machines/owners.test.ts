import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { HubReport, HubWanted } from '../../../../shared/index.ts'
import { newId, type AccountId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'
import { ownedBy } from './testing/install.ts'

type Paired = { token: string; machineId: MachineId }

const SIGN_IN = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null }
const AGENT = { id: 'claude', name: 'Claude Code', version: '2.1.347' }
const SOURCE = { id: 'src-one', agent: 'claude', name: 'Small model', kind: 'key', host: 'attic.example:8000', model: null, rev: 1, problem: null }
const REPORT: HubReport = { address: '100.64.0.9:47820', version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] }
const TABLES = ['machines_computers', 'machines_accounts', 'machines_sources']

const by = ({ token }: Paired) => ({ authorization: `Bearer ${token}` })

async function setup(t: TestContext) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { hub: { mode: 'on' }, router: true })
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const computers = handle
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform)
  const call = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await res.text()
    return { status: res.status, body: (text ? JSON.parse(text) : null) as unknown }
  }
  const pair = async (name: string) => {
    const { code } = await computers.createPairingCode(person.accountId)
    return (await call('POST', '/runner/pair', {}, { code, name, os: 'Linux' })).body as Paired
  }
  const desk = await pair('Desk')
  const report = { agents: [AGENT], accounts: [SIGN_IN], sources: [SOURCE], running: [], version: LATEST_RUNNER_VERSION }
  assert.equal((await call('POST', '/runner/poll', by(desk), report)).status, 200)
  const idIn = async (table: string) => (await platform.db.query<{ id: string }>(`select id from ${table} where machine_id = $1`, [desk.machineId])).rows[0]!.id
  const { rows: [shown] } = await platform.db.query<{ person: string | null }>("select shown->>'person' as person from machines_accounts where machine_id = $1", [desk.machineId])
  const [signIn, source] = [await idIn('machines_accounts'), await idIn('machines_sources')]
  const rows = async () => Promise.all(TABLES.map(async table => (await platform.db.query<{ row: string }>(`select (to_jsonb(x) - 'owner_id')::text as row from ${table} x order by id`)).rows))
  const own = (machine: Paired, who: AccountId | null) => ownedBy(platform.db, machine.machineId, who)
  const day = platform.clock.now().toISOString().slice(0, 10)
  return { platform, person, call, pair, desk, named: shown!.person, signIn, source, rows, own, day }
}

type Ctx = Awaited<ReturnType<typeof setup>>
type Asked = (ctx: Ctx) => readonly [method: string, rest: string, body?: unknown]

const PATHS: Record<string, readonly [Asked, done: number]> = {
  'removes a computer': [() => ['DELETE', ''], 204],
  'pauses a computer': [() => ['PUT', '/paused', { paused: true }], 200],
  'has a computer look again': [() => ['POST', '/look'], 202],
  'sets how much a computer does at once': [() => ['PUT', '/at-once', { atOnce: 3 }], 200],
  'connects a sign-in on a computer': [({ named }) => ['POST', '/accounts', { agent: 'claude', method: SIGN_IN.method, label: SIGN_IN.label, person: named }], 200],
  'disconnects a sign-in on a computer': [({ signIn }) => ['DELETE', `/accounts/${signIn}`], 204],
  'turns an address on a computer on or off': [({ source }) => ['PUT', `/sources/${source}`, { on: false }], 204],
  'reads what a hub counted': [({ day }) => ['GET', `/hub/usage?from=${day}`], 200],
  'reads what a computer used through a hub': [({ day }) => ['GET', `/hub/used?from=${day}`], 200],
}

for (const [does, [asked, done]] of Object.entries(PATHS)) {
  test(`the owner ${does}, and anybody else hears what they hear for a computer that isn’t there`, async t => {
    const ctx = await setup(t)
    const [method, rest, body] = asked(ctx)
    const ask = (id: string) => ctx.call(method, `/machines/${id}${rest}`, ctx.person.headers, body)
    const nowhere = await ask(newId('mach'))
    assert.equal(nowhere.status, 404)
    const before = await ctx.rows()
    await ctx.own(ctx.desk, newId('acct'))
    assert.deepEqual(await ask(ctx.desk.machineId), nowhere)
    assert.deepEqual(await ctx.rows(), before)
    await ctx.own(ctx.desk, null)
    assert.equal((await ask(ctx.desk.machineId)).status, done)
  })
}

async function chosen(ctx: Ctx) {
  const laptop = await ctx.pair('Laptop')
  for (const [machine, state] of [[laptop, null], [ctx.desk, REPORT]] as const) assert.equal((await ctx.call('POST', '/runner/poll', by(machine), { agents: [], running: [], version: LATEST_RUNNER_VERSION, hub: { rev: null, state } })).status, 200)
  const { body } = await ctx.call('PUT', `/machines/${laptop.machineId}/hub`, ctx.person.headers, { hub: ctx.desk.machineId })
  return { laptop, id: (body as { join: { id: string } }).join.id }
}

test('a hub and a computer hear of their join while both have the same owner', async t => {
  const ctx = await setup(t)
  const { laptop, id } = await chosen(ctx)
  const told = async (machine: Paired) => (await ctx.call('GET', '/runner/hub', by(machine))).body as HubWanted
  assert.equal((await ctx.call('POST', '/runner/hub/offer', by(laptop), { join: id, hash: 'b'.repeat(64), address: '100.64.0.7' })).status, 200)
  assert.equal((await ctx.call('POST', '/runner/hub/answer', by(ctx.desk), { join: id, joined: true })).status, 200)
  const both = async () => [(await told(ctx.desk)).callers.map(({ join }) => join), (await told(laptop)).join?.id ?? null]
  assert.deepEqual(await both(), [[id], id])
  const colleague = newId('acct')
  await ctx.own(laptop, colleague)
  assert.deepEqual(await both(), [[], null])
  await ctx.own(ctx.desk, colleague)
  assert.deepEqual(await both(), [[id], id])
  for (const machine of [laptop, ctx.desk]) await ctx.own(machine, null)
  assert.deepEqual(await both(), [[id], id])
})

test('an offer or an answer for a join between two owners hears what it hears for a join that isn’t there', async t => {
  const ctx = await setup(t)
  const { laptop, id } = await chosen(ctx)
  const half = { hash: 'b'.repeat(64), address: '100.64.0.7' }
  const offer = (join: string) => ctx.call('POST', '/runner/hub/offer', by(laptop), { join, ...half })
  const answers = (join: string) => [[laptop, { join, refused: 'not_found' }], [ctx.desk, { join, refused: 'not_found' }], [ctx.desk, { join, joined: true }]] as const
  const answer = ([machine, body]: ReturnType<typeof answers>[number]) => ctx.call('POST', '/runner/hub/answer', by(machine), body)
  const joins = async () => (await ctx.platform.db.query('select * from machines_hub_joins')).rows
  const nowhere = await offer(newId('join'))
  assert.equal(nowhere.status, 404)
  const refusedBetweenTwo = async () => {
    const before = await joins()
    await ctx.own(laptop, newId('acct'))
    for (const ask of [offer(id), ...answers(id).map(answer)]) assert.deepEqual(await ask, nowhere)
    assert.deepEqual(await joins(), before)
    await ctx.own(laptop, null)
  }
  await refusedBetweenTwo()
  assert.equal((await offer(id)).status, 200)
  await refusedBetweenTwo()
  assert.equal((await answer(answers(id)[2])).status, 200)
})

async function withFormer(t: TestContext) {
  const ctx = await setup(t)
  const { desk, day, call, person } = ctx
  const guest = 'guest_anna'
  const listed = await call('POST', '/runner/poll', by(desk), { agents: [], running: [], version: LATEST_RUNNER_VERSION, hub: { rev: null, state: { ...REPORT, guests: [] } } })
  const totals = [{ caller: guest, account: 'acc-1', model: 'claude-x', kind: null, fresh: 1, cached: 0, written: 0, output: 1, requests: 1, notCounted: 0 }]
  const counted = await call('POST', '/runner/hub/usage', by(desk), { ledger: 'ledger-one', names: { [guest]: 'Anna' }, accounts: {}, days: [{ day, totals }] })
  assert.deepEqual([listed.status, counted.status], [200, 200], JSON.stringify(counted.body))
  const names = async () => (await ctx.platform.db.query<{ name: string | null }>('select caller_name as name from machines_hub_usage')).rows.map(({ name }) => name)
  const see = (id: string = desk.machineId) => call('GET', `/machines/${id}/hub/former`, person.headers)
  const remove = (id: string = desk.machineId) => call('DELETE', `/machines/${id}/hub/former/${guest}/name`, person.headers)
  return { ...ctx, guest, names, see, remove }
}

test('the owner of a hub sees the names of former teammates', async t => {
  const ctx = await withFormer(t)
  const nowhere = await ctx.see(newId('mach'))
  assert.equal(nowhere.status, 404)
  await ctx.own(ctx.desk, newId('acct'))
  assert.deepEqual(await ctx.see(), nowhere)
  await ctx.own(ctx.desk, null)
  assert.deepEqual(await ctx.see(), { status: 200, body: { guests: [{ id: ctx.guest, name: 'Anna' }] } })
})

test('the owner of a hub removes the name of a former teammate', async t => {
  const ctx = await withFormer(t)
  const nowhere = await ctx.remove(newId('mach'))
  assert.equal(nowhere.status, 404)
  await ctx.own(ctx.desk, newId('acct'))
  assert.deepEqual(await ctx.remove(), nowhere)
  assert.deepEqual(await ctx.names(), ['Anna'])
  await ctx.own(ctx.desk, null)
  assert.equal((await ctx.remove()).status, 204)
  assert.deepEqual(await ctx.names(), [null])
})
