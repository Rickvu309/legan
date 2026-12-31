import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { NetworkFacts, StaysOn, StaysOnFacts, StaysOnLine } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'
import { readableStaysOn, staysOn } from './stays-on.ts'

const NOW = new Date('2026-12-30T12:00:00.000Z')
const YES: StaysOnLine = { state: 'yes', why: null, fix: null }
const FACTS: StaysOnFacts = { sleep: { state: 'no', why: 'idle', fix: 'keep_awake' }, restart: YES, power: YES, battery: false }
const NETWORK: NetworkFacts = { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: false }
const KNOWN = { version: LATEST_RUNNER_VERSION, lastSeenAt: NOW, facts: FACTS, network: NETWORK, sleptAt: null }
const brief = ({ state, why, fix }: StaysOnLine) => [state, why, fix].filter(Boolean).join(' ')

const said = (network: Partial<NetworkFacts> | null) => {
  const { signIn, signInEndsAt } = staysOn({ ...KNOWN, network: network && { ...NETWORK, ...network } }, NOW)
  return [brief(signIn), signInEndsAt]
}
const all = (version: string | null, lastSeenAt = NOW) => {
  const { sleep, restart, power, signIn, battery } = staysOn({ ...KNOWN, version, lastSeenAt, facts: null, network: null }, NOW)
  return [...new Set([sleep, restart, power, signIn].map(brief)), battery]
}

test('the Tailscale sign-in is fine only when Tailscale works and the sign-in has no end', () => {
  const [later, earlier] = ['2027-06-10T08:00:00.000Z', '2026-12-29T08:00:00.000Z']
  assert.deepEqual(said({}), ['yes', null])
  assert.deepEqual(said({ keyExpiresAt: later }), ['no sign_in_ends keep_signed_in', later])
  assert.deepEqual(said({ keyExpiresAt: earlier, tailscale: 'signed_out' }), ['no sign_in_ended', earlier])
  assert.deepEqual(said({ keyExpiresAt: later, tailscale: 'signed_out' }), ['no signed_out', null])
  for (const tailscale of ['missing', 'stopped', 'needs_approval'] as const) assert.deepEqual(said({ tailscale }), ['unknown tailscale_off', null])
  assert.deepEqual(said({ tailscale: 'unreadable' }), ['unknown unreadable', null])
  assert.deepEqual(said(null), ['unknown not_reported', null])
})

test('a computer that has said nothing is not known, and a Legan that is too old is the reason when it is', () => {
  assert.deepEqual(all(LATEST_RUNNER_VERSION), ['unknown not_reported', null])
  assert.deepEqual(all('0.2.50'), ['unknown too_old', null])
  assert.deepEqual(all(LATEST_RUNNER_VERSION, new Date(NOW.getTime() - 60_000)), ['unknown offline', null])
})

test('an offline computer keeps its settings, and nobody knows its power now', () => {
  const { sleep, restart, power, battery } = staysOn({ ...KNOWN, lastSeenAt: new Date(NOW.getTime() - 60_000) }, NOW)
  assert.deepEqual([sleep, restart, brief(power), battery], [FACTS.sleep, YES, 'unknown offline', false])
  const kept = (more: object) => staysOn({ ...KNOWN, facts: { ...FACTS, sleep: { state: 'yes', why: 'kept_by_hub', fix: null } }, ...more }, NOW).sleep
  assert.deepEqual([kept({}), kept({ lastSeenAt: new Date(NOW.getTime() - 60_000) })].map(brief), ['yes kept_by_hub', 'unknown offline'])
})

test('a sleep that happened is told beside the settings, and only a new enough Legan can change them', () => {
  const sleptAt = new Date('2026-12-28T02:00:00.000Z')
  const slept = (sleep: StaysOnLine) => staysOn({ ...KNOWN, facts: { ...FACTS, sleep }, sleptAt }, NOW)
  assert.deepEqual([brief(slept(YES).sleep), slept(YES).sleptAt], ['yes', sleptAt.toISOString()])
  assert.equal(brief(slept(FACTS.sleep).sleep), 'no idle keep_awake')
  assert.equal(brief(slept({ state: 'yes', why: 'kept_by_hub', fix: null }).sleep), 'yes kept_by_hub')
  assert.deepEqual(['0.2.238', '0.2.237', null].map(version => staysOn({ ...KNOWN, version }, NOW).changes), [true, false, false])
})

test('a report that can’t be read is never a yes, and one odd line costs only itself', () => {
  for (const odd of [undefined, null, 'yes', 7, []]) assert.equal(readableStaysOn(odd), null)
  assert.deepEqual(readableStaysOn(FACTS), FACTS)
  const read = readableStaysOn({ ...FACTS, sleep: { state: 'fine' }, power: { state: 'no', why: 'aliens', fix: 'rm -rf' }, restart: { state: 'yes', why: 'idle', fix: 'keep_awake' }, battery: 'big', name: 'kestrel' })
  assert.equal(brief(readableStaysOn({ ...FACTS, sleep: { state: 'yes', why: 'kept_by_hub', fix: 'keep_awake' } })!.sleep), 'yes kept_by_hub')
  assert.equal(brief(readableStaysOn({ ...FACTS, sleep: { state: 'yes', why: 'own_desktop', fix: null } })!.sleep), 'yes own_desktop stop_sleep')
  assert.deepEqual(read, { sleep: { state: 'unknown', why: 'unreadable', fix: null }, power: { state: 'no', why: 'unreadable', fix: null }, restart: YES, battery: null })
})

async function setup(t: TestContext, options: TestPlatformOptions = { hub: { mode: 'on' } }) {
  let handle: MachinesHandle | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_platform, use) { handle = use(machines); return {} } }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const own = handle
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform)
  const pair = async (name: string) => {
    const { code } = await own.createPairingCode(person.accountId)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name, os: 'Ubuntu 24.04' }) })
    return (await res.json()) as { token: string; machineId: MachineId }
  }
  const poll = async (machine: { token: string }, more: object) => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${machine.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agents: [], running: [], version: LATEST_RUNNER_VERSION, network: NETWORK, ...more }) })
    assert.equal(res.status, 200, await res.text())
  }
  const read = (machineId: string, headers = person.headers) => app.request(`/api/machines/${machineId}/stays-on`, { headers })
  const rows = async () => (await platform.db.query<{ machine_id: string; saved: string }>('select machine_id, xmin::text as saved from machines_stays_on')).rows
  return { app, platform, handle: own, person, pair, poll, read, rows }
}

test('the owner reads what the computer said last, the same answer is kept once, and a removed computer leaves nothing', async t => {
  const ctx = await setup(t)
  const desktop = await ctx.pair('Desktop')
  await ctx.poll(desktop, {})
  assert.equal(brief(((await (await ctx.read(desktop.machineId)).json()) as StaysOn).sleep), 'unknown not_reported')
  await ctx.poll(desktop, { staysOn: FACTS })
  const [first] = await ctx.rows()
  await ctx.poll(desktop, { staysOn: FACTS })
  assert.deepEqual(await ctx.rows(), [first])
  const res = await ctx.read(desktop.machineId)
  assert.deepEqual([res.status, res.headers.get('cache-control'), await res.json()], [200, 'no-store', { ...FACTS, signIn: YES, signInEndsAt: null, sleptAt: null, changes: true }])
  await ctx.poll(desktop, { staysOn: { ...FACTS, sleep: YES } })
  assert.deepEqual(((await (await ctx.read(desktop.machineId)).json()) as StaysOn).sleep, YES)
  const stranger = await testSignIn(ctx.app, ctx.platform)
  assert.equal((await ctx.read(desktop.machineId, stranger.headers)).status, 404)
  await ctx.handle.revoke(ctx.person.accountId, desktop.machineId)
  assert.deepEqual([await ctx.rows(), (await ctx.read(desktop.machineId)).status], [[], 404])
})

test('a computer that no longer says it, or went back to an older Legan, is not known', async t => {
  const ctx = await setup(t)
  const desktop = await ctx.pair('Desktop')
  const sleep = async () => brief(((await (await ctx.read(desktop.machineId)).json()) as StaysOn).sleep)
  for (const [more, expected] of [[{}, 'unknown not_reported'], [{ staysOn: 'odd' }, 'unknown not_reported'], [{ version: '0.2.50' }, 'unknown too_old']] as const) {
    await ctx.poll(desktop, { staysOn: { ...FACTS, sleep: YES } })
    assert.equal(await sleep(), 'yes')
    await ctx.poll(desktop, more)
    assert.deepEqual([await sleep(), await ctx.rows()], [expected, []])
  }
})

test('a sleep counts for seven days after the computer woke, and other silences don’t', async t => {
  const ctx = await setup(t)
  const desktop = await ctx.pair('Desktop')
  await ctx.poll(desktop, { staysOn: { ...FACTS, sleep: YES } })
  const now = ctx.platform.clock.now().getTime()
  const at = (hours: number) => new Date(now - hours * 60 * 60_000)
  const times = async (...rows: [kind: string, from: number, to: number, ended: string][]) => {
    await ctx.platform.db.query('delete from machines_on_times where ended_at is not null')
    for (const [kind, from, to, ended] of rows) await ctx.platform.db.query('insert into machines_on_times (machine_id, account_id, kind, started_at, ended_at, ended) values ($1, $2, $3, $4, $5, $6)', [desktop.machineId, ctx.person.accountId, kind, at(from), at(to), ended])
    const { sleep, sleptAt } = (await (await ctx.read(desktop.machineId)).json()) as StaysOn
    assert.equal(sleep.state, 'yes')
    return sleptAt
  }
  assert.deepEqual(await times(['computer', 60, 50, 'asleep'], ['computer', 40, 30, 'asleep'], ['computer', 20, 10, 'restarted']), at(30).toISOString())
  assert.deepEqual(await times(['computer', 300, 200, 'asleep'], ['computer', 167, 10, 'not_heard']), at(200).toISOString())
  assert.equal(await times(['computer', 300, 200, 'asleep'], ['computer', 169, 10, 'not_heard']), null)
  assert.deepEqual([await times(['computer', 60, 50, 'asleep'], ['computer', 49.9, 10, 'not_heard']), await times(['computer', 60, 50, 'asleep'], ['computer', 49.8, 10, 'not_heard'])], [null, at(50).toISOString()])
  assert.deepEqual(await times(['computer', 60, 50, 'restarted'], ['computer', 40, 30, 'no_internet'], ['hub', 60, 50, 'asleep']), null)
})

test('where hubs aren’t open, nothing is kept and nothing is shown', async t => {
  const ctx = await setup(t, {})
  const desktop = await ctx.pair('Desktop')
  await ctx.poll(desktop, { staysOn: FACTS })
  assert.deepEqual([await ctx.rows(), (await ctx.read(desktop.machineId)).status], [[], 403])
})
