import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { OnStretch, OnTimes, Silence } from '../../../../shared/index.ts'
import { newId, startModules, type AccountId, type MachineId, type Module } from '../../platform/index.ts'
import { countAccount, eraseAccount, NO_MIGRATIONS, testApp, testPlatform, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const EVERY = 25 * SECOND
const HUB = { rev: null, state: { address: '100.64.0.9:47820', version: null, accounts: [], callers: [] } }
const NO_HUB = { rev: null, state: null }

type Paired = { token: string; machineId: MachineId }
type Told = { hub?: object; silence?: unknown }

async function server(t: TestContext, options: TestPlatformOptions = {}) {
  let handle: MachinesHandle | undefined
  const jobs: Array<() => unknown> = []
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { hub: { mode: 'on' }, every: (ms, job) => void (ms === DAY && jobs.push(job)), ...options })
  t.after(() => platform.close())
  assert.ok(handle)
  const computers = handle
  setPollHold(platform, 0)
  const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
    app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const pair = async (accountId: AccountId, name = 'Desktop', previousToken?: string) => {
    const { code } = await computers.createPairingCode(accountId)
    const res = await call('POST', '/runner/pair', {}, { code, name, os: 'Linux', previousToken })
    assert.equal(res.status, 200)
    return (await res.json()) as Paired
  }
  const poll = async ({ token }: Paired, told: Told = {}) => {
    const res = await call('POST', '/runner/poll', { authorization: `Bearer ${token}` }, { agents: [], running: [], ...told })
    assert.equal(res.status, 200)
    await res.text()
  }
  const stays = async (machine: Paired, ms: number, told: Told = {}) => {
    for (let left = ms; left > 0; left -= EVERY) {
      platform.clock.advance(Math.min(left, EVERY))
      await poll(machine, told)
    }
  }
  const now = () => platform.clock.now().toISOString()
  const read = async ({ machineId }: Paired, headers: Record<string, string>) => {
    const res = await call('GET', `/machines/${machineId}/on-times`, headers)
    return { status: res.status, body: (await res.json()) as OnTimes }
  }
  return { app, platform, call, pair, poll, stays, now, read, daily: () => Promise.all(jobs.map(job => job())) }
}

async function setup(t: TestContext) {
  const s = await server(t)
  const owner = await testSignIn(s.app, s.platform)
  const desktop = await s.pair(owner.accountId)
  const times = async (machine = desktop, on = s) => (await on.read(machine, owner.headers)).body
  const restart = async (ms: number) => server(t, { database: s.platform.database, start: new Date(s.platform.clock.now().getTime() + ms) })
  return { ...s, owner, desktop, times, restart }
}

const reasons = (stretches: OnStretch[]) => stretches.map(({ ended }) => ended)
const silence = (why: Silence, agoMs: number) => ({ silence: { why, agoMs } })

for (const [why, away] of [['asleep', 8 * HOUR], ['restarted', 2 * MINUTE], ['not_running', 3 * HOUR], ['no_internet', 20 * MINUTE]] as const) {
  test(`a computer that says ${why} ends its stretch at its last report and starts the next one when it is back`, async t => {
    const s = await setup(t)
    await s.poll(s.desktop)
    const from = s.now()
    await s.stays(s.desktop, HOUR)
    const last = s.now()
    s.platform.clock.advance(away)
    await s.poll(s.desktop, silence(why, away))
    assert.deepEqual(await s.times(), { since: from, computer: [{ from, to: last, ended: why }, { from: s.now(), to: null, ended: null }], hub: [] })
  })
}

test('a computer that gives no reason, or one this server does not know, is only not heard', async t => {
  const s = await setup(t)
  await s.poll(s.desktop)
  for (const told of [{}, { silence: { why: 'moved', agoMs: 1 } }, { silence: 'asleep' }, { silence: { why: 'asleep', agoMs: -1 } }]) {
    s.platform.clock.advance(HOUR)
    await s.poll(s.desktop, told)
  }
  assert.deepEqual(reasons((await s.times()).computer), ['not_heard', 'not_heard', 'not_heard', 'not_heard', null])
})

test('a silence counts from the 45 seconds after which a computer is off', async t => {
  const s = await setup(t)
  await s.poll(s.desktop, { hub: HUB })
  s.platform.clock.advance(45 * SECOND - 1)
  await s.poll(s.desktop, { hub: HUB, ...silence('asleep', 45 * SECOND) })
  const { computer, hub } = await s.times()
  assert.deepEqual([reasons(computer), reasons(hub)], [[null], [null]])
  s.platform.clock.advance(45 * SECOND)
  await s.poll(s.desktop, { hub: HUB })
  assert.deepEqual(reasons((await s.times()).computer), ['not_heard', null])
})

test('a computer that is silent now is off since its last report', async t => {
  const s = await setup(t)
  await s.poll(s.desktop, { hub: HUB })
  const from = s.now()
  s.platform.clock.advance(45 * SECOND)
  const off = [{ from, to: from, ended: 'not_heard' }]
  assert.deepEqual(await s.times(), { since: from, computer: off, hub: off })
})

test('the same reason twice changes nothing, and a late one changes only the gap it names', async t => {
  const s = await setup(t)
  await s.poll(s.desktop, { hub: HUB })
  s.platform.clock.advance(HOUR)
  await s.poll(s.desktop, { hub: HUB })
  await s.stays(s.desktop, HOUR)
  s.platform.clock.advance(HOUR)
  await s.poll(s.desktop, { hub: HUB })
  s.platform.clock.advance(20 * SECOND)
  await s.poll(s.desktop, silence('asleep', HOUR + 20 * SECOND))
  const told = await s.times()
  assert.deepEqual([reasons(told.computer), reasons(told.hub)], [['not_heard', 'asleep', null], ['not_heard', 'asleep', null]])
  s.platform.clock.advance(20 * SECOND)
  await s.poll(s.desktop, silence('asleep', HOUR + 40 * SECOND))
  await s.poll(s.desktop, silence('no_internet', HOUR + 40 * SECOND))
  assert.deepEqual(await s.times(), told)
})

test('an idle computer that is a hub writes nothing for an hour, and each of its polls reads once', async t => {
  const s = await setup(t)
  await s.platform.db.query('create table written (at int)')
  await s.platform.db.query("create function note() returns trigger language plpgsql as 'begin insert into written values (1); return null; end'")
  await s.platform.db.query('create trigger noted after insert or update or delete on machines_on_times for each row execute function note()')
  const written = async () => (await s.platform.db.query('select 1 from written')).rowCount
  await s.poll(s.desktop, { hub: HUB })
  assert.equal(await written(), 2)
  await s.stays(s.desktop, HOUR, { hub: HUB })
  assert.equal(await written(), 2)
  const { tx: real } = s.platform.db
  const asked: string[] = []
  s.platform.db.tx = fn => real(tx => fn({ ...tx, query: (sql, params) => (asked.push(sql), tx.query(sql, params)) }))
  await s.poll(s.desktop, { hub: HUB }).finally(() => (s.platform.db.tx = real))
  assert.equal(asked.filter(sql => /machines_on_times/.test(sql)).length, 1)
})

test('a server that was away draws no gap, also when it was away for longer than 45 seconds', async t => {
  const s = await setup(t)
  const laptop = await s.pair(s.owner.accountId, 'Laptop')
  const asleep = await s.pair(s.owner.accountId, 'Mini')
  await s.poll(asleep)
  await s.stays(s.desktop, 10 * MINUTE, { hub: HUB })
  s.platform.clock.advance(5 * SECOND)
  await s.poll(laptop)
  const late = await s.pair(s.owner.accountId, 'Studio')
  await s.poll(late)
  const before = [await s.times(), await s.times(laptop)]

  const next = await s.restart(10 * MINUTE)
  assert.deepEqual([await s.times(s.desktop, next), await s.times(laptop, next)], before)
  assert.deepEqual(reasons((await s.times(asleep, next)).computer), ['not_heard'])
  next.platform.clock.advance(30 * SECOND)
  await next.poll(laptop)
  await next.poll(asleep)
  next.platform.clock.advance(30 * SECOND)
  await next.poll(s.desktop, { hub: HUB, ...silence('no_internet', 11 * MINUTE) })
  await next.poll(laptop)
  assert.deepEqual([await s.times(s.desktop, next), await s.times(laptop, next)], before)
  assert.deepEqual(reasons((await s.times(asleep, next)).computer), ['not_heard', null])

  next.platform.clock.advance(30 * SECOND)
  await next.poll(late)
  assert.deepEqual(reasons((await s.times(late, next)).computer), ['not_heard', null])
})

test('a computer that slept while the server was away says so', async t => {
  const s = await setup(t)
  await s.poll(s.desktop)
  const next = await s.restart(10 * MINUTE)
  await next.poll(s.desktop, silence('asleep', 10 * MINUTE))
  assert.deepEqual(reasons((await s.times(s.desktop, next)).computer), ['asleep', null])
})

test('a hub has its own stretches: turned off it ends while the computer goes on, and back within 45 seconds it had no break', async t => {
  const s = await setup(t)
  await s.poll(s.desktop, { hub: NO_HUB })
  const from = s.now()
  await s.stays(s.desktop, MINUTE, { hub: NO_HUB })
  await s.poll(s.desktop, { hub: HUB })
  const on = s.now()
  await s.stays(s.desktop, HOUR, { hub: HUB })
  await s.poll(s.desktop, { hub: NO_HUB })
  s.platform.clock.advance(20 * SECOND)
  await s.poll(s.desktop, { hub: HUB })
  assert.deepEqual((await s.times()).hub, [{ from: on, to: null, ended: null }])
  await s.poll(s.desktop, { hub: NO_HUB })
  const off = s.now()
  await s.stays(s.desktop, MINUTE, { hub: NO_HUB })
  await s.poll(s.desktop, { hub: HUB })
  assert.deepEqual(await s.times(), { since: from, computer: [{ from, to: null, ended: null }], hub: [{ from: on, to: off, ended: 'not_running' }, { from: s.now(), to: null, ended: null }] })
})

const SET_ON = { ...NO_HUB, on: true }
const SET_OFF = { ...NO_HUB, on: false }
const ENDINGS: Array<[string, object[], Silence]> = [
  ['stopped by itself', [SET_ON], 'stopped'],
  ['was turned off', [SET_OFF], 'turned_off'],
  ['was turned off while it finished its last answers', [{ ...HUB, on: false }, SET_OFF], 'turned_off'],
  ['was turned off and is just being turned on again', [{ ...HUB, on: false }, SET_ON], 'turned_off'],
  ['stopped by itself and was turned off later', [SET_ON, SET_OFF], 'stopped'],
  ['says nothing about its setting', [NO_HUB], 'not_running'],
  ['says something unreadable about its setting', [{ ...NO_HUB, on: 'perhaps' }], 'not_running'],
]
for (const [what, reports, ended] of ENDINGS) test(`a hub that ${what} while its computer is on ended as ${ended}`, async t => {
  const s = await setup(t)
  await s.poll(s.desktop, { hub: { ...HUB, on: true } })
  for (const hub of reports) await s.stays(s.desktop, MINUTE, { hub })
  assert.deepEqual(reasons((await s.times()).hub), [ended])
})

for (const [name, late] of [['', false], [', also when the reason comes late', true]] as const) {
  test(`a hub that is off when its computer can reach Legan again was not on in between${name}`, async t => {
    const s = await setup(t)
    await s.poll(s.desktop, { hub: HUB })
    for (const hub of [HUB, NO_HUB]) {
      s.platform.clock.advance(HOUR)
      const said = silence('no_internet', HOUR + 10 * SECOND)
      await s.poll(s.desktop, { hub, ...(!late && said) })
      if (!late) continue
      s.platform.clock.advance(5 * SECOND)
      await s.poll(s.desktop, { hub, ...said })
    }
    await s.stays(s.desktop, HOUR, { hub: NO_HUB })
    await s.poll(s.desktop, { hub: HUB })
    const { computer, hub } = await s.times()
    assert.deepEqual([reasons(computer), reasons(hub)], [['no_internet', 'no_internet', null], ['no_internet', 'not_running', null]])
  })
}

test('a hub that was switched off while the server was away ends at its last report', async t => {
  const s = await setup(t)
  await s.poll(s.desktop, { hub: HUB })
  const last = s.now()
  const next = await s.restart(10 * MINUTE)
  await next.poll(s.desktop, { hub: NO_HUB, ...silence('no_internet', 10 * MINUTE) })
  const { computer, hub } = await s.times(s.desktop, next)
  assert.deepEqual([reasons(computer), hub], [[null], [{ from: last, to: last, ended: 'not_running' }]])
})

test('the computer that was heard last also counts when it is the first one back after a restart', async t => {
  const s = await setup(t)
  const asleep = await s.pair(s.owner.accountId, 'Mini')
  await s.poll(asleep)
  await s.stays(s.desktop, 2 * MINUTE)
  const next = await s.restart(MINUTE)
  await next.poll(s.desktop)
  await next.poll(asleep)
  assert.deepEqual([reasons((await s.times(s.desktop, next)).computer), reasons((await s.times(asleep, next)).computer)], [[null], ['not_heard', null]])
})

test('a failed look at who was heard last fails one report, and the next one looks again', async t => {
  const s = await setup(t)
  await s.poll(s.desktop)
  const next = await s.restart(MINUTE)
  const { tx: real } = next.platform.db
  next.platform.db.tx = fn => real(tx => fn({ ...tx, query: (sql, params) => (/select max\(last_seen_at\)/.test(sql) ? Promise.reject(new Error('The database is away.')) : tx.query(sql, params)) }))
  const poll = () => next.call('POST', '/runner/poll', { authorization: `Bearer ${s.desktop.token}` }, { agents: [], running: [] })
  assert.equal((await poll()).status, 500)
  next.platform.db.tx = real
  assert.equal((await poll()).status, 200)
  assert.deepEqual(reasons((await s.times(s.desktop, next)).computer), [null])
})

test('a computer that is paired again keeps its history, and a quick pairing makes no gap', async t => {
  const s = await setup(t)
  await s.stays(s.desktop, HOUR, { hub: HUB })
  const before = await s.times()
  s.platform.clock.advance(20 * SECOND)
  const again = await s.pair(s.owner.accountId, 'Desktop', s.desktop.token)
  assert.deepEqual(await s.times(again), before)
  await s.poll(again, { hub: HUB })
  assert.deepEqual(await s.times(again), before)
  assert.equal((await s.read(s.desktop, s.owner.headers)).status, 404)

  s.platform.clock.advance(HOUR)
  const later = await s.pair(s.owner.accountId, 'Desktop', again.token)
  await s.poll(later)
  assert.deepEqual(reasons((await s.times(later)).computer), ['not_heard', null])
})

test('a computer that was removed and paired again has its history back, and another account gets none of it', async t => {
  const s = await setup(t)
  await s.stays(s.desktop, HOUR)
  const { since } = await s.times()
  assert.equal((await s.call('DELETE', `/machines/${s.desktop.machineId}`, s.owner.headers)).status, 204)
  assert.equal((await s.read(s.desktop, s.owner.headers)).status, 404)
  s.platform.clock.advance(HOUR)
  const again = await s.pair(s.owner.accountId, 'Desktop', s.desktop.token)
  await s.poll(again)
  const back = await s.times(again)
  assert.deepEqual([back.since, reasons(back.computer)], [since, ['not_heard', null]])

  const other = await testSignIn(s.app, s.platform, 'other@example.com')
  const theirs = await s.pair(other.accountId, 'Desktop', again.token)
  await s.poll(theirs)
  assert.deepEqual((await s.read(theirs, other.headers)).body, { since: s.now(), computer: [{ from: s.now(), to: null, ended: null }], hub: [] })
})

test('a new entry that turns out to be an earlier computer takes over its history, without an overlap', async t => {
  const s = await setup(t)
  await s.stays(s.desktop, HOUR, { hub: HUB })
  const last = s.now()
  const { since } = await s.times()
  s.platform.clock.advance(20 * SECOND)
  const again = await s.pair(s.owner.accountId)
  await s.poll(again)
  const back = s.now()
  s.platform.clock.advance(10 * SECOND)
  await s.poll(s.desktop, { hub: HUB })
  await s.stays(again, 2 * MINUTE)
  assert.equal((await s.call('POST', `/machines/${again.machineId}/same`, s.owner.headers, { earlier: s.desktop.machineId, same: true })).status, 204)
  const { computer, hub } = await s.times(again)
  assert.deepEqual(computer, [{ from: since, to: back, ended: 'not_heard' }, { from: back, to: null, ended: null }])
  assert.deepEqual(hub, [{ from: since, to: back, ended: 'not_heard' }])
  assert.ok(last < back)
})

test('an earlier entry that reports again after a break is taken over up to the first report of the new one', async t => {
  const s = await setup(t)
  await s.poll(s.desktop)
  const from = s.now()
  s.platform.clock.advance(HOUR)
  const again = await s.pair(s.owner.accountId)
  await s.poll(again)
  const back = s.now()
  s.platform.clock.advance(10 * SECOND)
  await s.poll(s.desktop)
  await s.stays(again, 2 * MINUTE)
  assert.equal((await s.call('POST', `/machines/${again.machineId}/same`, s.owner.headers, { earlier: s.desktop.machineId, same: true })).status, 204)
  assert.deepEqual((await s.times(again)).computer, [{ from, to: from, ended: 'not_heard' }, { from: back, to: null, ended: null }])
})

test('only the owner of a computer reads when it was on', async t => {
  const s = await setup(t)
  await s.poll(s.desktop)
  const other = await testSignIn(s.app, s.platform, 'other@example.com')
  assert.equal((await s.read(s.desktop, other.headers)).status, 404)
  assert.equal((await s.read(s.desktop, {})).status, 401)
  assert.equal((await s.read({ token: '', machineId: 'nothing' as MachineId }, s.owner.headers)).status, 404)
  await s.platform.db.query('update machines_computers set owner_id = $1', [newId('acct')])
  assert.equal((await s.read(s.desktop, s.owner.headers)).status, 404)
})

test('each day the stretches that ended more than 90 days ago go, and one that still runs stays', async t => {
  const s = await setup(t)
  const [mini, removed] = [await s.pair(s.owner.accountId, 'Mini'), await s.pair(s.owner.accountId, 'Studio')]
  await s.poll(mini)
  await s.poll(removed)
  await s.call('DELETE', `/machines/${removed.machineId}`, s.owner.headers)
  await s.poll(s.desktop)
  s.platform.clock.advance(HOUR)
  await s.poll(s.desktop)
  const from = s.now()
  const kept = async () => (await s.platform.db.query('select 1 from machines_on_times')).rowCount
  s.platform.clock.advance(90 * DAY - HOUR)
  await s.platform.db.query('update machines_computers set last_seen_at = $2 where id = $1', [s.desktop.machineId, s.platform.clock.now()])
  await s.daily()
  assert.equal(await kept(), 4)
  s.platform.clock.advance(1)
  await s.daily()
  assert.equal(await kept(), 1)
  assert.deepEqual((await s.platform.db.query('select started_at, ended_at from machines_on_times')).rows, [{ started_at: new Date(from), ended_at: null }])
})

test('the history goes with the account, and nobody else loses theirs', async t => {
  const s = await setup(t)
  await s.poll(s.desktop, { hub: HUB })
  const other = await testSignIn(s.app, s.platform, 'other@example.com')
  await s.poll(await s.pair(other.accountId))
  const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
  t.after(() => own.close())
  const handles = startModules([identity, workspace, machines], own)
  assert.equal((await countAccount(own, handles, s.owner.accountId)).rows['machines_on_times'], 2)
  await eraseAccount(own, handles, s.owner.accountId, { settleMs: 0, stopMs: 0 })
  assert.deepEqual((await s.platform.db.query('select account_id from machines_on_times')).rows, [{ account_id: other.accountId }])
})
