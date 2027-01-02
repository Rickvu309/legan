import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { Hub, HubReport, HubWanted, WorkTargets } from '../../../../shared/index.ts'
import { newId, startModules, type AccountId, type MachineId, type Module, type Platform, type Tx } from '../../platform/index.ts'
import { countAccount, eraseAccount, NO_MIGRATIONS, testApp, testPlatform, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { createHubs } from './hubs.ts'
import { neverOn } from './parts.ts'
import { pollBody } from './poll.ts'
import { HUB_ENDS_GUESTS_FROM, oneBefore } from './testing/install.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const HUB_AT = '100.64.0.9:47820'
const LAPTOP_AT = '100.64.0.7'
const HASH = 'a'.repeat(64)
const OTHER_HASH = 'b'.repeat(64)

const report = (over: Partial<HubReport> = {}): HubReport => ({
  address: HUB_AT,
  version: '0.2.40',
  accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }],
  callers: [],
  ...over,
})

type Paired = { token: string; machineId: MachineId }
type Told = { commands: unknown[]; hub?: string }
type Reply = { status: number; code: string | undefined; message: string | undefined; body: unknown }

const by = (machine: Paired) => ({ authorization: `Bearer ${machine.token}` })

const refused = async (res: Promise<Reply>, code: string, words: RegExp) => {
  const { status, code: got, message } = await res
  assert.ok(status >= 400 && status < 500, `${status}`)
  assert.equal(got, code)
  assert.match(message ?? '', words)
}

async function until(check: () => Promise<boolean> | boolean, label: string) {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 10))) if (await check()) return
  throw new Error(`Timed out waiting for ${label}`)
}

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
  setPollHold(platform, 0)

  const send = async (method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<Reply> => {
    const res = await app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await res.text()
    const parsed: unknown = text ? JSON.parse(text) : null
    const error = (parsed as { error?: { code: string; message: string } } | null)?.error
    return { status: res.status, code: error?.code, message: error?.message, body: parsed }
  }
  const pair = async (accountId: AccountId, name: string, os = 'Linux', person = accountId): Promise<Paired> => {
    const { code } = await computers.createPairingCode(accountId, person)
    return (await send('POST', '/runner/pair', {}, { code, name, os })).body as Paired
  }
  const poll = async (machine: Paired, hub?: unknown): Promise<Told> => {
    const res = await send('POST', '/runner/poll', by(machine), { agents: [], running: [], version: LATEST_RUNNER_VERSION, ...(hub !== undefined && { hub }) })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return res.body as Told
  }
  const owner = await testSignIn(app, platform)
  const laptop = await pair(owner.accountId, 'Laptop')
  const desktop = await pair(owner.accountId, 'Desktop')
  const wanted = async (machine: Paired) => {
    const res = await send('GET', '/runner/hub', by(machine))
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return res.body as HubWanted
  }
  const settled = async (machine: Paired, state: HubReport | null) => poll(machine, { rev: (await wanted(machine)).rev, state })
  const awake = async () => {
    await poll(laptop, { rev: null, state: null })
    await poll(desktop, { rev: null, state: report() })
  }
  const press = (caller: { machineId: string } = laptop, hub: { machineId: string } = desktop, headers = owner.headers) => send('PUT', `/machines/${caller.machineId}/hub`, headers, { hub: hub.machineId })
  const stop = (caller: Paired = laptop, headers = owner.headers) => send('DELETE', `/machines/${caller.machineId}/hub`, headers)
  const offer = (machine: Paired, body: object) => send('POST', '/runner/hub/offer', by(machine), body)
  const answer = (machine: Paired, body: object) => send('POST', '/runner/hub/answer', by(machine), body)
  const asked = async (caller = laptop, hub = desktop) => {
    const res = await press(caller, hub)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return (res.body as { join: { id: string } }).join.id
  }
  const joined = async () => {
    const id = await asked()
    assert.equal((await offer(laptop, { join: id, hash: HASH, address: LAPTOP_AT })).status, 200)
    assert.equal((await answer(desktop, { join: id, joined: true })).status, 200)
    return id
  }
  const rows = async (account = owner.accountId) => (await workspaceHandle.snapshot(account)).records.filter(r => r.collection === 'hubs')
  const shown = async () => (await rows()).map(r => ({ ...(r.data as Omit<Hub, 'id'>), id: r.id }))
  const only = async () => {
    const all = await shown()
    assert.equal(all.length, 1, JSON.stringify(all))
    return all[0]!
  }
  const hold = async (machine: Paired, rev: string, state: HubReport | null) => {
    setPollHold(platform, 20_000)
    const waiting = poll(machine, { rev, state })
    let done = false
    void waiting.then(() => (done = true), () => (done = true))
    const heard = async () => (await platform.db.query("select 1 from pg_stat_activity where datname = current_database() and query = 'listen machines_revoked'")).rowCount === 1
    await until(heard, 'the server to listen')
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(done, false, 'the poll is held')
    return { told: waiting }
  }
  const dump = async () => {
    const { rows: tables } = await platform.db.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
    const all = await Promise.all(tables.map(async ({ name }) => (await platform.db.query<{ row: string }>(`select x::text as row from ${name} x`)).rows.map(r => r.row).join('\n')))
    return `${all.join('\n')}\n${platform.logs.map(line => JSON.stringify(line)).join('\n')}`
  }
  const use = (hub: TestPlatformOptions['hub']) => void Object.assign(platform.config.hub, hub)
  return { app, platform, computers, workspaceHandle, send, by, pair, poll, owner, laptop, desktop, wanted, settled, awake, press, stop, offer, answer, asked, joined, rows, shown, only, hold, dump, use }
}

type Setup = Awaited<ReturnType<typeof setup>>

async function signInOn(ctx: Setup, machine: Paired) {
  const accounts = [{ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'Work', fingerprint: HASH, expiresAt: null }]
  const reply = await ctx.send('POST', '/runner/poll', by(machine), { agents: [], running: [], accounts, version: LATEST_RUNNER_VERSION })
  assert.equal(reply.status, 200)
  const records = await ctx.workspaceHandle.list(ctx.owner.accountId, 'agentAccounts')
  const account = records.find(record => record.data?.machine === machine.machineId)
  assert.ok(account)
  return account.id
}

async function bothLists(ctx: Setup) {
  const response = await ctx.send('GET', '/machines', ctx.owner.headers)
  const targets = await ctx.send('GET', '/machines/targets', ctx.owner.headers)
  assert.equal(response.status, 200)
  assert.equal(targets.status, 200)
  return { machines: response.body as { computers: { id: string }[]; hubs: boolean }, targets: targets.body as WorkTargets }
}

test('both lists show the person’s own computers and sign-ins', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  const own = await bothLists(ctx)
  const studio = await ctx.pair(ctx.owner.accountId, 'Studio', 'Linux', newId('acct'))
  await signInOn(ctx, studio)
  assert.equal((await ctx.computers.list(ctx.owner.accountId)).length, 3)
  assert.deepEqual(await bothLists(ctx), own)
})

test('a hub record lists callers with the same owner as the hub', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  const studio = await ctx.pair(ctx.owner.accountId, 'Studio', 'Linux', newId('acct'))
  await ctx.platform.db.query("insert into machines_hub_joins (id, account_id, caller_id, hub_id, state) values ($1, $2, $3, $4, 'asked')", [newId('join'), ctx.owner.accountId, studio.machineId, ctx.desktop.machineId])
  const join = await ctx.asked()
  assert.deepEqual((await ctx.only()).callers, [{ join, machine: ctx.laptop.machineId, name: 'Laptop', state: 'asked', refusal: null, lastUsedAt: null }])
})

test('one owner gets both computers, the sign-in and the hub with its caller', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  const account = await signInOn(ctx, ctx.laptop)
  await ctx.platform.db.query('update machines_computers set owner_id = null where id = $1', [ctx.laptop.machineId])
  const join = await ctx.asked()
  const { machines: listed, targets } = await bothLists(ctx)
  const ids = [ctx.laptop.machineId, ctx.desktop.machineId].toSorted()
  assert.equal(listed.hubs, true)
  assert.deepEqual(listed.computers.map(c => c.id).toSorted(), ids)
  assert.deepEqual(targets.computers.map(c => c.id).toSorted(), ids)
  assert.ok(targets.accounts[account])
  for (const computer of targets.computers) assert.ok(computer.accounts[account])
  assert.deepEqual(await ctx.only(), {
    id: ctx.desktop.machineId, machine: ctx.desktop.machineId, on: true, address: HUB_AT, version: report().version, accounts: report().accounts,
    callers: [{ join, machine: ctx.laptop.machineId, name: 'Laptop', state: 'asked', refusal: null, lastUsedAt: null }],
  })
})

test('one press is asked, offered and joined, and every call may arrive twice', async t => {
  const ctx = await setup(t)
  const { laptop, desktop } = ctx
  await ctx.awake()
  assert.equal(JSON.stringify((await ctx.wanted(laptop)).join), 'null')

  const first = await ctx.press()
  assert.equal(first.status, 200)
  const id = await ctx.asked()
  assert.deepEqual((await ctx.press()).body, first.body)
  assert.deepEqual((await ctx.wanted(laptop)).join, { id, hub: { name: 'Desktop', address: HUB_AT }, state: 'asked', hash: null })
  assert.deepEqual((await ctx.wanted(desktop)).callers, [])
  assert.deepEqual((await ctx.only()).callers, [{ join: id, machine: laptop.machineId, name: 'Laptop', state: 'asked', refusal: null, lastUsedAt: null }])

  const offer = { join: id, hash: HASH, address: LAPTOP_AT }
  for (let i = 0; i < 2; i++) assert.deepEqual((await ctx.offer(laptop, offer)).body, { join: id, state: 'offered' })
  assert.deepEqual((await ctx.wanted(desktop)).callers, [{ join: id, name: 'Laptop', hash: HASH, address: LAPTOP_AT, state: 'offered' }])
  assert.equal((await ctx.wanted(desktop)).join, null)
  assert.equal((await ctx.wanted(laptop)).join?.state, 'offered')

  for (let i = 0; i < 2; i++) assert.deepEqual((await ctx.answer(desktop, { join: id, joined: true })).body, { join: id, state: 'joined' })
  assert.equal((await ctx.wanted(laptop)).join?.state, 'joined')
  assert.deepEqual((await ctx.offer(laptop, offer)).body, { join: id, state: 'joined' })
  assert.equal((await ctx.only()).callers[0]?.state, 'joined')
})

test('a computer that lost its key offers a new one, and the hub checks it again', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  const id = await ctx.joined()
  assert.deepEqual((await ctx.offer(ctx.laptop, { join: id, hash: OTHER_HASH, address: LAPTOP_AT })).body, { join: id, state: 'offered' })
  assert.equal((await ctx.wanted(ctx.desktop)).callers[0]?.hash, OTHER_HASH)
})

test('a late second delivery of an old offer is seen by the computer it came from, and by the hub', async t => {
  const ctx = await setup(t)
  const { laptop, desktop } = ctx
  await ctx.awake()
  const id = await ctx.joined()
  await ctx.offer(laptop, { join: id, hash: OTHER_HASH, address: LAPTOP_AT })
  await ctx.answer(desktop, { join: id, joined: true })
  const { rev, join: own } = await ctx.wanted(laptop)
  assert.deepEqual([own?.state, own?.hash], ['joined', OTHER_HASH])
  assert.equal((await ctx.wanted(desktop)).callers[0]?.state, 'joined')

  const held = await ctx.hold(laptop, rev, null)
  await ctx.offer(laptop, { join: id, hash: HASH, address: LAPTOP_AT })
  assert.equal((await held.told).hub, (await ctx.wanted(laptop)).rev)
  await ctx.answer(desktop, { join: id, joined: true })
  const after = await ctx.wanted(laptop)
  assert.deepEqual([after.join?.state, after.join?.hash], ['joined', HASH])
  assert.notEqual(after.rev, rev)
})

test('a press after the hub turned the computer away starts again, and one that the hub still lets in stays', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  const id = await ctx.joined()
  const hears = (refusal: 'other_device' | null) => ctx.poll(ctx.desktop, { rev: null, state: report({ callers: [{ join: id, lastUsedAt: null, refused: refusal }] }) })
  await hears(null)
  assert.equal(await ctx.asked(), id)
  await hears('other_device')
  const again = await ctx.asked()
  assert.notEqual(again, id)
  const [caller, ...others] = (await ctx.only()).callers
  assert.deepEqual([caller?.join, caller?.state, caller?.refusal, others.length], [again, 'asked', null, 0])
})

test('a change that waits for a hub never holds the workspace meanwhile', async t => {
  const ctx = await setup(t)
  const { laptop, desktop, owner, platform, computers } = ctx
  await ctx.awake()
  await ctx.joined()
  const studio = await ctx.pair(owner.accountId, 'Studio')
  await ctx.poll(studio, { rev: null, state: report({ address: '100.64.0.11:47820' }) })
  const workspaceKey = "hashtextextended('workspace:' || $1, 0)"
  computers.onChange(async tx => void (await tx.query(`select pg_advisory_xact_lock(${workspaceKey})`, [owner.accountId])))

  const whileHeld = async (hub: Paired, change: () => Promise<unknown>) => {
    let changing: Promise<unknown> | undefined
    await platform.db.tx(async tx => {
      await tx.query('select 1 from machines_hubs where machine_id = $1 for update', [hub.machineId])
      changing = change()
      changing.catch(() => {})
      await until(async () => (await platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount === 1, 'the change to wait')
      const { rows } = await tx.query<{ free: boolean }>(`select pg_try_advisory_xact_lock(${workspaceKey}) as free`, [owner.accountId])
      assert.equal(rows[0]?.free, true)
    })
    return changing
  }
  for (const [from, to] of [[desktop, studio], [studio, desktop]] as const) {
    await whileHeld(from, () => ctx.asked(laptop, to))
    await whileHeld(to, () => ctx.asked(laptop, from))
    await ctx.asked(laptop, to)
  }
  await ctx.asked(studio, desktop)
  await whileHeld(desktop, () => computers.revoke(owner.accountId, studio.machineId))
  assert.deepEqual((await ctx.only()).callers.map(caller => caller.machine), [laptop.machineId])
})

test('after the listener comes back, one question answers for every computer that waits', async t => {
  const ctx = await setup(t)
  const { laptop, desktop, owner, platform } = ctx
  await ctx.awake()
  await ctx.joined()
  const third = await ctx.pair(owner.accountId, 'Tablet')
  await ctx.poll(third, { rev: null, state: null })
  const held = []
  for (const [machine, state] of [[laptop, null], [desktop, report()], [third, null]] as const) held.push(await ctx.hold(machine, (await ctx.wanted(machine)).rev, state))

  const asked: string[] = []
  const real = platform.db.query
  platform.db.query = ((sql: string, params?: unknown[]) => (asked.push(sql), real(sql, params))) as typeof real
  t.after(() => { platform.db.query = real })
  await real('delete from machines_hub_joins')
  await real("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and query = 'listen machines_revoked'")
  for (const [i, machine] of [laptop, desktop].entries()) assert.equal((await held[i]!.told).hub, (await ctx.wanted(machine)).rev)
  assert.equal(asked.filter(sql => /machines_hub_joins/.test(sql) && !sql.startsWith('delete')).length - 2, 1)
})

test('either end refuses with a reason from the list, the first refusal stays, and a new press starts again', async t => {
  const ctx = await setup(t)
  const { laptop, desktop } = ctx
  await ctx.awake()
  const byCaller = await ctx.asked()
  for (let i = 0; i < 2; i++) assert.deepEqual((await ctx.answer(laptop, { join: byCaller, refused: 'tailscale_off' })).body, { join: byCaller, state: 'refused' })
  assert.equal((await ctx.answer(desktop, { join: byCaller, refused: 'other_user' })).status, 200)
  assert.deepEqual((await ctx.only()).callers[0]?.refusal, { by: 'caller', reason: 'tailscale_off' })
  assert.equal((await ctx.wanted(laptop)).join?.state, 'refused')
  assert.equal((await ctx.offer(laptop, { join: byCaller, hash: HASH, address: LAPTOP_AT })).code, 'hub_join_refused')

  const again = await ctx.asked()
  assert.notEqual(again, byCaller)
  assert.equal((await ctx.answer(laptop, { join: byCaller, refused: 'tagged' })).code, 'hub_join_gone')
  await ctx.offer(laptop, { join: again, hash: HASH, address: LAPTOP_AT })
  assert.equal((await ctx.answer(desktop, { join: again, refused: 'other_user' })).status, 200)
  assert.deepEqual((await ctx.only()).callers[0]?.refusal, { by: 'hub', reason: 'other_user' })
  assert.deepEqual((await ctx.wanted(desktop)).callers, [])
  assert.equal((await ctx.answer(desktop, { join: again, joined: true })).code, 'hub_join_refused')
  assert.equal((await ctx.answer(desktop, { join: again, refused: 'I just don’t like it' })).status, 400)

  await ctx.joined()
  const { join: own } = await ctx.wanted(laptop)
  assert.equal((await ctx.answer(desktop, { join: own?.id, refused: 'removed_on_hub' })).status, 200)
  assert.deepEqual((await ctx.wanted(desktop)).callers, [])
  assert.deepEqual((await ctx.only()).callers[0]?.refusal, { by: 'hub', reason: 'removed_on_hub' })
})

test('calls in the wrong order, and calls from a computer that is not part of the join, change nothing', async t => {
  const ctx = await setup(t)
  const { laptop, desktop } = ctx
  await ctx.awake()
  const third = await ctx.pair(ctx.owner.accountId, 'Studio')
  const stranger = await testSignIn(ctx.app, ctx.platform)
  const theirs = await ctx.pair(stranger.accountId, 'Theirs')
  const id = await ctx.asked()
  const offer = { join: id, hash: HASH, address: LAPTOP_AT }

  assert.equal((await ctx.answer(desktop, { join: id, joined: true })).code, 'hub_not_offered')
  for (const machine of [third, theirs, desktop]) assert.equal((await ctx.offer(machine, offer)).code, 'hub_join_gone')
  for (const machine of [third, theirs]) {
    assert.equal((await ctx.answer(machine, { join: id, joined: true })).code, 'hub_join_gone')
    assert.equal((await ctx.answer(machine, { join: id, refused: 'tagged' })).code, 'hub_join_gone')
    const { callers, join: own } = await ctx.wanted(machine)
    assert.deepEqual([callers, own], [[], null])
  }
  assert.equal((await ctx.wanted(laptop)).join?.state, 'asked')

  await ctx.offer(laptop, offer)
  assert.equal((await ctx.answer(laptop, { join: id, joined: true })).code, 'hub_only')
  assert.equal((await ctx.wanted(laptop)).join?.state, 'offered')
  assert.equal((await ctx.send('GET', '/runner/hub', {})).status, 401)
  assert.equal((await ctx.send('POST', '/runner/hub/offer', ctx.owner.headers, offer)).status, 401)
})

test('a computer that can’t take part is refused with its own code and a sentence that names it', async t => {
  const ctx = await setup(t)
  const { laptop, desktop, owner } = ctx
  await refused(ctx.press(), 'computer_too_old', /Laptop.*update/i)
  await ctx.poll(laptop, { rev: null, state: null })
  await refused(ctx.press(), 'computer_too_old', /Desktop.*update/i)
  await ctx.poll(desktop, { rev: null, state: null })
  await refused(ctx.press(), 'hub_off', /Desktop/)
  await ctx.poll(desktop, { rev: null, state: report() })

  const windows = await ctx.pair(owner.accountId, 'Office PC', 'Windows 11')
  await ctx.poll(windows, { rev: null, state: report() })
  await refused(ctx.press(laptop, windows), 'windows_hub', /Office PC.*Windows/)
  assert.equal((await ctx.press(windows, desktop)).status, 200)

  const stranger = await testSignIn(ctx.app, ctx.platform)
  const theirs = await ctx.pair(stranger.accountId, 'Theirs')
  await ctx.poll(theirs, { rev: null, state: report() })
  await refused(ctx.press(laptop, theirs), 'computer_not_found', /account/)
  await refused(ctx.press(theirs, desktop), 'computer_not_found', /account/)
  await refused(ctx.press(laptop, desktop, stranger.headers), 'computer_not_found', /account/)
  await refused(ctx.press(laptop, { machineId: 'desktop' }), 'computer_not_found', /account/)
  assert.equal((await ctx.stop(laptop, stranger.headers)).code, 'computer_not_found')

  for (const machine of [laptop, desktop]) {
    await ctx.computers.setPaused(owner.accountId, machine.machineId, true)
    await refused(ctx.press(), 'computer_paused', /paused/)
    await ctx.computers.setPaused(owner.accountId, machine.machineId, false)
  }
  await ctx.computers.revoke(owner.accountId, desktop.machineId)
  await refused(ctx.press(), 'computer_removed', /Desktop was removed/)
  assert.deepEqual((await ctx.wanted(laptop)).join, null)
})

test('a joined workspace cannot read or change the signed-in person’s home hubs', async t => {
  const ctx = await setup(t)
  const { app, platform, owner, laptop, desktop, send } = ctx
  const team = await testSignIn(app, platform)
  assert.equal((await send('POST', '/auth/workspace', team.headers, { name: 'Studio' })).status, 201)
  assert.equal((await send('POST', '/auth/workspace', owner.headers, { name: 'Orchard' })).status, 201)
  const members = membersFor(platform.db, team.accountId)
  await members.allowSeveral()
  await members.join(owner.accountId, 'Admin')
  await ctx.awake()
  const path = `/machines/${laptop.machineId}/hub`
  const pick = { hub: desktop.machineId }
  for (const [method, suffix, body] of [
    ['PUT', '', pick], ['DELETE', ''], ['DELETE', '/guests/guest_anna'], ['PUT', '/guests/guest_anna/limit', { limit: null }],
    ['GET', '/usage'], ['GET', '/hours?zone=UTC'], ['GET', '/used'], ['GET', '/former'], ['DELETE', '/former/guest_anna/name'],
  ] as const) {
    const response = await send(method, path + suffix, { ...owner.headers, 'x-legan-workspace': team.accountId }, body)
    assert.deepEqual([response.status, response.code], [404, 'not_found'], method + suffix)
  }
  assert.equal((await send('PUT', path + '?workspace=' + team.accountId, owner.headers, pick)).status, 404)
  assert.equal((await ctx.wanted(laptop)).join, null)
  assert.equal((await send('PUT', path, { ...owner.headers, 'x-legan-workspace': owner.accountId }, pick)).status, 200)
})

test('a person joins their own computer to their own hub, and stops that use themselves', async t => {
  const ctx = await setup(t)
  const { laptop, desktop, owner } = ctx
  const bo = newAccount() as AccountId
  const [notebook, tower] = [await ctx.pair(owner.accountId, 'Notebook', 'Linux', bo), await ctx.pair(owner.accountId, 'Tower', 'Linux', bo)]
  await ctx.awake()
  await ctx.poll(notebook, { rev: null, state: null })
  await ctx.poll(tower, { rev: null, state: report() })
  const joins = async () => (await ctx.platform.db.query<{ caller_id: string; hub_id: string }>('select caller_id, hub_id from machines_hub_joins order by caller_id')).rows

  const other = await ctx.press(laptop, tower)
  assert.deepEqual([other.status, other.code], [403, 'hub_of_another'])
  assert.match(other.message ?? '', /invit/)
  assert.doesNotMatch(other.message ?? '', /Tower|Notebook|100\.64/)
  assert.ok(!other.message?.includes(bo))
  for (const change of ['paused_at', 'revoked_at']) {
    await ctx.platform.db.query(`update machines_computers set ${change} = now() where id = $1`, [tower.machineId])
    assert.deepEqual(await ctx.press(laptop, tower), other, change)
    await ctx.platform.db.query(`update machines_computers set ${change} = null where id = $1`, [tower.machineId])
  }
  for (const hub of [desktop, tower]) await refused(ctx.press(notebook, hub), 'computer_not_found', /account/)
  assert.deepEqual(await joins(), [])

  const own = await ctx.joined()
  assert.equal((await ctx.press(laptop, tower)).code, 'hub_of_another')
  assert.equal((await ctx.wanted(laptop)).join?.id, own)

  await ctx.platform.db.query('update machines_hub_joins set caller_id = $1, hub_id = $2', [notebook.machineId, tower.machineId])
  await refused(ctx.stop(notebook), 'computer_not_found', /account/)
  assert.deepEqual(await joins(), [{ caller_id: notebook.machineId, hub_id: tower.machineId }])
})

test('a computer paired before owners were kept belongs to its account', async t => {
  const ctx = await setup(t)
  await ctx.platform.db.query('update machines_computers set owner_id = null')
  await ctx.awake()
  await ctx.joined()
  assert.equal((await ctx.stop()).status, 204)
  assert.equal((await ctx.wanted(ctx.laptop)).join, null)
})

test('a pause refuses a new join and keeps the one that is there', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  await ctx.joined()
  await ctx.computers.setPaused(ctx.owner.accountId, ctx.desktop.machineId, true)
  assert.equal((await ctx.wanted(ctx.desktop)).callers.length, 1)
  assert.equal((await ctx.wanted(ctx.laptop)).join?.state, 'joined')
})

test('a key in a wrong field is refused, and no table, log or answer holds it', async t => {
  const ctx = await setup(t)
  const { laptop, desktop } = ctx
  await ctx.awake()
  const id = await ctx.asked()
  const key = `lgh_${randomBytes(32).toString('base64url')}`
  const provider = `sk-ant-${randomBytes(32).toString('base64url')}`
  const hash = createHash('sha256').update(key).digest('hex')
  const good = { join: id, hash, address: LAPTOP_AT }
  const answers: Reply[] = []
  for (const wrong of [{ hash: key }, { address: key }, { key }, { name: key }, { join: key }, { more: { deep: [provider] } }]) {
    const res = await ctx.offer(laptop, { ...good, ...wrong })
    assert.deepEqual([res.status, res.code], [400, 'key_refused'], JSON.stringify(Object.keys(wrong)))
    answers.push(res)
  }
  for (const wrong of [{ joined: true, key }, { refused: key }, { refused: 'tagged', note: provider }]) {
    const res = await ctx.answer(desktop, { join: id, ...wrong })
    assert.deepEqual([res.status, res.code], [400, 'key_refused'])
    answers.push(res)
  }
  for (const wrong of ['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64), ` ${HASH}`, `${HASH}\n`, null]) assert.equal((await ctx.offer(laptop, { ...good, hash: wrong })).status, 400)
  for (const wrong of ['8.8.8.8', '192.168.1.4', '100.64.0.7:80', '100.64.0.7; rm', '127.0.0.1', '']) assert.equal((await ctx.offer(laptop, { ...good, address: wrong })).status, 400, wrong)
  assert.equal((await ctx.wanted(laptop)).join?.state, 'asked')

  assert.equal((await ctx.offer(laptop, good)).status, 200)
  const planted = report({ accounts: [
    { id: 'acc-1', label: `Work ${key}`, kind: 'key', form: 'anthropic', on: true },
    { id: 'acc-2', label: provider, kind: 'key', form: 'anthropic', on: true },
    { id: key, label: 'Id', kind: 'key', form: 'anthropic', on: true },
    { id: 'acc-3', label: 'Fine', kind: 'local', form: 'responses', on: true, key } as HubReport['accounts'][number],
  ], version: key, callers: [{ join: id, lastUsedAt: null, refused: key as 'tagged' }] })
  await ctx.poll(desktop, { rev: provider, state: planted })
  await ctx.poll(laptop, { rev: key, state: null })
  assert.deepEqual((await ctx.only()).accounts, [{ id: 'acc-3', label: 'Fine', kind: 'local', form: 'responses', on: true }])

  const seen = `${await ctx.dump()}\n${JSON.stringify([answers, await ctx.wanted(laptop), await ctx.wanted(desktop)])}`
  assert.ok(seen.includes(hash), 'the hash is what is stored')
  for (const secret of [key, provider]) assert.ok(!seen.includes(secret))
})

test('stopping, removing the caller and removing the hub each end the held poll of the other computer at once', async t => {
  const ctx = await setup(t)
  const { laptop, desktop, owner } = ctx
  await ctx.awake()
  await ctx.joined()
  let before = (await ctx.wanted(desktop)).rev
  let held = await ctx.hold(desktop, before, report())
  for (let i = 0; i < 2; i++) assert.equal((await ctx.stop()).status, 204)
  const after = await ctx.wanted(desktop)
  assert.deepEqual((await held.told).hub, after.rev)
  assert.notEqual(after.rev, before)
  assert.deepEqual(after.callers, [])
  assert.equal((await ctx.wanted(laptop)).join, null)
  assert.deepEqual((await ctx.only()).callers, [])

  await ctx.joined()
  before = (await ctx.wanted(desktop)).rev
  held = await ctx.hold(desktop, before, report())
  await ctx.computers.revoke(owner.accountId, laptop.machineId)
  assert.equal((await held.told).hub, after.rev)
  assert.deepEqual((await ctx.only()).callers, [])

  const tablet = await ctx.pair(owner.accountId, 'Tablet')
  setPollHold(ctx.platform, 0)
  await ctx.poll(tablet, { rev: null, state: null })
  const id = await ctx.asked(tablet)
  held = await ctx.hold(tablet, (await ctx.wanted(tablet)).rev, null)
  await ctx.offer(tablet, { join: id, hash: HASH, address: LAPTOP_AT })
  assert.equal((await held.told).hub, (await ctx.wanted(tablet)).rev)
  held = await ctx.hold(tablet, (await ctx.wanted(tablet)).rev, null)
  await ctx.computers.revoke(owner.accountId, desktop.machineId)
  assert.equal((await held.told).hub, (await ctx.wanted(tablet)).rev)
  assert.equal((await ctx.wanted(tablet)).join, null)
  assert.deepEqual(await ctx.shown(), [])
})

test('choosing another hub moves the computer, and the first hub forgets it', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  await ctx.joined()
  const studio = await ctx.pair(ctx.owner.accountId, 'Studio')
  await ctx.poll(studio, { rev: null, state: report({ address: '100.64.0.11:47820' }) })
  const held = await ctx.hold(ctx.desktop, (await ctx.wanted(ctx.desktop)).rev, report())
  await ctx.asked(ctx.laptop, studio)
  assert.equal((await held.told).hub, (await ctx.wanted(ctx.desktop)).rev)
  assert.deepEqual((await ctx.wanted(ctx.desktop)).callers, [])
  assert.equal((await ctx.wanted(ctx.laptop)).join?.hub.name, 'Studio')
  const callers = Object.fromEntries((await ctx.shown()).map(hub => [hub.machine, hub.callers.length]))
  assert.deepEqual(callers, { [ctx.desktop.machineId]: 0, [studio.machineId]: 1 })
})

test('a hub may use itself, and its new address reaches the computers that use it', async t => {
  const ctx = await setup(t)
  const { laptop, desktop } = ctx
  await ctx.awake()
  await ctx.joined()
  const id = await ctx.asked(desktop, desktop)
  await ctx.offer(desktop, { join: id, hash: OTHER_HASH, address: '100.64.0.9' })
  assert.equal((await ctx.answer(desktop, { join: id, joined: true })).status, 200)
  const both = await ctx.wanted(desktop)
  assert.deepEqual([both.callers.length, both.join?.state], [2, 'joined'])

  const held = await ctx.hold(laptop, (await ctx.wanted(laptop)).rev, null)
  setPollHold(ctx.platform, 0)
  await ctx.settled(desktop, report({ address: '100.64.0.9:50000' }))
  assert.equal((await held.told).hub, (await ctx.wanted(laptop)).rev)
  assert.equal((await ctx.wanted(laptop)).join?.hub.address, '100.64.0.9:50000')
})

test('older and newer runners poll as before, and an unreadable field counts as absent', async t => {
  const ctx = await setup(t)
  const { laptop, desktop } = ctx
  assert.deepEqual(await ctx.poll(laptop), { commands: [] })
  for (const odd of [null, 7, 'hub', [], [1]]) assert.deepEqual(await ctx.poll(laptop, odd), { commands: [] }, JSON.stringify(odd))
  assert.equal((await ctx.press()).code, 'computer_too_old')

  const newer = { rev: { odd: true }, extra: 1, state: { ...report(), plans: 3, callers: 'none', accounts: [{ id: 'p', label: 'A plan', kind: 'plan', form: 'anthropic', on: true, rests: 1 }, ...report().accounts, 'odd'] } }
  const { hub } = await ctx.poll(desktop, newer)
  assert.equal(hub, (await ctx.wanted(desktop)).rev)
  assert.deepEqual(await ctx.only(), { id: desktop.machineId, machine: desktop.machineId, on: true, ...report() })
  await ctx.poll(desktop, { rev: null, state: { ...report(), address: '8.8.8.8:80' } })
  assert.deepEqual(await ctx.shown(), [])
})

test('an unchanged computer is told nothing, writes nothing, and its poll costs one query more', async t => {
  const ctx = await setup(t)
  const { laptop, desktop, platform } = ctx
  await ctx.awake()
  await ctx.joined()
  const used = report({ callers: [{ join: (await ctx.wanted(laptop)).join!.id, lastUsedAt: '2026-12-24T10:07:00.000Z', refused: null }] })
  await ctx.settled(desktop, used)
  const [{ rev: shownRev } = { rev: -1 }] = await ctx.rows()
  assert.equal((await ctx.only()).callers[0]?.lastUsedAt, '2026-12-24T10:00:00.000Z')

  const { rev } = await ctx.wanted(desktop)
  const count = async (hub?: unknown) => {
    const asked: string[] = []
    const real = platform.db.tx
    platform.db.tx = fn => real(tx => fn({ ...tx, query: (sql, params) => (asked.push(sql), tx.query(sql, params)) }))
    const told = await ctx.poll(desktop, hub).finally(() => (platform.db.tx = real))
    assert.deepEqual(told, { commands: [] })
    const [seen, ...rest] = asked.filter(sql => /machines_hub/.test(sql) && !/machines_on_times/.test(sql))
    assert.match(seen ?? '', /^update machines_computers set last_seen_at/)
    return rest
  }
  assert.equal((await count({ rev, state: used })).length, 1)
  assert.equal((await count({ rev, state: { ...used, callers: [{ ...used.callers[0], lastUsedAt: '2026-12-24T10:14:59.000Z' }] } })).length, 1)
  assert.equal((await count()).length, 0)
  assert.equal((await ctx.rows())[0]?.rev, shownRev)
})

test('the page reads who refused and when a computer last used the hub, and never a hash or an address of a caller', async t => {
  const ctx = await setup(t)
  const { desktop, laptop } = ctx
  await ctx.awake()
  const id = await ctx.joined()
  await ctx.settled(desktop, report({ callers: [{ join: id, lastUsedAt: '2026-12-24T10:07:00.000Z', refused: 'other_device' }, { join: 'gone', lastUsedAt: null, refused: null }] }))
  const hub = await ctx.only()
  assert.deepEqual(hub, {
    id: desktop.machineId, machine: desktop.machineId, on: true, address: HUB_AT, version: '0.2.40', accounts: report().accounts,
    callers: [{ join: id, machine: laptop.machineId, name: 'Laptop', state: 'joined', refusal: { by: 'hub', reason: 'other_device' }, lastUsedAt: '2026-12-24T10:00:00.000Z' }],
  })
  const { records } = await ctx.workspaceHandle.snapshot(ctx.owner.accountId)
  assert.ok(!JSON.stringify(records).includes(HASH))
  assert.ok(!JSON.stringify(records).includes(LAPTOP_AT))
  const [rejected] = await ctx.workspaceHandle.mutate(ctx.owner.accountId, 'browser', [{ mutationId: 'mine', collection: 'hubs', id: desktop.machineId, op: 'delete' }])
  assert.equal(rejected?.status, 'refused')

  await ctx.settled(desktop, null)
  const off = await ctx.only()
  assert.deepEqual([off.on, off.address, off.callers.length], [false, HUB_AT, 1])
  await ctx.stop()
  assert.deepEqual(await ctx.shown(), [])
})

test('the switch decides for each workspace, also while computers are joined', async t => {
  const ctx = await setup(t, { hub: { mode: 'off' } })
  const { laptop, desktop, owner } = ctx
  const may = async (machine: Paired) => ((await ctx.send('GET', '/runner/me', ctx.by(machine))).body as { hub: boolean }).hub
  const shownOpen = async () => ((await ctx.send('GET', '/machines', owner.headers)).body as { hubs: boolean }).hubs
  const closed = async () => {
    assert.equal(await may(laptop), false)
    assert.equal(await shownOpen(), false)
    const res = await ctx.press()
    assert.deepEqual([res.status, res.code], [403, 'hub_closed'])
    await ctx.awake()
    await ctx.computers.sweep()
    assert.deepEqual(await ctx.shown(), [])
    for (const machine of [laptop, desktop]) {
      const { callers, join: own } = await ctx.wanted(machine)
      assert.deepEqual([callers, own], [[], null])
    }
  }
  await closed()
  ctx.use({ mode: 'list', accounts: new Set([newAccount()]) })
  await closed()

  ctx.use({ mode: 'list', accounts: new Set([owner.accountId]) })
  assert.equal(await may(laptop), true)
  assert.equal(await shownOpen(), true)
  await ctx.awake()
  const id = await ctx.joined()
  const { rev } = await ctx.wanted(desktop)
  assert.equal((await ctx.only()).callers.length, 1)

  ctx.use({ mode: 'off' })
  assert.equal((await ctx.poll(desktop, { rev, state: report() })).hub, (await ctx.wanted(desktop)).rev)
  await closed()
  assert.equal((await ctx.offer(laptop, { join: id, hash: HASH, address: LAPTOP_AT })).code, 'hub_closed')
  assert.equal((await ctx.answer(desktop, { join: id, joined: true })).code, 'hub_closed')

  ctx.use({ mode: 'on' })
  await ctx.computers.sweep()
  assert.equal((await ctx.only()).callers.length, 1)
  assert.equal((await ctx.wanted(desktop)).rev, rev)

  ctx.use({ mode: 'off' })
  assert.equal((await ctx.answer(desktop, { join: id, refused: 'removed_on_hub' })).status, 200)
  assert.equal((await ctx.stop()).status, 204)
  ctx.use({ mode: 'on' })
  assert.equal((await ctx.wanted(laptop)).join, null)
})

const newAccount = () => `acct_${'0'.repeat(26)}`

const NONE = { limit: null, used: null, reached: false, change: null }
const ANNA = { id: 'guest_anna', by: 'code' as const, name: 'Anna', computer: 'annas-macbook', lastUsedAt: '2026-12-24T10:00:00.000Z', ...NONE }
const BEN = { id: 'guest_ben', by: 'code' as const, name: 'Ben', computer: null, lastUsedAt: null, ...NONE }
function seenOf(one: NonNullable<HubReport['guests']>[number], over: object = {}) {
  const { change: _, ...guest } = one
  return { ...guest, removed: false, ...over }
}

test('the hub’s owner sees each teammate with a code, apart from the computers that joined with one press', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  assert.equal('guests' in (await ctx.only()), false)
  const id = await ctx.joined()
  await ctx.settled(ctx.desktop, report({ guests: [ANNA, BEN] }))
  const { callers, guests } = await ctx.only()
  assert.deepEqual(callers.map(({ join }) => join), [id])
  assert.deepEqual(guests, [seenOf(ANNA), seenOf(BEN)])
  assert.equal('removed' in (await ctx.wanted(ctx.desktop)), false)
})

test('the hub’s record says that a teammate’s access ends without Legan only from the version that keeps that rule', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  const says = async (over: Partial<HubReport>) => {
    await ctx.settled(ctx.desktop, report(over))
    return (await ctx.only()).guestsEnd
  }
  const guests = [ANNA]
  assert.equal(await says({ version: HUB_ENDS_GUESTS_FROM }), undefined)
  assert.equal(await says({ guests, version: oneBefore(HUB_ENDS_GUESTS_FROM) }), undefined)
  assert.equal(await says({ guests, version: HUB_ENDS_GUESTS_FROM }), true)
  assert.equal(await says({ guests, version: null }), undefined)
})

test('the hub’s owner sees the names of the devices that a command let in; an older runner sends none', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  assert.equal('allowed' in (await ctx.only()), false)
  const shows = async (allowed: unknown) => {
    await ctx.settled(ctx.desktop, report({ allowed } as Partial<HubReport>))
    return (await ctx.only()).allowed
  }
  assert.deepEqual(await shows([]), [])
  const wide = { id: 'c1', name: '  studio\u0000 ', key: 'secret', hash: 'a'.repeat(64), device: { id: 'n1', user: '7' }, address: '100.64.0.8' }
  assert.deepEqual(await shows([wide, { id: 'not an id', name: 'x' }, { name: 'mini' }, 7, { id: 'c2', name: `lgh_${'a'.repeat(30)}` }]), [{ id: 'c1', name: 'studio' }, { id: 'c2', name: 'A device without a name' }])
  assert.equal((await shows(Array.from({ length: 250 }, (_, i) => ({ id: `c${i}`, name: 'mini' }))))?.length, 200)
  assert.equal(await shows('no list'), undefined)
})

test('a removal in the app waits for the hub until the hub no longer lists the teammate', async t => {
  const ctx = await setup(t)
  const { desktop, owner } = ctx
  await ctx.awake()
  await ctx.settled(desktop, report({ guests: [ANNA, BEN] }))
  const remove = (guest: string, headers = owner.headers, hub = desktop) => ctx.send('DELETE', `/machines/${hub.machineId}/hub/guests/${guest}`, headers)
  const { rev } = await ctx.wanted(desktop)

  for (let i = 0; i < 2; i++) assert.equal((await remove(ANNA.id)).status, 204)
  assert.equal((await remove('guest_nobody')).status, 204)
  assert.deepEqual((await ctx.only()).guests?.map(({ id, removed }) => [id, removed]), [[ANNA.id, true], [BEN.id, false]])
  const wanted = await ctx.wanted(desktop)
  assert.deepEqual(wanted.removed, [ANNA.id])
  assert.notEqual(wanted.rev, rev)

  assert.equal((await ctx.poll(desktop, { rev, state: report({ guests: [ANNA, BEN] }) })).hub, wanted.rev)
  await ctx.poll(desktop, { rev, state: null })
  await ctx.poll(desktop, { rev, state: report({ guests: [ANNA, BEN] }) })
  assert.deepEqual((await ctx.wanted(desktop)).removed, [ANNA.id])

  await ctx.poll(desktop, { rev, state: report() })
  assert.deepEqual((await ctx.wanted(desktop)).removed, [ANNA.id])
  assert.equal((await ctx.only()).guests?.length, 2)

  await ctx.poll(desktop, { rev: wanted.rev, state: report({ guests: [BEN] }) })
  assert.equal((await ctx.wanted(desktop)).rev, rev)
  assert.deepEqual((await ctx.only()).guests, [seenOf(BEN)])
  await ctx.poll(desktop, { rev, state: report({ guests: [] }) })
  assert.deepEqual((await ctx.only()).guests, [])
})

async function removedMeanwhile(t: TestContext, waits = true) {
  const ctx = await setup(t)
  const { desktop, owner, platform } = ctx
  await ctx.awake()
  await ctx.settled(desktop, report({ guests: [ANNA, BEN] }))
  if (waits) assert.equal((await ctx.send('DELETE', `/machines/${desktop.machineId}/hub/guests/${ANNA.id}`, owner.headers)).status, 204)
  assert.equal((await ctx.send('PUT', `/machines/${desktop.machineId}/hub/guests/${BEN.id}/limit`, owner.headers, { limit: { tokens: null, requests: 2 } })).status, 204)
  const gone = async (machine: Paired) => assert.equal((await ctx.send('DELETE', `/machines/${machine.machineId}`, owner.headers)).status, 204)
  await gone(desktop)
  const again = async (before = desktop, account = owner.accountId, person = account) => {
    const { code } = await ctx.computers.createPairingCode(account, person)
    const res = await ctx.send('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: before.token })
    assert.equal(res.status, 200)
    return res.body as Paired & { sameAccount: boolean }
  }
  const kept = async () => (await platform.db.query<Record<string, unknown>>('select * from machines_hubs where machine_id <> $1', [ctx.laptop.machineId])).rows
  const lists = (machine: Paired, guests: HubReport['guests'] = [ANNA, BEN]) => ctx.poll(machine, { rev: null, state: report({ guests }) })
  return { ...ctx, gone, again, kept, lists }
}

test('a removal that waits is carried out when the removed computer of the hub is connected again', async t => {
  const ctx = await removedMeanwhile(t)
  const { desktop, owner, kept, lists } = ctx
  assert.deepEqual(await ctx.shown(), [])
  assert.deepEqual(await kept(), [{ machine_id: desktop.machineId, account_id: owner.accountId, answering: false, report: null, shown: null, turned_at: null, turned: null, turn: null, removed: [ANNA.id], limits: [], ended: {}, let_in: [] }])

  const next = await ctx.again()
  assert.equal(next.sameAccount, true)
  assert.deepEqual((await ctx.wanted(next)).removed, [ANNA.id])
  assert.equal((await lists(next)).hub, (await ctx.wanted(next)).rev)
  const wanted = await ctx.wanted(next)
  assert.deepEqual([wanted.removed, wanted.limits], [[ANNA.id], undefined])
  const page = await ctx.only()
  assert.deepEqual([page.id, page.guests], [next.machineId, [seenOf(ANNA, { removed: true }), seenOf(BEN)]])

  await lists(next, [BEN])
  assert.equal((await ctx.wanted(next)).removed, undefined)
  assert.deepEqual((await kept()).map(row => [row['machine_id'], row['removed']]), [[next.machineId, []]])
})

test('the mark is gone after the first report when the hub already ended the access itself', async t => {
  const ctx = await removedMeanwhile(t)
  const next = await ctx.again()
  assert.deepEqual((await ctx.kept()).map(row => [row['machine_id'], row['removed']]), [[next.machineId, [ANNA.id]]])
  await ctx.lists(next, [BEN])
  assert.equal((await ctx.wanted(next)).removed, undefined)
  const kept = await ctx.kept()
  assert.deepEqual(kept.map(row => [row['machine_id'], row['removed']]), [[next.machineId, []]])
  assert.ok(!JSON.stringify(kept).includes(ANNA.id))
  assert.deepEqual((await ctx.only()).guests, [seenOf(BEN)])
})

test('a removal that waits goes along through an entry that never reported, also when that one is removed too', async t => {
  const ctx = await removedMeanwhile(t)
  const lost = await ctx.again()
  const second = await ctx.again()
  assert.deepEqual([(await ctx.wanted(second)).removed, (await ctx.computers.list(ctx.owner.accountId)).some(({ id }) => id === lost.machineId)], [[ANNA.id], false])
  await ctx.gone(second)
  const third = await ctx.again()
  await ctx.lists(third)
  assert.deepEqual((await ctx.wanted(third)).removed, [ANNA.id])
  await ctx.gone(third)
  const fourth = await ctx.again(third)
  assert.deepEqual((await ctx.wanted(fourth)).removed, [ANNA.id])
})

test('a removal that waits stays with a computer that is connected again and says that it is no hub', async t => {
  const ctx = await removedMeanwhile(t)
  const first = await ctx.again()
  await ctx.lists(first)
  const next = await ctx.again(first)
  for (let i = 0; i < 2; i++) await ctx.poll(next, { rev: null, state: null })
  assert.deepEqual([await ctx.shown(), (await ctx.wanted(next)).removed], [[], [ANNA.id]])
  await ctx.lists(next)
  assert.deepEqual([(await ctx.wanted(next)).removed, (await ctx.only()).guests], [[ANNA.id], [seenOf(ANNA, { removed: true }), seenOf(BEN)]])
})

test('another account and another owner take over no removal that waits', async t => {
  const ctx = await removedMeanwhile(t)
  for (const [account, person] of [[newId('acct'), undefined], [ctx.owner.accountId, newId('acct')]] as const) {
    const other = await ctx.again(ctx.desktop, account, person)
    await ctx.lists(other)
    assert.deepEqual([other.sameAccount, (await ctx.wanted(other)).removed], [false, undefined])
  }
  assert.deepEqual((await ctx.kept()).filter(row => row['machine_id'] === ctx.desktop.machineId).map(row => row['removed']), [[ANNA.id]])
})

test('nothing of a removed hub is kept when no removal waits', async t => {
  const ctx = await removedMeanwhile(t, false)
  assert.deepEqual(await ctx.kept(), [])
  const next = await ctx.again()
  await ctx.lists(next)
  const { removed, limits } = await ctx.wanted(next)
  assert.deepEqual([removed, limits, (await ctx.only()).guests], [undefined, undefined, [seenOf(ANNA), seenOf(BEN)]])
})

test('a page of the removed entry reaches the hub that is connected again, for its own person', async t => {
  const ctx = await removedMeanwhile(t, false)
  const { desktop, owner } = ctx
  const press = async (headers = owner.headers) => {
    const removal = await ctx.send('DELETE', `/machines/${desktop.machineId}/hub/guests/${ANNA.id}`, headers)
    const limit = await ctx.send('PUT', `/machines/${desktop.machineId}/hub/guests/${BEN.id}/limit`, headers, { limit: { tokens: null, requests: 3 } })
    return [removal, limit].map(({ status, code }) => code ?? status)
  }
  const NOT_FOUND = ['computer_not_found', 'computer_not_found']
  assert.deepEqual(await press(), NOT_FOUND)
  for (const [account, person] of [[newId('acct'), undefined], [owner.accountId, newId('acct')]] as const) {
    const other = await ctx.again(desktop, account, person)
    await ctx.lists(other)
    assert.deepEqual(await press(), NOT_FOUND)
    assert.deepEqual([(await ctx.wanted(other)).removed, (await ctx.wanted(other)).limits], [undefined, undefined])
  }
  const next = await ctx.again()
  await ctx.lists(next)
  assert.deepEqual(await press((await testSignIn(ctx.app, ctx.platform)).headers), NOT_FOUND)
  assert.deepEqual(await press(), [204, 204])
  const { removed, limits } = await ctx.wanted(next)
  assert.deepEqual([removed, limits?.map(({ guest, limit }) => [guest, limit])], [[ANNA.id], [[BEN.id, { tokens: null, requests: 3 }]]])
})

test('a removed computer that is connected again runs with the usual limit of jobs', async t => {
  const ctx = await removedMeanwhile(t, false)
  const { owner } = ctx
  const state = async () => (await ctx.computers.list(owner.accountId)).filter(({ name }) => name === 'Desktop').map(({ id, pausedAt, atOnce }) => [id, pausedAt !== null, atOnce])
  const next = await ctx.again()
  assert.equal((await ctx.send('PUT', `/machines/${next.machineId}/paused`, owner.headers, { paused: true })).status, 200)
  assert.equal((await ctx.send('PUT', `/machines/${next.machineId}/at-once`, owner.headers, { atOnce: 1 })).status, 200)
  assert.deepEqual(await state(), [[next.machineId, true, 1]])
  await ctx.gone(next)
  const last = await ctx.again(next)
  assert.deepEqual(await state(), [[last.machineId, false, 2]])
})

test('erasing an account takes the removals that waited at a removed hub', async t => {
  const { platform, owner, kept } = await removedMeanwhile(t)
  const own = await testPlatform({ database: platform.database, start: platform.clock.now() })
  t.after(() => own.close())
  const handles = startModules([identity, workspace, machines], own)
  const whole = { db: own.db, log: own.log, files: platform.files }
  assert.equal((await kept()).length, 1)
  await eraseAccount(whole, handles, owner.accountId, { settleMs: 0, stopMs: 0 })
  assert.deepEqual([await countAccount(whole, handles, owner.accountId), await kept()], [{ rows: {}, rawMails: 0 }, []])
})

const OLD = 'guest_anna-first'

async function joinedAgain(t: TestContext, guests: HubReport['guests']) {
  const ctx = await setup(t)
  await ctx.awake()
  const lists = (now: HubReport['guests']) => ctx.poll(ctx.desktop, { rev: null, state: report({ guests: now }) })
  await lists([{ ...ANNA, id: OLD }])
  assert.deepEqual((await ctx.only()).guests, [seenOf({ ...ANNA, id: OLD })])
  await lists(guests)
  const remove = (id = OLD, headers = ctx.owner.headers) => ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${id}`, headers)
  const removed = async () => (await ctx.wanted(ctx.desktop)).removed
  return { ...ctx, lists, remove, removed }
}

test('a removal with an earlier mark goes to the access that the teammate has now', async t => {
  const ctx = await joinedAgain(t, [{ ...ANNA, before: ['guest_anna-zero', OLD] }, { ...BEN, before: ['guest_ben-first'] }])
  assert.equal((await ctx.send('PUT', `/machines/${ctx.desktop.machineId}/hub/guests/${ANNA.id}/limit`, ctx.owner.headers, { limit: { tokens: null, requests: 2 } })).status, 204)
  for (let i = 0; i < 2; i++) assert.equal((await ctx.remove()).status, 204)
  const { removed, limits } = await ctx.wanted(ctx.desktop)
  assert.deepEqual([removed, limits], [[ANNA.id], undefined])
  assert.deepEqual((await ctx.only()).guests, [seenOf(ANNA, { removed: true }), seenOf(BEN)])
  await ctx.lists([BEN])
  assert.deepEqual([await ctx.removed(), (await ctx.only()).guests], [undefined, [seenOf(BEN)]])
})

test('a removal with an earlier mark goes to each access that came from it, and to no other', async t => {
  const second = { ...ANNA, id: 'guest_anna-second', computer: 'annas-desktop', before: [OLD] }
  const ctx = await joinedAgain(t, [{ ...ANNA, before: [OLD] }, BEN, second])
  assert.equal((await ctx.remove(second.id)).status, 204)
  assert.deepEqual(await ctx.removed(), [second.id])
  assert.equal((await ctx.remove()).status, 204)
  assert.deepEqual(await ctx.removed(), [second.id, ANNA.id])
  assert.deepEqual((await ctx.only()).guests?.map(({ id, removed }) => [id, removed]), [[ANNA.id, true], [BEN.id, false], [second.id, true]])
})

test('a removal with a mark that the hub lists ends that access alone', async t => {
  const ctx = await joinedAgain(t, [{ ...ANNA, id: OLD }, { ...ANNA, before: [OLD] }])
  assert.equal((await ctx.remove()).status, 204)
  assert.deepEqual(await ctx.removed(), [OLD])
})

test('while the hub’s list isn’t shown, a removal with a mark that Legan can’t place changes nothing and says so', async t => {
  const guests = [{ ...ANNA, before: [OLD] }, BEN]
  const ctx = await joinedAgain(t, guests)
  const told = async (id: string) => { const { status, code } = await ctx.remove(id); return [status, code] }
  await ctx.poll(ctx.desktop, { rev: null, state: null })
  for (const id of [OLD, 'guest_nobody', ANNA.id]) assert.deepEqual(await told(id), [503, 'hub_list_unknown'], id)
  assert.equal(await ctx.removed(), undefined)

  await ctx.lists(guests)
  ctx.use({ mode: 'list', accounts: new Set() })
  for (let i = 0; i < 2; i++) assert.deepEqual(await told(BEN.id), [204, undefined])
  for (const id of [OLD, 'guest_nobody']) assert.deepEqual(await told(id), [503, 'hub_list_unknown'], id)
  assert.deepEqual(await told('nonsense'), [204, undefined])
  assert.deepEqual(await ctx.removed(), [BEN.id])

  ctx.use({ mode: 'on' })
  await ctx.lists(guests)
  assert.deepEqual([await told(OLD), await ctx.removed()], [[204, undefined], [BEN.id, ANNA.id]])
})

test('a removal with a mark that nobody knows changes nothing', async t => {
  const ctx = await joinedAgain(t, [{ ...ANNA, before: [OLD] }, BEN])
  for (const id of ['guest_nobody', 'nonsense', 'constructor']) assert.equal((await ctx.remove(id)).status, 204, id)
  assert.equal(await ctx.removed(), undefined)
})

test('an earlier mark of a teammate let in by command, or of another account’s hub, ends no access', async t => {
  const ctx = await joinedAgain(t, [{ ...ANNA, by: 'command' as const, before: [OLD] }, BEN])
  await refused(ctx.remove(), 'hub_guest_by_command', /legan hub forget/)
  await ctx.lists([{ ...ANNA, before: [OLD] }, BEN])
  await refused(ctx.remove(OLD, (await testSignIn(ctx.app, ctx.platform)).headers), 'computer_not_found', /not in your account/)
  assert.equal(await ctx.removed(), undefined)
})

for (const [when, early] of [['before', true], ['after', false]] as const) {
  test(`a removal pressed ${when} the workspace leaves the list reaches the hub, and nothing else does`, async t => {
    const ctx = await setup(t)
    const { desktop, owner } = ctx
    await ctx.awake()
    await ctx.joined()
    await ctx.settled(desktop, report({ guests: [ANNA, BEN] }))
    const remove = async () => assert.equal((await ctx.send('DELETE', `/machines/${desktop.machineId}/hub/guests/${ANNA.id}`, owner.headers)).status, 204)
    const leave = () => ctx.use({ mode: 'list', accounts: new Set([newAccount()]) })
    assert.equal((await ctx.send('PUT', `/machines/${desktop.machineId}/hub/guests/${BEN.id}/limit`, owner.headers, { limit: DAILY })).status, 204)
    if (early) await remove()
    leave()
    if (!early) await remove()

    const { rev, ...wanted } = await ctx.wanted(desktop)
    assert.deepEqual(wanted, { callers: [], join: null, removed: [ANNA.id] })
    assert.equal((await ctx.poll(desktop, { rev: null, state: report({ guests: [ANNA, BEN] }) })).hub, rev)

    await ctx.poll(desktop, { rev, state: null })
    assert.deepEqual((await ctx.wanted(desktop)).removed, [ANNA.id])
    const kept = async () => (await ctx.platform.db.query<{ accounts: { label: string }[]; guests: { id: string }[] }>("select report->'accounts' as accounts, report->'guests' as guests from machines_hubs where machine_id = $1", [desktop.machineId])).rows.map(({ accounts, guests }) => [accounts.map(one => one.label), guests.map(one => one.id)])
    const dora = { ...BEN, id: 'guest_dora', name: 'Dora' }
    assert.equal((await ctx.poll(desktop, { rev, state: report({ accounts: [], guests: [BEN, dora] }) })).hub, (await ctx.wanted(desktop)).rev)
    assert.equal((await ctx.wanted(desktop)).removed, undefined)
    assert.deepEqual(await kept(), [[['Work key'], [BEN.id]]])
    await ctx.computers.sweep()
    assert.deepEqual(await ctx.rows(), [])

    ctx.use({ mode: 'on' })
    await ctx.computers.sweep()
    assert.deepEqual((await ctx.only()).guests?.map(({ id }) => id), [BEN.id])
    assert.equal((await ctx.wanted(desktop)).removed, undefined)
    await ctx.poll(desktop, { rev: null, state: report({ guests: [BEN] }) })
    assert.deepEqual((await ctx.only()).guests?.map(({ id, removed }) => [id, removed]), [[BEN.id, false]])
  })
}

test('a hub that waits hears of a removal at once, and only its own account can remove', async t => {
  const ctx = await setup(t)
  const { desktop, app, platform, owner } = ctx
  await ctx.awake()
  await ctx.settled(desktop, report({ guests: [ANNA] }))
  const other = await testSignIn(app, platform)
  const path = `/machines/${desktop.machineId}/hub/guests/${ANNA.id}`
  assert.equal((await ctx.send('DELETE', path, other.headers)).status, 404)
  const { rev } = await ctx.wanted(desktop)
  assert.equal((await ctx.wanted(desktop)).removed, undefined)
  const held = await ctx.hold(desktop, rev, report({ guests: [ANNA] }))
  assert.equal((await ctx.send('DELETE', path, owner.headers)).status, 204)
  assert.equal((await held.told).hub, (await ctx.wanted(desktop)).rev)
})

test('a teammate is removed by the mark that the hub gave, and an id of another shape removes nobody', async t => {
  const ctx = await setup(t)
  const { desktop, owner } = ctx
  await ctx.awake()
  const real = { ...ANNA, id: `guest_${randomUUID()}` }
  await ctx.settled(desktop, report({ guests: [real] }))
  const remove = (hub: string, guest: string) => ctx.send('DELETE', `/machines/${hub}/hub/guests/${guest}`, owner.headers)
  for (const hub of ['nonsense', 'mach_1']) assert.equal((await remove(hub, real.id)).code, 'computer_not_found', hub)
  for (const guest of ['nonsense', 'guest_', `guest_${'a'.repeat(300)}`]) assert.equal((await remove(desktop.machineId, guest)).status, 204, guest)
  assert.equal((await ctx.wanted(desktop)).removed, undefined)
  assert.equal((await remove(desktop.machineId, real.id)).status, 204)
  assert.deepEqual((await ctx.wanted(desktop)).removed, [real.id])
})

test('a removal that arrives while the hub reports is kept', async t => {
  const ctx = await setup(t)
  const { desktop, platform, owner } = ctx
  await ctx.awake()
  await ctx.settled(desktop, report({ guests: [ANNA] }))
  await Promise.all([
    ctx.send('DELETE', `/machines/${desktop.machineId}/hub/guests/${ANNA.id}`, owner.headers),
    ...[1, 2, 3].map(n => ctx.poll(desktop, { rev: null, state: report({ version: `0.2.${n}`, guests: [ANNA, BEN] }) })),
  ])
  assert.deepEqual((await platform.db.query('select removed from machines_hubs where machine_id = $1', [desktop.machineId])).rows, [{ removed: [ANNA.id] }])
})

test('the names of teammates are cleaned and cut, and one that can’t be read leaves the teammate in the list', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  const odd = [
    { ...ANNA, name: 'An\u202ena\n  B.', computer: 'https://evil.example/x' },
    { ...BEN, name: 'x'.repeat(200), computer: 7 },
    { id: 'guest_c', name: '\u0000', computer: '', lastUsedAt: 'soon' },
    { id: 'not a guest', name: 'Dora' },
  ]
  await ctx.poll(ctx.desktop, { rev: null, state: { ...report(), guests: odd } })
  assert.deepEqual((await ctx.only()).guests?.map(({ id, name, computer, lastUsedAt }) => [id, name, computer, lastUsedAt]), [
    [ANNA.id, 'An na B.', 'https evil example x', ANNA.lastUsedAt],
    [BEN.id, 'x'.repeat(80), null, null],
    ['guest_c', null, null, null],
  ])
})

test('a local model that only speaks chat is an account of the hub', async t => {
  const ctx = await setup(t)
  await ctx.awake()
  await ctx.settled(ctx.desktop, report({ accounts: [{ id: 'acc-9', label: 'Llama', kind: 'local', form: 'chat', on: true }] }))
  assert.deepEqual((await ctx.only()).accounts.map(({ form }) => form), ['chat'])
})

const DAILY = { tokens: { max: 200_000, per: 'day' as const }, requests: 2 }
const WEEKLY = { tokens: { max: 5_000_000, per: 'week' as const }, requests: null }
const USED = { used: { tokens: 1200, until: '2026-12-25T00:00:00.000Z' }, reached: false }

const sentBy = (state: HubReport) => ({ rev: null, state })

async function limiting(t: TestContext, ...guests: NonNullable<HubReport['guests']>) {
  const ctx = await setup(t)
  await ctx.awake()
  await ctx.settled(ctx.desktop, report({ guests }))
  const limit = (guest: string, body: unknown, headers = ctx.owner.headers) => ctx.send('PUT', `/machines/${ctx.desktop.machineId}/hub/guests/${guest}/limit`, headers, body)
  const says = async (...now: NonNullable<HubReport['guests']>) => ctx.poll(ctx.desktop, sentBy(report({ guests: now })))
  const waits = async () => (await ctx.wanted(ctx.desktop)).limits
  const guest = async (id = ANNA.id) => (await ctx.only()).guests?.find(one => one.id === id)
  return { ...ctx, limit, says, waits, guest }
}

type Limiting = Awaited<ReturnType<typeof limiting>>

async function desktopAgain(ctx: Limiting): Promise<Paired> {
  const { code } = await ctx.computers.createPairingCode(ctx.owner.accountId)
  const res = await ctx.send('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: ctx.desktop.token })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body as Paired
}

test('a limit set in the app waits for the hub, and is the hub’s own once the hub has written it', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  const { rev } = await ctx.wanted(ctx.desktop)
  assert.equal((await ctx.limit(ANNA.id, { limit: DAILY })).status, 204)
  const [asked, ...more] = await ctx.waits() ?? []
  assert.ok(asked)
  assert.deepEqual([asked.guest, asked.limit, asked.was, more], [ANNA.id, DAILY, [null], []])
  const wanted = await ctx.wanted(ctx.desktop)
  assert.notEqual(wanted.rev, rev)
  assert.deepEqual([await ctx.guest(), await ctx.guest(BEN.id)], [seenOf(ANNA, { wanted: { limit: DAILY } }), seenOf(BEN)])

  await ctx.limit(ANNA.id, { limit: DAILY })
  assert.equal((await ctx.wanted(ctx.desktop)).rev, wanted.rev)
  assert.equal((await ctx.says(ANNA, BEN)).hub, wanted.rev)
  await ctx.poll(ctx.desktop, { rev: null, state: report() })
  await ctx.poll(ctx.desktop, { rev: null, state: null })
  assert.deepEqual(await ctx.waits(), [asked])

  const heard = { ...ANNA, ...USED, limit: DAILY, change: asked.change }
  assert.equal((await ctx.says(heard, BEN)).hub, rev)
  assert.equal(await ctx.waits(), undefined)
  assert.deepEqual(await ctx.guest(), seenOf(heard))
})

test('a limit set in the app holds for a teammate who joined again before the hub heard of it', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  assert.equal((await ctx.limit(ANNA.id, { limit: DAILY })).status, 204)
  const again = { ...ANNA, id: 'guest_anna_again', before: [ANNA.id] }
  await ctx.says(again, BEN)
  const [asked, ...more] = await ctx.waits() ?? []
  assert.deepEqual([asked?.guest, asked?.limit, asked?.was, more], [again.id, DAILY, [null], []])
  assert.deepEqual((await ctx.guest(again.id))?.wanted, { limit: DAILY })
  await ctx.says({ ...again, limit: DAILY, change: asked?.change ?? null }, BEN)
  assert.equal(await ctx.waits(), undefined)
})

test('an earlier mark moves a limit on its own hub, to the one teammate who had it', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  const kept = async () => (await ctx.platform.db.query<{ limits: { guest: string }[] }>('select limits from machines_hubs where machine_id = $1', [ctx.desktop.machineId])).rows[0]?.limits.map(one => one.guest)
  const CARA = { ...BEN, id: 'guest_cara' }
  await ctx.limit(ANNA.id, { limit: DAILY })
  await ctx.says({ ...ANNA, name: 'Anna K' }, { ...BEN, before: [ANNA.id] })
  assert.deepEqual([await kept(), (await ctx.guest())?.name], [[ANNA.id], 'Anna K'])
  const other = await ctx.pair(ctx.owner.accountId, 'Mini')
  await ctx.poll(other, sentBy(report({ address: '100.64.0.11:47820', guests: [{ ...CARA, before: [ANNA.id] }] })))
  assert.deepEqual([await kept(), (await ctx.wanted(other)).limits], [[ANNA.id], undefined])
  const told = await ctx.says({ ...BEN, before: [ANNA.id] }, { ...CARA, before: [ANNA.id] })
  assert.deepEqual([told.hub, await kept()], [(await ctx.wanted(ctx.desktop)).rev, []])
})

test('what waits moves with an earlier mark of the same teammate, however the marks are given', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  const again = { ...ANNA, id: 'guest_anna_again' }
  const waiting = async () => {
    const { limits, removed } = await ctx.wanted(ctx.desktop)
    return [limits?.map(one => one.guest), removed]
  }
  await ctx.limit(ANNA.id, { limit: DAILY })
  assert.equal((await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${BEN.id}`, ctx.owner.headers)).status, 204)
  for (const before of [['guest_made_up'], ['made up', ANNA.name], [again.id], [BEN.id], []]) {
    await ctx.says(ANNA, BEN, { ...again, before })
    assert.deepEqual(await waiting(), [[ANNA.id], [BEN.id]], before.join())
  }
  await ctx.says(BEN, { ...again, before: [ANNA.id, ANNA.id, 'guest_made_up'] })
  assert.deepEqual(await waiting(), [[again.id], [BEN.id]])
  await ctx.says({ ...again, before: [ANNA.id] })
  assert.deepEqual(await waiting(), [[again.id], undefined])
})

test('fresh invitations start with their own removal and limit lists', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  await ctx.limit(ANNA.id, { limit: DAILY })
  assert.equal((await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${BEN.id}`, ctx.owner.headers)).status, 204)
  const waiting = async () => {
    const { limits, removed } = await ctx.wanted(ctx.desktop)
    return [limits?.map(one => one.guest), removed]
  }
  assert.deepEqual(await waiting(), [[ANNA.id], [BEN.id]])
  await ctx.says({ ...ANNA, id: 'guest_anna_next' }, { ...BEN, id: 'guest_ben_next' })
  assert.deepEqual(await waiting(), [undefined, undefined])
})

test('nothing that waits passes from the hub of one owner to that of another', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  const stranger = await testSignIn(ctx.app, ctx.platform)
  const theirs = await ctx.pair(stranger.accountId, 'Tower')
  await ctx.limit(ANNA.id, { limit: DAILY })
  assert.equal((await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${BEN.id}`, ctx.owner.headers)).status, 204)
  const before = await ctx.wanted(ctx.desktop)
  for (let times = 0; times < 2; times++) await ctx.poll(theirs, sentBy(report({ guests: [{ ...ANNA, id: 'guest_theirs', before: [ANNA.id, BEN.id] }] })))
  const other = await ctx.wanted(theirs)
  assert.deepEqual([other.limits, other.removed], [undefined, undefined])
  assert.deepEqual(await ctx.wanted(ctx.desktop), before)
})

test('of two changes for a teammate who joined again, the newer one holds', async t => {
  const again = { ...ANNA, id: 'guest_anna_again' }
  for (const [first, second] of [[ANNA.id, again.id], [again.id, ANNA.id]] as const) {
    const ctx = await limiting(t, ANNA, again)
    await ctx.limit(first, { limit: DAILY })
    await ctx.limit(second, { limit: WEEKLY })
    await ctx.says({ ...again, before: [ANNA.id] })
    assert.deepEqual((await ctx.waits())?.map(one => [one.guest, one.limit]), [[again.id, WEEKLY]])
  }
})

test('the answer to a hub’s report carries the newest revision of its list, also when an earlier notice is read late', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  const { platform, desktop, owner, workspaceHandle } = ctx
  const { machineId } = desktop
  const { accountId } = owner
  const hubs = createHubs({
    platform, records: workspaceHandle, mayBuild: neverOn, computer: async () => null,
    requireReader: async () => ({ workspace: accountId, person: accountId }), confirmedLately: async () => true, requireMachine: async () => ({ accountId, machineId }),
  }, async (_tx, _account, _person, _computers, run) => (await run()).result, () => () => true)
  assert.equal((await ctx.send('DELETE', `/machines/${machineId}/hub/guests/${ANNA.id}`, owner.headers)).status, 204)
  const again = { ...ANNA, id: 'guest_again', before: [ANNA.id] }
  const hub = sentBy(report({ guests: [again, BEN] }))
  const body = { ...pollBody(false).parse({ agents: [], running: [], version: LATEST_RUNNER_VERSION, hub }), open: () => true }
  const held = hubs.hold(machineId, accountId, body)
  t.after(held.end)
  const read = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const { db } = platform
  const real = db.query
  db.query = (async (sql: string, params?: unknown[]) => {
    const result = await real(sql, params)
    read.resolve()
    await release.promise
    return result
  }) as typeof real
  hubs.heard(null)
  db.query = real
  await read.promise
  await db.tx(tx => hubs.part.reported!(tx, { accountId, machineId, name: 'Desktop' }, body, null))
  const { rev } = await ctx.wanted(desktop)
  assert.equal(held.news().hub, rev)
  release.resolve()
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(held.news().hub, rev)
})

for (const [where, away] of [['on the list', false], ['off the list', true]] as const) {
  test(`a removal in the app holds for a teammate who joined again before the hub heard of it, with the workspace ${where}`, async t => {
    const ctx = await limiting(t, ANNA, BEN)
    const again = { ...ANNA, id: 'guest_again', before: [ANNA.id] }
    const twin = { ...again, id: 'guest_twin' }
    assert.equal((await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${ANNA.id}`, ctx.owner.headers)).status, 204)
    if (away) ctx.use({ mode: 'list', accounts: new Set([newAccount()]) })
    const told = await ctx.says(again, BEN)
    const { rev, removed } = await ctx.wanted(ctx.desktop)
    assert.deepEqual([told.hub, removed], [rev, [again.id]])
    if (!away) assert.deepEqual((await ctx.only()).guests?.map(({ id, removed: leaves }) => [id, leaves]), [[again.id, true], [BEN.id, false]])
    await ctx.says(BEN)
    assert.equal((await ctx.wanted(ctx.desktop)).removed, undefined)

    ctx.use({ mode: 'on' })
    await ctx.says(ANNA, BEN)
    assert.equal((await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${ANNA.id}`, ctx.owner.headers)).status, 204)
    if (away) ctx.use({ mode: 'list', accounts: new Set([newAccount()]) })
    assert.equal((await ctx.says(again, BEN, twin)).hub, (await ctx.wanted(ctx.desktop)).rev)
    assert.deepEqual((await ctx.wanted(ctx.desktop)).removed, [again.id, twin.id])
  })
}

test('the owner of a hub removes a teammate and sets a limit, and anybody else hears what they hear for a computer that isn’t there', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  const { desktop, laptop, owner } = ctx
  const own = async (machine: Paired, person: string | null) => ctx.platform.db.query('update machines_computers set owner_id = $2 where id = $1', [machine.machineId, person])
  const both = async (hub: string, guest = ANNA.id) => [
    await ctx.send('DELETE', `/machines/${hub}/hub/guests/${guest}`, owner.headers),
    await ctx.send('PUT', `/machines/${hub}/hub/guests/${guest}/limit`, owner.headers, { limit: DAILY }),
  ]
  const nowhere = await both(laptop.machineId.replace(/.{4}$/, '0000'))
  assert.deepEqual(nowhere.map(({ status, code }) => [status, code]), [[404, 'computer_not_found'], [404, 'computer_not_found']])

  await own(desktop, newAccount())
  const before = await ctx.wanted(desktop)
  for (const guest of [ANNA.id, 'guest_nobody']) assert.deepEqual(await both(desktop.machineId, guest), nowhere)
  assert.deepEqual(await ctx.wanted(desktop), before)
  assert.deepEqual([before.removed, before.limits], [undefined, undefined])

  await own(desktop, null)
  assert.equal((await ctx.limit(BEN.id, { limit: DAILY })).status, 204)
  assert.equal((await ctx.send('DELETE', `/machines/${desktop.machineId}/hub/guests/${ANNA.id}`, owner.headers)).status, 204)
  const now = await ctx.wanted(desktop)
  assert.deepEqual([now.removed, now.limits?.map(({ guest }) => guest)], [[ANNA.id], [BEN.id]])
})

test('the last change wins, in the app and on the hub', async t => {
  const ctx = await limiting(t, ANNA)
  await ctx.limit(ANNA.id, { limit: DAILY })
  const [first] = await ctx.waits() ?? []
  await ctx.limit(ANNA.id, { limit: null })
  const [second, ...more] = await ctx.waits() ?? []
  assert.ok(first && second)
  assert.deepEqual([second.limit, more], [null, []])
  assert.notEqual(second.change, first.change)
  await ctx.says({ ...ANNA, limit: DAILY, change: first.change })
  assert.deepEqual(await ctx.waits(), [second])
  await ctx.says({ ...ANNA, change: second.change })
  assert.equal(await ctx.waits(), undefined)
  await ctx.says({ ...ANNA, limit: WEEKLY, change: second.change })
  assert.deepEqual([await ctx.waits(), (await ctx.guest())?.limit, (await ctx.guest())?.wanted], [undefined, WEEKLY, undefined])
})

test('a change names each limit that its owner saw, so that the hub can keep one that is newer', async t => {
  const ctx = await limiting(t, { ...ANNA, limit: WEEKLY })
  const was = async () => (await ctx.waits())?.map(one => one.was)
  await ctx.limit(ANNA.id, { limit: DAILY })
  assert.deepEqual(await was(), [[WEEKLY]])
  await ctx.limit(ANNA.id, { limit: null })
  assert.deepEqual(await was(), [[WEEKLY, DAILY]])
  await ctx.limit(ANNA.id, { limit: WEEKLY })
  const [last] = await ctx.waits() ?? []
  assert.deepEqual([last?.limit, last?.was], [WEEKLY, [WEEKLY, DAILY, null]])

  const own = { tokens: null, requests: 7 }
  await ctx.says({ ...ANNA, limit: own, change: last?.change ?? null })
  assert.deepEqual([await ctx.waits(), await ctx.guest()], [undefined, seenOf({ ...ANNA, limit: own })])
  for (let n = 1; n <= 30; n++) await ctx.limit(ANNA.id, { limit: { tokens: null, requests: 100 + n } })
  const [many] = await was() ?? []
  assert.deepEqual([many?.length, many?.[0], many?.at(-1)], [20, own, { tokens: null, requests: 129 }])
})

test('a limit that waits ends with its teammate, and a removal ends it too', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  await ctx.limit(ANNA.id, { limit: DAILY })
  await ctx.limit(BEN.id, { limit: WEEKLY })
  assert.equal((await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${ANNA.id}`, ctx.owner.headers)).status, 204)
  assert.deepEqual((await ctx.waits())?.map(one => one.guest), [BEN.id])
  await refused(ctx.limit(ANNA.id, { limit: DAILY }), 'hub_guest_gone', /no longer/)
  await ctx.says()
  assert.deepEqual([await ctx.waits(), (await ctx.only()).guests], [undefined, []])
  await refused(ctx.limit(BEN.id, { limit: DAILY }), 'hub_guest_gone', /no longer/)
})

test('only the hub’s own account sets a limit, in whole numbers above 0, on a hub that knows limits', async t => {
  const { limit: _, ...unknown } = BEN
  const ctx = await limiting(t, ANNA, unknown)
  const other = await testSignIn(ctx.app, ctx.platform)
  assert.equal((await ctx.limit(ANNA.id, { limit: DAILY }, other.headers)).status, 404)
  assert.equal((await ctx.limit(ANNA.id, { limit: DAILY }, {})).status, 401)
  for (const limit of [undefined, 5, {}, { tokens: null }, { ...DAILY, requests: 0 }, { ...DAILY, requests: 1.5 }, { ...DAILY, requests: 1e15 + 1 }, { ...DAILY, tokens: { max: -1, per: 'day' } }, { ...DAILY, tokens: { max: 5, per: 'month' } }, { ...DAILY, for: 'x' }]) {
    assert.equal((await ctx.limit(ANNA.id, { limit })).status, 400, JSON.stringify(limit))
  }
  await refused(ctx.limit(BEN.id, { limit: DAILY }), 'hub_limit_unknown', /up to date/)
  assert.equal('limit' in (await ctx.guest(BEN.id) ?? {}), false)
  assert.equal((await ctx.limit(ANNA.id, { limit: { tokens: null, requests: null } })).status, 204)
  assert.equal(await ctx.waits(), undefined)
})

test('a limit is set only for an account that may have a hub', async t => {
  const ctx = await limiting(t, ANNA)
  for (const hub of [{ mode: 'off' }, { mode: 'list', accounts: new Set([newAccount()]) }] as const) {
    ctx.use(hub)
    const res = await ctx.limit(ANNA.id, { limit: DAILY })
    assert.deepEqual([res.status, res.code], [403, 'hub_closed'])
  }
  ctx.use({ mode: 'on' })
  assert.equal(await ctx.waits(), undefined)
  assert.equal((await ctx.limit(ANNA.id, { limit: DAILY })).status, 204)
  assert.deepEqual((await ctx.waits())?.map(one => one.limit), [DAILY])
})

test('what a hub says about a limit is read or left out, and never loses the teammate', async t => {
  const ctx = await limiting(t, ANNA)
  const odd = { ...ANNA, limit: { tokens: { max: 'many', per: 'day' }, requests: 1 }, used: { tokens: -1, until: 'soon' }, reached: 'yes', change: 'not an id!' }
  await ctx.poll(ctx.desktop, { rev: null, state: { ...report(), guests: [odd, { id: BEN.id, name: 'Ben', computer: null, lastUsedAt: null }] } })
  const { limit: _, ...without } = seenOf(ANNA)
  assert.deepEqual(await ctx.guest(), without)
  assert.equal((await ctx.guest(BEN.id))?.name, 'Ben')
})

test('a computer let in on the hub itself is in the list and can have a limit, and is removed there', async t => {
  const own = { ...BEN, id: '3f0c1a52-8f5e-4f5b-9a63-0d8a6c1f2b11', by: 'command' as const }
  const ctx = await limiting(t, own)
  assert.equal((await ctx.limit(own.id, { limit: WEEKLY })).status, 204)
  assert.deepEqual(await ctx.guest(own.id), seenOf(own, { wanted: { limit: WEEKLY } }))
  await refused(ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${own.id}`, ctx.owner.headers), 'hub_guest_by_command', /legan hub forget/)
  assert.equal((await ctx.guest(own.id))?.removed, false)
})

const BO = { ...BEN, id: '3f0c1a52-8f5e-4f5b-9a63-0d8a6c1f2b11', by: 'command' as const }
const CLEO = { ...BO, id: '7b9e2d14-1c3a-4e58-8f27-5a6b7c8d9e0f', name: 'Cleo' }

test('Legan keeps who was let in on the hub itself, from the lists that the hub sends, also after they left', async t => {
  const ctx = await setup(t)
  const { desktop, platform } = ctx
  const kept = async () => (await platform.db.query<{ let_in: string[] }>('select let_in from machines_hubs where machine_id = $1', [desktop.machineId])).rows[0]?.let_in
  await ctx.awake()
  await ctx.joined()
  await ctx.settled(desktop, report({ guests: [ANNA] }))
  assert.deepEqual(await kept(), [], 'a teammate with a code, and a computer that joined with one press')
  await ctx.settled(desktop, report({ guests: [ANNA, BO] }))
  await ctx.settled(desktop, report({ guests: [CLEO, BO] }))
  assert.deepEqual(await kept(), [BO.id, CLEO.id])
  for (const state of [report(), report({ guests: [] }), null, report({ guests: [BO] })]) {
    await ctx.settled(desktop, state)
    assert.deepEqual(await kept(), [BO.id, CLEO.id], JSON.stringify(state?.guests))
  }
  await ctx.computers.revoke(ctx.owner.accountId, desktop.machineId)
  assert.equal(await kept(), undefined)
})

test('a waiting removal survives removing and reconnecting the hub’s computer without keeping the marks of former teammates let in with a command', async t => {
  const ctx = await setup(t)
  const { computers, desktop, owner, platform } = ctx
  const kept = async () => (await platform.db.query('select machine_id, removed, let_in from machines_hubs where account_id = $1', [owner.accountId])).rows
  await ctx.settled(desktop, report({ guests: [ANNA, BO] }))
  await ctx.settled(desktop, report({ guests: [ANNA] }))
  assert.equal((await ctx.send('DELETE', `/machines/${desktop.machineId}/hub/guests/${ANNA.id}`, owner.headers)).status, 204)
  assert.deepEqual(await kept(), [{ machine_id: desktop.machineId, removed: [ANNA.id], let_in: [BO.id] }])
  await computers.revoke(owner.accountId, desktop.machineId)
  assert.deepEqual(await kept(), [{ machine_id: desktop.machineId, removed: [ANNA.id], let_in: [] }])
  const { code } = await computers.createPairingCode(owner.accountId)
  const { status, body } = await ctx.send('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: desktop.token })
  assert.equal(status, 200)
  assert.deepEqual(await kept(), [{ machine_id: (body as Paired).machineId, removed: [ANNA.id], let_in: [] }])
})

test('who was in the list before Legan kept it is taken from the next report, also when nothing else is new', async t => {
  const ctx = await setup(t)
  const { desktop, platform } = ctx
  const kept = async () => (await platform.db.query<{ let_in: string[] }>('select let_in from machines_hubs where machine_id = $1', [desktop.machineId])).rows[0]?.let_in
  await ctx.awake()
  await ctx.settled(desktop, report({ guests: [ANNA, BO] }))
  await platform.db.query("update machines_hubs set let_in = '{}'")
  const [before] = await ctx.rows()
  await ctx.settled(desktop, report({ guests: [ANNA, BO] }))
  assert.deepEqual(await kept(), [BO.id])
  assert.equal((await ctx.rows())[0]?.rev, before?.rev)
})

test('Legan keeps at most 500 marks of people let in on the hub itself, and one who is still listed comes back with the next report', async t => {
  const ctx = await setup(t)
  const { desktop, platform } = ctx
  const kept = async () => (await platform.db.query<{ let_in: string[] }>('select let_in from machines_hubs where machine_id = $1', [desktop.machineId])).rows[0]?.let_in ?? []
  const many = (round: number) => Array.from({ length: 190 }, (_, n) => ({ ...BO, id: `${round}f0c1a52-8f5e-4f5b-9a63-${String(n).padStart(12, '0')}`, name: `Guest ${round}-${n}` }))
  const rounds = [many(4), many(5), many(6)]
  await ctx.awake()
  await ctx.settled(desktop, report({ guests: [BO] }))
  for (const guests of rounds) await ctx.settled(desktop, report({ guests: [BO, ...guests] }))
  assert.deepEqual(await kept(), rounds.flat().slice(-500).map(({ id }) => id))
  await ctx.settled(desktop, report({ guests: [BO, ...many(6)] }))
  assert.deepEqual(await kept(), [...rounds.flat().slice(-499).map(({ id }) => id), BO.id])
})

test('reports that arrive together lose nobody who was let in on the hub itself', async t => {
  const ctx = await setup(t)
  const { desktop, platform } = ctx
  await ctx.awake()
  await Promise.all([[BO], [CLEO], [BO, CLEO], [ANNA]].map((guests, n) => ctx.poll(desktop, { rev: null, state: report({ version: `0.2.${n}`, guests }) })))
  const { rows: [row] } = await platform.db.query<{ let_in: string[] }>('select let_in from machines_hubs where machine_id = $1', [desktop.machineId])
  assert.deepEqual(row?.let_in.toSorted(), [BO.id, CLEO.id])
})

test('a hub that waits hears of a limit at once, and one that arrives while the hub reports is kept', async t => {
  const ctx = await limiting(t, ANNA)
  const { rev } = await ctx.wanted(ctx.desktop)
  const held = await ctx.hold(ctx.desktop, rev, report({ guests: [ANNA] }))
  await ctx.limit(ANNA.id, { limit: DAILY })
  assert.equal((await held.told).hub, (await ctx.wanted(ctx.desktop)).rev)
  await Promise.all([ctx.limit(ANNA.id, { limit: WEEKLY }), ...[1, 2, 3].map(n => ctx.poll(ctx.desktop, { rev: null, state: report({ version: `0.2.${n}`, guests: [ANNA, BEN] }) }))])
  assert.deepEqual((await ctx.waits())?.map(one => one.limit), [WEEKLY])
})

test('a computer that left before its first count came keeps its place in the week', async t => {
  for (const [how, leave] of [
    ['it stopped', ctx => ctx.stop()],
    ['it chose another hub', async ctx => {
      const mini = await ctx.pair(ctx.owner.accountId, 'Mini')
      await ctx.poll(mini, { rev: null, state: report({ address: '100.64.0.11:47820' }) })
      return ctx.press(ctx.laptop, mini)
    }],
    ['it was removed', ctx => ctx.computers.revoke(ctx.owner.accountId, ctx.laptop.machineId)],
  ] as [string, (ctx: Awaited<ReturnType<typeof setup>>) => Promise<unknown>][]) {
    const ctx = await setup(t)
    await ctx.awake()
    const id = await ctx.joined()
    await leave(ctx)
    const day = new Date(ctx.platform.clock.now().getTime()).toISOString().slice(0, 10)
    const totals = [id, `join_${'0'.repeat(26)}`].map(caller => ({ caller, account: 'acc-1', model: 'm', kind: null, fresh: 1, cached: 0, written: 0, output: 1, requests: 1, notCounted: 0 }))
    assert.equal((await ctx.send('POST', '/runner/hub/usage', by(ctx.desktop), { ledger: 'ledger-one', names: { [id]: 'Old name' }, days: [{ day, totals }] })).status, 200)
    const { body } = await ctx.send('GET', `/machines/${ctx.desktop.machineId}/hub/usage?from=${day}`, ctx.owner.headers)
    const { callers } = body as { callers: { id: string; machine: string | null; name: string | null }[] }
    assert.deepEqual(callers.map(({ machine, name }) => [machine, name]).toSorted(), [[ctx.laptop.machineId, 'Laptop'], [null, null]].toSorted(), how)
  }
})

async function waitingFor(t: TestContext, what: 'a removal' | 'a limit' | 'a removal and a limit') {
  const ctx = await limiting(t, ANNA, BEN)
  if (what !== 'a limit') assert.equal((await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${ANNA.id}`, ctx.owner.headers)).status, 204)
  if (what !== 'a removal') assert.equal((await ctx.limit(BEN.id, { limit: DAILY })).status, 204)
  const waitsOn = async (machine: Paired) => {
    const { removed, limits } = await ctx.wanted(machine)
    return { removed, limits }
  }
  const waiting = await waitsOn(ctx.desktop)
  assert.deepEqual([waiting.removed?.length, waiting.limits?.length], [what === 'a limit' ? undefined : 1, what === 'a removal' ? undefined : 1])
  const pairedAgain = async (accountId = ctx.owner.accountId, person = accountId) => {
    const { code } = await ctx.computers.createPairingCode(accountId, person)
    const res = await ctx.send('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: ctx.desktop.token })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    const again = res.body as Paired & { sameAccount: boolean }
    assert.notEqual(again.machineId, ctx.desktop.machineId)
    return again
  }
  const guestsOn = async (machine: Paired) => (await ctx.shown()).find(({ id }) => id === machine.machineId)?.guests?.map(guest => [guest.id, guest.removed, guest.wanted?.limit])
  const shownWaiting = [[ANNA.id, what !== 'a limit', undefined], [BEN.id, false, what === 'a removal' ? undefined : DAILY]]
  return { ...ctx, waiting, waitsOn, pairedAgain, guestsOn, shownWaiting }
}

for (const what of ['a removal', 'a limit', 'a removal and a limit'] as const) {
  test(`${what} that waits for a hub reaches it when its computer is paired again, and ends once the hub has taken it`, async t => {
    const ctx = await waitingFor(t, what)
    const again = await ctx.pairedAgain()
    assert.equal(again.sameAccount, true)
    assert.deepEqual(await ctx.waitsOn(again), ctx.waiting)
    await ctx.poll(again, { rev: null, state: report({ guests: [ANNA, BEN] }) })
    assert.deepEqual(await ctx.waitsOn(again), ctx.waiting)
    const change = ctx.waiting.limits?.[0]?.change
    const ben = change ? { ...BEN, limit: DAILY, change } : BEN
    await ctx.poll(again, { rev: null, state: report({ guests: what === 'a limit' ? [ANNA, ben] : [ben] }) })
    assert.deepEqual(await ctx.waitsOn(again), { removed: undefined, limits: undefined })
  })

  test(`${what} that waits stays when the first report after pairing again names no teammates`, async t => {
    const ctx = await waitingFor(t, what)
    const again = await ctx.pairedAgain()
    for (const state of [null, report()]) {
      await ctx.poll(again, { rev: null, state })
      assert.deepEqual(await ctx.waitsOn(again), ctx.waiting)
    }
  })

  test(`${what} that waits is on the page of the computer paired again, also before its first report`, async t => {
    const ctx = await waitingFor(t, what)
    assert.deepEqual(await ctx.guestsOn(ctx.desktop), ctx.shownWaiting)
    const again = await ctx.pairedAgain()
    assert.deepEqual([await ctx.guestsOn(ctx.desktop), await ctx.guestsOn(again)], [undefined, ctx.shownWaiting])
    await ctx.poll(again, { rev: null, state: report({ guests: [ANNA, BEN] }) })
    assert.deepEqual(await ctx.guestsOn(again), ctx.shownWaiting)
  })
}

test('what waits for a hub reaches it also when the answers to several pairings got lost', async t => {
  const ctx = await waitingFor(t, 'a removal and a limit')
  await ctx.pairedAgain()
  await ctx.pairedAgain()
  assert.deepEqual(await ctx.waitsOn(await ctx.pairedAgain()), ctx.waiting)
})

for (const [who, places] of [['by another account', (own: AccountId, other: AccountId) => [other, other]], ['for another person of the workspace', (own: AccountId, other: AccountId) => [own, other]]] as const) {
  test(`nothing that waits for a hub goes along when its computer is paired ${who}`, async t => {
    const ctx = await waitingFor(t, 'a removal and a limit')
    const other = await testSignIn(ctx.app, ctx.platform)
    const [account, person] = places(ctx.owner.accountId, other.accountId)
    await ctx.platform.db.query("insert into machines_hub_asks (hub_id, agent, account_id, since, work) values ($1, 'claude', $2, now(), '{}')", [ctx.desktop.machineId, ctx.owner.accountId])
    const again = await ctx.pairedAgain(account, person)
    assert.equal(again.sameAccount, false)
    assert.deepEqual((await ctx.platform.db.query('select hub_id from machines_hub_asks')).rows, [{ hub_id: ctx.desktop.machineId }])
    assert.deepEqual(await ctx.waitsOn(again), { removed: undefined, limits: undefined })
    assert.equal(await ctx.guestsOn(again), undefined)
    for (const guests of [undefined, [ANNA, BEN]]) {
      await ctx.poll(again, { rev: null, state: report({ ...(guests && { guests }) }) })
      assert.deepEqual(await ctx.waitsOn(again), { removed: undefined, limits: undefined })
    }
  })
}

test('the server moves what waits to the new mark when the first report after pairing again names the earlier one', async t => {
  const ctx = await waitingFor(t, 'a removal and a limit')
  const again = await ctx.pairedAgain()
  await ctx.poll(again, { rev: null, state: report({ guests: [{ ...ANNA, id: 'guest_anna_new', before: [ANNA.id] }, { ...BEN, id: 'guest_ben_new', before: [BEN.id] }] }) })
  assert.deepEqual(await ctx.waitsOn(again), { removed: ['guest_anna_new'], limits: ctx.waiting.limits?.map(one => ({ ...one, guest: 'guest_ben_new' })) })
})

for (const { whose, removed, limited } of [
  { whose: 'two teammates', removed: 'guest_anna_new', limited: 'guest_ben_new' },
  { whose: 'one teammate who had both marks', removed: 'guest_both_new', limited: 'guest_both_new' },
]) {
  test(`a removal and a limit that wait under earlier marks each reach the current mark once, with the first report after pairing again: ${whose}`, async t => {
    const ctx = await waitingFor(t, 'a removal and a limit')
    const again = await ctx.pairedAgain()
    assert.deepEqual(await ctx.waitsOn(again), ctx.waiting)
    const isOne = removed === limited
    const ben = { ...BEN, id: limited, before: isOne ? [ANNA.id, BEN.id] : [BEN.id] }
    const guests = isOne ? [ben] : [{ ...ANNA, id: removed, before: [ANNA.id] }, ben]
    const moved = { removed: [removed], limits: ctx.waiting.limits?.map(one => ({ ...one, guest: limited })) }
    const onThePage = isOne ? [[limited, true, DAILY]] : [[removed, true, undefined], [limited, false, DAILY]]
    const kept = async () => (await ctx.platform.db.query('select machine_id, removed, limits from machines_hubs where machine_id = any($1)', [[ctx.desktop.machineId, again.machineId]])).rows
    for (let i = 0; i < 2; i++) {
      await ctx.poll(again, { rev: null, state: report({ guests }) })
      assert.deepEqual(await ctx.waitsOn(again), moved)
      assert.deepEqual(await kept(), [{ machine_id: again.machineId, ...moved }])
      assert.equal((await ctx.only()).id, again.machineId)
      assert.deepEqual(await ctx.guestsOn(again), onThePage)
    }
    const change = ctx.waiting.limits![0]!.change
    await ctx.poll(again, { rev: null, state: report({ guests: isOne ? [] : [{ ...ben, limit: DAILY, change }] }) })
    assert.deepEqual(await kept(), [{ machine_id: again.machineId, removed: [], limits: [] }])
    assert.deepEqual(await ctx.guestsOn(again), isOne ? [] : [[limited, false, undefined]])
  })
}

test('a computer paired again is no hub to choose before its first report, and keeps which computer an ended use belonged to', async t => {
  const ctx = await limiting(t, ANNA)
  const id = await ctx.joined()
  assert.equal((await ctx.stop()).status, 204)
  const again = (await ctx.send('POST', '/runner/pair', {}, { code: (await ctx.computers.createPairingCode(ctx.owner.accountId)).code, name: 'Desktop', os: 'Linux', previousToken: ctx.desktop.token })).body as Paired
  await refused(ctx.press(ctx.laptop, again), 'computer_too_old', /Desktop/)
  assert.equal((await ctx.wanted(ctx.laptop)).join, null)
  await ctx.poll(again, { rev: null, state: report({ guests: [ANNA] }) })
  assert.equal((await ctx.press(ctx.laptop, again)).status, 200)
  assert.deepEqual((await ctx.platform.db.query('select ended from machines_hubs where machine_id = $1', [again.machineId])).rows, [{ ended: { [id]: ctx.laptop.machineId } }])
})

async function oneBehindTheOther({ db }: Pick<Platform, 'db'>, first: () => Promise<unknown>, holdsAfter: string, second: () => Promise<unknown>, waitsIn: string) {
  const { tx } = db
  const gate = Promise.withResolvers<void>()
  let isHeld = false
  db.tx = ((fn: (tx: Tx) => Promise<unknown>) => tx.call(db, inner => fn({
    afterCommit: inner.afterCommit,
    query: (async (sql: string, params?: unknown[]) => {
      const result = await inner.query(sql, params)
      if (!isHeld && sql.includes(holdsAfter)) {
        isHeld = true
        await gate.promise
      }
      return result
    }) as typeof inner.query,
  }))) as typeof tx
  const started: Promise<unknown>[] = []
  try {
    started.push(first())
    await until(() => isHeld, 'the first one to hold the computer')
    started.push(second())
    await until(async () => (await db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and position($1 in query) > 0", [waitsIn])).rowCount > 0, 'the other one to wait for it')
  } finally {
    isHeld = true
    gate.resolve()
    await Promise.allSettled(started)
    db.tx = tx
  }
  await Promise.all(started)
}

const PRESS_HOLDS = 'for no key update'

for (const ahead of ['the press', 'the pairing'] as const) {
  test(`a teammate removed while the hub’s computer is paired again stays removed: ${ahead} comes first`, async t => {
    const ctx = await limiting(t, ANNA, BEN)
    const { code } = await ctx.computers.createPairingCode(ctx.owner.accountId)
    const pairHolds = 'where token_hash = $1 for no key update'
    let pressed: Reply | undefined
    let paired: Reply | undefined
    const press = async () => void (pressed = await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${ANNA.id}`, ctx.owner.headers))
    const pair = async () => void (paired = await ctx.send('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: ctx.desktop.token }))
    await (ahead === 'the press' ? oneBehindTheOther(ctx.platform, press, PRESS_HOLDS, pair, 'order by revoked_at is null, id for no key update') : oneBehindTheOther(ctx.platform, pair, pairHolds, press, PRESS_HOLDS))
    assert.deepEqual([pressed?.status, paired?.status], [204, 200])
    assert.deepEqual((await ctx.wanted(paired?.body as Paired)).removed, [ANNA.id])
  })
}

test('a press on the page from before the pairing reaches the computer paired again, for its own person', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  const { code } = await ctx.computers.createPairingCode(ctx.owner.accountId)
  const again = (await ctx.send('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: ctx.desktop.token })).body as Paired
  const path = `/machines/${ctx.desktop.machineId}/hub/guests/${ANNA.id}`
  const other = await testSignIn(ctx.app, ctx.platform)
  assert.equal((await ctx.send('DELETE', path, other.headers)).status, 404)
  assert.equal((await ctx.limit(BEN.id, { limit: DAILY })).status, 204)
  assert.equal((await ctx.send('DELETE', path, ctx.owner.headers)).status, 204)
  const { removed, limits } = await ctx.wanted(again)
  assert.deepEqual([removed, limits?.map(({ guest, limit }) => [guest, limit])], [[ANNA.id], [[BEN.id, DAILY]]])
  await ctx.computers.revoke(ctx.owner.accountId, again.machineId)
  assert.equal((await ctx.send('DELETE', path, ctx.owner.headers)).status, 404)
})

for (const { when, unknown } of [
  { when: 'the hub is off', unknown: async ({ poll, desktop }: Limiting) => { await poll(desktop, { rev: null, state: null }); return desktop } },
  { when: 'a hub that is off is paired again', unknown: async (ctx: Limiting) => { await ctx.joined(); await ctx.poll(ctx.desktop, { rev: null, state: null }); return desktopAgain(ctx) } },
  { when: 'a computer paired again reports before its hub listens', unknown: async (ctx: Limiting) => { const again = await desktopAgain(ctx); await ctx.poll(again, { rev: null, state: null }); return again } },
]) {
  test(`a teammate is said to be removed or limited once that is noted: ${when}`, async t => {
    const ctx = await limiting(t, ANNA, BEN)
    const now = await unknown(ctx)
    const remove = () => ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${ANNA.id}`, ctx.owner.headers)
    for (const { status, code } of [await remove(), await ctx.limit(BEN.id, { limit: DAILY })]) assert.deepEqual([status, code], [503, 'hub_list_unknown'])
    assert.deepEqual(await ctx.wanted(now).then(({ removed, limits }) => [removed, limits]), [undefined, undefined])
    await ctx.poll(now, { rev: null, state: report({ guests: [ANNA, BEN] }) })
    for (let i = 0; i < 2; i++) assert.equal((await remove()).status, 204)
    assert.deepEqual((await ctx.wanted(now)).removed, [ANNA.id])
    await ctx.poll(now, { rev: null, state: null })
    assert.equal((await remove()).status, 204)
  })
}

test('while the hub’s list is unknown, every mark that a report may hold is said to be unknown, and an id that no report may hold is nobody', async t => {
  const ids = ['guest_a', 'guest_-_', `guest_${'a'.repeat(64)}`, randomUUID(), `guest_${'a'.repeat(65)}`, 'guest_', 'guest_é', 'guest_a b', 'Guest_a', randomUUID().slice(1), 'nonsense']
  const ctx = await limiting(t, ...ids.map(id => ({ ...ANNA, id })))
  const taken = (await ctx.only()).guests?.map(({ id }) => id) ?? []
  assert.deepEqual(taken, ids.slice(0, 4))
  await ctx.poll(ctx.desktop, { rev: null, state: null })
  for (const id of ids) {
    const removed = await ctx.send('DELETE', `/machines/${ctx.desktop.machineId}/hub/guests/${encodeURIComponent(id)}`, ctx.owner.headers)
    const limited = await ctx.limit(encodeURIComponent(id), { limit: DAILY })
    assert.deepEqual([removed.status, removed.code, limited.status, limited.code], taken.includes(id) ? [503, 'hub_list_unknown', 503, 'hub_list_unknown'] : [204, undefined, 404, 'hub_guest_gone'], id)
  }
})

test('a press on any earlier entry reaches the computer paired again three times, and a circle of entries ends', async t => {
  const ctx = await limiting(t, ANNA, BEN)
  const entries = [ctx.desktop]
  while (entries.length < 4) {
    const { code } = await ctx.computers.createPairingCode(ctx.owner.accountId)
    const next = (await ctx.send('POST', '/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: entries.at(-1)!.token })).body as Paired
    await ctx.poll(next, { rev: null, state: report({ guests: [ANNA, BEN] }) })
    entries.push(next)
  }
  const [first, second, third, last] = entries.map(({ machineId }) => machineId)
  const point = (from: string | undefined, to: string | undefined) => ctx.platform.db.query('update machines_computers set replaced_by = $2 where id = $1', [from, to])
  await point(first, second)
  await point(second, third)
  const press = (entry: string | undefined, guest: string) => ctx.send('DELETE', `/machines/${entry}/hub/guests/${guest}`, ctx.owner.headers)
  assert.equal((await press(first, ANNA.id)).status, 204)
  assert.equal((await press(third, BEN.id)).status, 204)
  assert.deepEqual((await ctx.wanted(entries[3]!)).removed, [ANNA.id, BEN.id])
  await ctx.computers.revoke(ctx.owner.accountId, last as MachineId)
  await point(third, first)
  assert.equal((await press(first, ANNA.id)).status, 404)
})
