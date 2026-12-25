import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { NetworkFacts, OtherComputers, OtherReason } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'
import { reachOf, readableNetwork, type Side } from './network.ts'

const NOW = new Date('2026-12-25T12:00:00.000Z')
const after = (days: number, from = NOW) => new Date(from.getTime() + days * 24 * 60 * 60_000).toISOString()
const [MARK, OTHER_MARK] = ['a'.repeat(64), 'b'.repeat(64)]

const facts = (over: Partial<NetworkFacts> = {}): NetworkFacts => ({ tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: MARK, sharing: true, ...over })
const side = (name: string, over: Partial<Side> = {}): Side => ({ name, os: 'macOS 16.2', lastSeenAt: NOW, paused: false, version: LATEST_RUNNER_VERSION, address: true, accounts: true, facts: facts(), ...over })

type Case = [what: string, own: Partial<Side>, other: Partial<Side>, reason: OtherReason | null, on: 'this' | 'other' | 'both' | null, text: RegExp]

const eachSide = (what: string, change: Partial<Side>, reason: OtherReason, says: (name: string) => RegExp): Case[] => [
  [`${what} here`, change, {}, reason, 'this', says('Laptop')],
  [`${what} there`, {}, change, reason, 'other', says('Desktop')],
]

const CASES: Case[] = [
  ['nothing in the way', {}, {}, null, null, /^Laptop can use the accounts on Desktop, as far as Legan knows\.$/],
  ...eachSide('Windows', { os: 'Windows 11' }, 'windows', name => new RegExp(`^${name} runs Windows`)),
  ...eachSide('offline', { lastSeenAt: new Date(NOW.getTime() - 60_000) }, 'offline', name => new RegExp(`^${name} is offline`)),
  ...eachSide('never connected', { lastSeenAt: null }, 'offline', name => new RegExp(`^${name} is offline`)),
  ...eachSide('paused', { paused: true }, 'paused', name => new RegExp(`^${name} is paused`)),
  ...eachSide('an older Legan', { version: '0.2.50', facts: null }, 'runner_outdated', name => new RegExp(`^Legan on ${name} is too old`)),
  ...eachSide('a Legan without a version', { version: null, facts: null }, 'runner_outdated', name => new RegExp(`^Legan on ${name} is too old`)),
  ...eachSide('nothing reported yet', { facts: null }, 'not_reported', name => new RegExp(`^${name} hasn’t said yet`)),
  ...eachSide('no Tailscale', { facts: facts({ tailscale: 'missing' }) }, 'tailscale_missing', name => new RegExp(`find Tailscale on ${name}`)),
  ...eachSide('Tailscale stopped', { facts: facts({ tailscale: 'stopped' }) }, 'tailscale_stopped', name => new RegExp(`isn’t running on ${name}`)),
  ...eachSide('Tailscale signed out', { facts: facts({ tailscale: 'signed_out', keyExpiresAt: after(3) }) }, 'tailscale_signed_out', name => new RegExp(`signed out on ${name}`)),
  ...eachSide('Tailscale waiting for approval', { facts: facts({ tailscale: 'needs_approval' }) }, 'tailscale_needs_approval', name => new RegExp(`^${name} waits for approval in Tailscale`)),
  ...eachSide('Tailscale not readable', { facts: facts({ tailscale: 'unreadable' }) }, 'tailscale_unreadable', name => new RegExp(`can’t read the state of Tailscale on ${name}`)),
  ...eachSide('an expired key', { facts: facts({ keyExpiresAt: after(-1) }) }, 'tailscale_key_expired', name => new RegExp(`^${name}’s Tailscale key has expired`)),
  ...eachSide('an expired key that signed it out', { facts: facts({ tailscale: 'signed_out', keyExpiresAt: after(-1) }) }, 'tailscale_key_expired', name => new RegExp(`^${name}’s Tailscale key has expired`)),
  ['incoming connections blocked there', {}, { facts: facts({ blocksIncoming: true }) }, 'blocks_incoming', 'other', /^Desktop blocks incoming connections/],
  ['incoming connections blocked here, which hinders nothing', { facts: facts({ blocksIncoming: true }) }, {}, null, null, /as far as Legan knows/],
  ['sharing off there', {}, { address: false, facts: facts({ sharing: false }) }, 'sharing_off', 'other', /^Desktop doesn’t share its accounts\. Run ~\/\.legan\/bin\/legan proxy on there\.$/],
  ['sharing off here, which hinders nothing', { address: false, facts: facts({ sharing: false }) }, {}, null, null, /as far as Legan knows/],
  ['sharing on without an address', {}, { address: false }, 'no_address', 'other', /isn’t reachable on its Tailscale address yet/],
  ['no account there', {}, { accounts: false }, 'no_account', 'other', /^No account on Desktop can be used now/],
  ['two networks', { facts: facts({ mark: OTHER_MARK }) }, {}, 'two_networks', 'both', /two different Tailscale networks\. It works only if Desktop is shared with the network of Laptop/],
  ['no mark here', { facts: facts({ mark: null }) }, {}, null, null, /as far as Legan knows/],
  ['no mark there', {}, { facts: facts({ mark: null }) }, null, null, /as far as Legan knows/],
  ['the nearer reason first', { facts: facts({ tailscale: 'stopped' }) }, { paused: true, facts: facts({ sharing: false }) }, 'paused', 'other', /^Desktop is paused/],
]

for (const [what, own, other, reason, on, says] of CASES) {
  test(`one reason, on its own side: ${what}`, () => {
    const found = reachOf(side('Laptop', own), side('Desktop', other), true, NOW)
    assert.deepEqual([found.reason, found.on, found.warning], [reason, on, null])
    assert.match(found.text, says)
    assert.doesNotMatch(found.text, /impossible|firewall/i)
  })
}

test('where building isn’t open, that is the reason, before anything about a computer', () => {
  const found = reachOf(side('Laptop', { lastSeenAt: null }), side('Desktop', { os: 'Windows 11' }), false, NOW)
  assert.deepEqual([found.reason, found.on, found.text], ['not_open', null, 'Building isn’t open for your account yet.'])
})

const warned = (own: number, other: number) => reachOf(side('Laptop', { facts: facts({ keyExpiresAt: after(own) }) }), side('Desktop', { facts: facts({ keyExpiresAt: after(other) }) }), true, NOW)

test('a key that ends within 14 days is a warning on a line that works', () => {
  assert.equal(warned(90, 3).warning, 'Desktop’s Tailscale key expires in 3 days.')
  assert.equal(warned(1.5, 3).warning, 'Laptop’s Tailscale key expires in 1 day.')
  assert.equal(warned(90, 0.5).warning, 'Desktop’s Tailscale key expires in less than a day.')
  assert.equal(warned(90, 15).warning, null)
  assert.equal(warned(90, 3).reason, null)
})

test('a report that can’t be read counts as none, and one odd value costs only itself', () => {
  for (const odd of [undefined, null, 'x', 7, [], {}, { ...facts(), tailscale: 'broken' }, { ...facts(), sharing: 'yes' }]) assert.equal(readableNetwork(odd), null)
  assert.deepEqual(readableNetwork({ ...facts(), mark: 'kestrel-net', keyExpiresAt: 'soon', blocksIncoming: 3, name: 'kestrel-net' }), facts({ mark: null, blocksIncoming: null }))
})

async function setup(t: TestContext) {
  let started: { handle: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      started = { handle: use(machines), records: use(workspace) }
      started.handle.workSwitch(async () => null)
      started.handle.buildGate(async (_tx, accountId) => (closed.has(accountId) ? { reason: 'factory_off', error: 'Not open.' } : null))
      return {}
    },
  }
  const closed = new Set<AccountId>()
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!started) throw new Error('machines did not start')
  const { handle, records } = started
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform)
  const pair = async (name: string, accountId = person.accountId, owner?: AccountId, previousToken?: string) => {
    const { code } = await handle.createPairingCode(accountId, owner)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name, os: 'Linux', previousToken }) })
    assert.equal(res.status, 200)
    return (await res.json()) as { token: string; machineId: MachineId }
  }
  const poll = async (machine: { token: string }, network?: unknown, version = LATEST_RUNNER_VERSION) => {
    const body = {
      agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }], running: [], version, proxy: { address: '100.64.0.7:47810', name: null },
      accounts: [{ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: MARK, expiresAt: null }], ...(network !== undefined && { network }),
    }
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${machine.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(res.status, 200, await res.text())
  }
  const others = async (machineId: string, headers = person.headers) => {
    const res = await app.request(`/api/machines/${machineId}/others`, { headers })
    return { status: res.status, others: ((await res.json()) as Partial<OtherComputers>).others ?? [] }
  }
  const rows = async () => (await platform.db.query<{ machine_id: string; saved: string; facts: NetworkFacts }>('select machine_id, xmin::text as saved, facts from machines_networks order by machine_id')).rows
  const revs = async () => (await records.snapshot(person.accountId)).records.filter(r => r.collection === 'computers').map(r => r.rev)
  return { app, platform, handle, person, pair, poll, others, rows, revs, closed }
}

test('a computer’s page gets one line for each other computer, with when it last reported', async t => {
  const ctx = await setup(t)
  const [laptop, desktop] = [await ctx.pair('Laptop'), await ctx.pair('Desktop')]
  await ctx.poll(laptop, facts())
  await ctx.poll(desktop, facts())
  const seenAt = ctx.platform.clock.now().toISOString()
  assert.deepEqual(await ctx.others(laptop.machineId), {
    status: 200,
    others: [{ id: desktop.machineId, name: 'Desktop', seenAt, reason: null, on: null, text: 'Laptop can use the accounts on Desktop, as far as Legan knows.', warning: null }],
  })
  await ctx.poll(desktop, facts({ sharing: false }))
  assert.equal((await ctx.others(laptop.machineId)).others[0]?.reason, 'sharing_off')
  assert.equal((await ctx.others(desktop.machineId)).others[0]?.reason, null)
  await ctx.handle.setPaused(ctx.person.accountId, desktop.machineId, true)
  assert.equal((await ctx.others(laptop.machineId)).others[0]?.reason, 'paused')
  ctx.platform.clock.advance(60_000)
  await ctx.poll(laptop, facts())
  const late = (await ctx.others(laptop.machineId)).others[0]
  assert.deepEqual([late?.reason, late?.seenAt], ['offline', seenAt])
  ctx.closed.add(ctx.person.accountId)
  assert.equal((await ctx.others(laptop.machineId)).others[0]?.reason, 'not_open')
})

test('an account that is switched off or has expired is none that can be used', async t => {
  const ctx = await setup(t)
  const [laptop, desktop] = [await ctx.pair('Laptop'), await ctx.pair('Desktop')]
  for (const machine of [laptop, desktop]) await ctx.poll(machine, facts())
  const reason = async () => (await ctx.others(laptop.machineId)).others[0]?.reason
  await ctx.platform.db.query(`update machines_accounts set detected = jsonb_set(detected, '{expiresAt}', to_jsonb($1::text))`, [after(-1, ctx.platform.clock.now())])
  assert.equal(await reason(), 'no_account')
  await ctx.poll(desktop, facts())
  assert.equal(await reason(), null)
  await ctx.platform.db.query("update machines_accounts set choice = 'off'")
  assert.equal(await reason(), 'no_account')
})

test('an older Legan and a report that can’t be read never fail the poll or say something about Tailscale', async t => {
  const ctx = await setup(t)
  const [laptop, desktop] = [await ctx.pair('Laptop'), await ctx.pair('Desktop')]
  await ctx.poll(laptop, facts())
  await ctx.poll(desktop, undefined, '0.2.50')
  assert.equal((await ctx.others(laptop.machineId)).others[0]?.reason, 'runner_outdated')
  await ctx.poll(desktop, { tailscale: ['x'] }, LATEST_RUNNER_VERSION)
  assert.equal((await ctx.others(laptop.machineId)).others[0]?.reason, 'not_reported')
  await ctx.poll(desktop, facts())
  await ctx.poll(desktop, 'broken')
  assert.equal((await ctx.others(laptop.machineId)).others[0]?.reason, null)
})

test('facts are saved only when one changed, and never save the computer again', async t => {
  const ctx = await setup(t)
  const laptop = await ctx.pair('Laptop')
  await ctx.poll(laptop, facts())
  const [saved, revs] = [await ctx.rows(), await ctx.revs()]
  assert.equal(saved.length, 1)
  for (let n = 0; n < 20; n++) {
    ctx.platform.clock.advance(25_000)
    await ctx.poll(laptop, facts())
  }
  assert.deepEqual(await ctx.rows(), saved)
  await ctx.poll(laptop, facts({ blocksIncoming: true }))
  const [changed] = await ctx.rows()
  assert.notEqual(changed?.saved, saved[0]?.saved)
  assert.equal(changed?.facts.blocksIncoming, true)
  assert.deepEqual(await ctx.revs(), revs)
})

test('the facts go with a removed computer, and a new one in its place starts without any', async t => {
  const ctx = await setup(t)
  const [laptop, desktop, spare] = [await ctx.pair('Laptop'), await ctx.pair('Desktop'), await ctx.pair('Spare')]
  for (const machine of [laptop, desktop, spare]) await ctx.poll(machine, facts())
  await ctx.handle.revoke(ctx.person.accountId, spare.machineId)
  assert.deepEqual((await ctx.rows()).map(row => row.machine_id).toSorted(), [laptop.machineId, desktop.machineId].toSorted())
  const again = await ctx.pair('Desktop', ctx.person.accountId, undefined, desktop.token)
  assert.deepEqual((await ctx.rows()).map(row => row.machine_id), [laptop.machineId])
  assert.deepEqual((await ctx.others(laptop.machineId)).others.map(({ id, reason }) => [id, reason]), [[again.machineId, 'offline']])
  await ctx.poll(again, facts())
  assert.equal((await ctx.others(laptop.machineId)).others[0]?.reason, null)
})

test('a computer of another account is not found, and only computers of the same owner are named', async t => {
  const ctx = await setup(t)
  const stranger = await testSignIn(ctx.app, ctx.platform, 'stranger@example.com')
  const [laptop, desktop] = [await ctx.pair('Laptop'), await ctx.pair('Desktop')]
  const theirs = await ctx.pair('Not mine', stranger.accountId)
  const lent = await ctx.pair('In my workspace', ctx.person.accountId, stranger.accountId)
  for (const machine of [laptop, desktop, theirs, lent]) await ctx.poll(machine, facts())
  assert.deepEqual((await ctx.others(laptop.machineId)).others.map(({ name }) => name), ['Desktop'])
  for (const id of [theirs.machineId, lent.machineId, 'mach_nothing', 'x']) assert.deepEqual(await ctx.others(id), { status: 404, others: [] })
  assert.equal((await ctx.others(laptop.machineId, stranger.headers)).status, 404)
  assert.equal((await ctx.others(laptop.machineId, {} as typeof ctx.person.headers)).status, 401)
})
