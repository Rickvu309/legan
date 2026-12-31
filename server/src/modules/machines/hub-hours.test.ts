import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { HubHours } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, type MachinesHandle } from './index.ts'

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS
const NOW = new Date('2026-12-29T10:20:00.000Z')

type Sent = { at: string; tokens: number; requests: number }
type Paired = { token: string; machineId: MachineId }

async function setup(t: TestContext, options: TestPlatformOptions = {}) {
  let handle: MachinesHandle | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_platform, use) { handle = use(machines); return {} } }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { hub: { mode: 'on' }, start: NOW, ...options })
  t.after(() => platform.close())
  assert.ok(handle)
  const computers = handle
  const send = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    return { status: res.status, body: await res.json() as unknown }
  }
  const owner = await testSignIn(app, platform)
  const { code } = await computers.createPairingCode(owner.accountId)
  const hub = (await send('POST', '/runner/pair', {}, { code, name: 'Studio', os: 'Linux' })).body as Paired
  const count = (hours: Sent[] | undefined, { ledger = 'ledger-one', day = '2026-12-29' } = {}) =>
    send('POST', '/runner/hub/usage', { authorization: `Bearer ${hub.token}` }, { ledger, days: [{ day, totals: [{ caller: 'by-hand-1', account: 'acc-1', model: 'opus', kind: null, fresh: 1, cached: 0, written: 0, output: 0, requests: 1, notCounted: 0 }] }], ...(hours && { hours }) })
  const read = (zone = 'UTC', headers = owner.headers) => send('GET', `/machines/${hub.machineId}/hub/hours?zone=${encodeURIComponent(zone)}`, headers)
  const hours = async (zone?: string) => (await read(zone)).body as HubHours
  const kept = async () => (await platform.db.query<{ at: Date }>('select at from machines_hub_hours order by at')).rows.map(({ at }) => at.toISOString())
  return { app, platform, computers, owner, hub, count, read, hours, kept }
}

const at = (time: string, tokens = 10, requests = 1): Sent => ({ at: `2026-12-${time}:00.000Z`, tokens, requests })

test('an hour sent twice, or again with a higher or an older number, ends at the right sum, and a new count adds', async t => {
  const ctx = await setup(t)
  const sum = async () => (await ctx.hours()).today
  for (const sent of [at('29T10:00', 10, 1), at('29T10:00', 10, 1), at('29T10:00', 70, 4), at('29T10:00', 10, 1)]) assert.equal((await ctx.count([sent])).status, 200)
  assert.deepEqual(await sum(), [{ at: '2026-12-29T10:00:00.000Z', tokens: 70, requests: 4, jobs: 0 }])
  await ctx.count([at('29T10:00', 5, 1)], { ledger: 'ledger-two' })
  assert.deepEqual(await sum(), [{ at: '2026-12-29T10:00:00.000Z', tokens: 75, requests: 5, jobs: 0 }])
})

test('today and yesterday are the days of the person who looks', async t => {
  const ctx = await setup(t)
  await ctx.count([at('27T17:00', 1), at('28T16:00', 2), at('28T17:00', 4), at('29T10:00', 8)])
  const tokens = async (zone: string) => { const { today, yesterday, notCounted } = await ctx.hours(zone); return [today, yesterday].map(hours => hours.map(one => one.tokens)).concat([[notCounted]]) }
  assert.deepEqual(await tokens('UTC'), [[8], [2, 4], [0]])
  assert.deepEqual(await tokens('Asia/Ho_Chi_Minh'), [[4, 8], [1, 2], [0]])
  for (const zone of ['Nowhere/Land', 'a b', "UTC'"]) assert.equal((await ctx.read(zone)).status, 400, zone)
})

test('the quarters of an hour of the hub fall into the hours on the clock of the person who looks', async t => {
  const ctx = await setup(t)
  await ctx.count([at('28T18:15', 1), at('28T18:30', 2), at('28T19:15', 4), at('28T19:30', 8), at('29T10:00', 16)])
  const bars = async (zone: string) => { const { today, yesterday } = await ctx.hours(zone); return [yesterday, today].map(hours => hours.map(one => [one.at.slice(8, 16), one.tokens])) }
  assert.deepEqual(await bars('Asia/Kolkata'), [[['28T17:30', 1]], [['28T18:30', 6], ['28T19:30', 8], ['29T09:30', 16]]])
  assert.deepEqual(await bars('Asia/Ho_Chi_Minh'), [[], [['28T18:00', 3], ['28T19:00', 12], ['29T10:00', 16]]])
})

test('two days of quarters, one of them with 25 hours, fit into one call', async t => {
  const ctx = await setup(t)
  const quarters = Array.from({ length: 49 * 4 }, (_, i) => ({ at: new Date(NOW.getTime() - 5 * 60_000 - i * HOUR_MS / 4).toISOString(), tokens: 1, requests: 1 }))
  assert.equal((await ctx.count(quarters)).status, 200)
  assert.equal((await ctx.kept()).length, 49 * 4)
})

test('a runner that sends no hours is taken as before, and a wrong hour is refused', async t => {
  const ctx = await setup(t)
  assert.equal((await ctx.count(undefined)).status, 200)
  assert.deepEqual(await ctx.hours(), { today: [], yesterday: [], notCounted: 0, known: false })
  for (const wrong of [[at('29T10:07')], [at('29T10:00', -1)], [at('29T10:00', 0.5)], [at('29T10:00', 1, 0)], [at('29T10:00'), at('29T10:00')], Array.from({ length: 201 }, (_, i) => ({ at: new Date(NOW.getTime() - 5 * 60_000 - i * HOUR_MS / 4).toISOString(), tokens: 1, requests: 1 }))]) assert.equal((await ctx.count(wrong)).status, 400)
  assert.deepEqual(await ctx.kept(), [])
})

test('an empty day is known only when no request of it is missing', async t => {
  const ctx = await setup(t)
  const known = async () => (await ctx.hours()).known
  assert.equal(await known(), true)
  await ctx.count(undefined, { day: '2026-12-20' })
  assert.equal(await known(), true)
  await ctx.count(undefined)
  assert.equal(await known(), false)
  await ctx.count([at('29T10:00')])
  assert.equal(await known(), true)
})

test('hours older than 8 days are not taken, and those kept are deleted then', async t => {
  const jobs: { ms: number; job: () => unknown; atOnce: boolean | undefined }[] = []
  const ctx = await setup(t, { every: (ms, job, options) => void jobs.push({ ms, job, atOnce: options?.atOnce }) })
  const [tidy, ...more] = jobs.filter(({ ms, atOnce }) => ms === HOUR_MS && atOnce)
  assert.ok(tidy && !more.length)
  await ctx.count([at('21T10:00'), at('21T11:00'), at('29T10:00'), { ...at('29T10:00'), at: '2027-01-02T10:00:00.000Z' }])
  assert.deepEqual(await ctx.kept(), ['2026-12-21T11:00:00.000Z', '2026-12-29T10:00:00.000Z'])
  await tidy.job()
  assert.equal((await ctx.kept()).length, 2)
  ctx.platform.clock.advance(HOUR_MS)
  await tidy.job()
  assert.deepEqual(await ctx.kept(), ['2026-12-29T10:00:00.000Z'])
  ctx.platform.clock.advance(8 * DAY_MS)
  await tidy.job()
  assert.deepEqual(await ctx.kept(), [])
})

test('only the owner reads the hours, only where hubs are open, and a removed computer keeps none', async t => {
  const ctx = await setup(t)
  await ctx.count([at('29T10:00')])
  assert.equal((await ctx.read('UTC', {})).status, 401)
  assert.equal((await ctx.read('UTC', (await testSignIn(ctx.app, ctx.platform)).headers)).status, 404)
  Object.assign(ctx.platform.config.hub, { mode: 'off' })
  assert.deepEqual((await ctx.read()).body, { error: { code: 'hub_closed', message: ((await ctx.read()).body as { error: { message: string } }).error.message } })
  Object.assign(ctx.platform.config.hub, { mode: 'on' })
  assert.equal(await ctx.computers.revoke(ctx.owner.accountId, ctx.hub.machineId), true)
  assert.deepEqual([(await ctx.read()).status, await ctx.kept()], [404, []])
})
