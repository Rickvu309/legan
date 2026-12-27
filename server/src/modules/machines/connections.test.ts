import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { NetworkFacts, OtherComputer, OtherComputers, OtherReason } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { checkOf, connectionOf, type CheckRow, type ConnectionAsk, type ConnectionResult, type ConnectionStart, type Way } from './connections.ts'
import { CONNECT_FROM, isBehind } from './install.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand } from './index.ts'
import type { Side } from './network.ts'

const NOW = new Date('2026-12-25T12:00:00.000Z')
const [MARK, OTHER_MARK] = ['a'.repeat(64), 'b'.repeat(64)]
const AT = '100.64.0.7:47810'
const OLD = '0.2.57'
const FACTS: NetworkFacts = { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: true }
const side = (name: string, over: Partial<Side> = {}): Side => ({ name, os: 'Linux', lastSeenAt: NOW, paused: false, version: LATEST_RUNNER_VERSION, address: true, accounts: true, facts: FACTS, ...over })
const [LAPTOP, DESKTOP] = [side('Laptop'), side('Desktop')]
const OPEN = { reason: null, text: 'As far as Legan knows.' }
const HOLDER = 'mach_x' as MachineId

const row = (way: Way, result: ConnectionResult | null): CheckRow => ({ holder_id: HOLDER, way, asked_at: NOW, result, checked_at: result && NOW, unchanged: true, elsewhere: false })
const says = (way: Way, result: ConnectionResult, reason: OtherReason | null = null) => checkOf(row(way, result), LAPTOP, DESKTOP, reason ? { reason, text: `R5 says ${reason}.` } : OPEN, NOW)

const RESULTS: ConnectionResult[] = ['reachable', 'refused', 'blocked', 'unreachable', 'stranger', 'unsure', 'key']

test('each outcome has a sentence of its own that names the computer, and only one of them is reachable', () => {
  for (const way of ['accounts', 'hub'] as const) {
    const all = RESULTS.map(result => says(way, result))
    assert.equal(new Set(all.map(one => one?.text)).size, RESULTS.length)
    for (const one of all) assert.match(one?.text ?? '', /Desktop/)
    assert.deepEqual(all.map(one => one?.state), ['reachable', 'fails', 'fails', 'fails', 'fails', 'unsure', 'fails'])
  }
  assert.equal(says('accounts', 'stranger')?.text, 'Something else answers at Desktop’s address. Restart Legan on Desktop. If this stays, check in Tailscale which device has that address.')
  assert.equal(says('hub', 'reachable')?.text, 'The hub on Desktop answers Laptop.')
})

const newestAfter = (ms: number, unchanged = true) => {
  const { at, state, newest } = checkOf({ ...row('accounts', 'refused'), unchanged }, LAPTOP, DESKTOP, OPEN, new Date(NOW.getTime() + ms)) ?? {}
  assert.deepEqual([at, state], [NOW.toISOString(), 'fails'])
  return newest
}

test('a failure is the newest word for ten minutes, and only while neither computer reported something else', () => {
  assert.deepEqual([newestAfter(0), newestAfter(599_999), newestAfter(600_000), newestAfter(20 * 60_000), newestAfter(0, false)], [true, true, false, false, false])
})

test('no computer needs a newer Legan for the check than the newest there is', () => {
  assert.equal(isBehind(LATEST_RUNNER_VERSION, CONNECT_FROM), false)
})

const known = (way: Way, result: ConnectionResult, reason: OtherReason) => says(way, result, reason)?.text === `R5 says ${reason}.`

test('a reason Legan knows comes first when it explains the failure, and only then', () => {
  assert.ok(known('accounts', 'refused', 'sharing_off'))
  assert.ok(known('accounts', 'unreachable', 'tailscale_stopped'))
  assert.ok(known('accounts', 'blocked', 'blocks_incoming'))
  assert.ok(known('hub', 'refused', 'hub_off'))
  assert.ok(known('hub', 'key', 'hub_removed'))
  for (const reason of ['two_networks', 'paused', 'no_account'] as const) for (const result of ['refused', 'blocked', 'unreachable'] as const) assert.ok(!known('accounts', result, reason))
  for (const result of ['reachable', 'stranger', 'unsure'] as const) assert.ok(!known('accounts', result, 'blocks_incoming'))
})

test('a check runs for 20 seconds at most, and then the page says who did not answer', () => {
  const at = (ms: number) => checkOf(row('accounts', null), LAPTOP, DESKTOP, OPEN, new Date(NOW.getTime() + ms))
  assert.equal(at(19_999)?.state, 'checking')
  assert.deepEqual(at(20_000), { state: 'unsure', text: 'Laptop didn’t answer in time. Try again.', at: null, newest: true })
  assert.equal(checkOf(undefined, LAPTOP, DESKTOP, OPEN, NOW), null)
})

const may = (way: Way, own: Partial<Side>, other: Partial<Side>, reason: OtherReason | null = null) => connectionOf(way, side('Laptop', own), side('Desktop', other), { reason, text: '' }, undefined, NOW)

const old = (name: string) => ({ mayCheck: false, text: `Legan on ${name} is too old to check the connection. Update Legan on ${name}.`, check: null })

test('a computer whose Legan is too old is named and not asked, on either side for accounts and on the asking side for a hub', () => {
  assert.deepEqual(may('accounts', { version: OLD }, {}), old('Laptop'))
  assert.deepEqual(may('accounts', {}, { version: OLD }), old('Desktop'))
  assert.deepEqual(may('accounts', {}, { version: null }), old('Desktop'))
  assert.deepEqual(may('hub', { version: OLD }, {}), old('Laptop'))
  assert.equal(may('hub', {}, { version: OLD }).mayCheck, true)
  const none = { mayCheck: false, text: null, check: null }
  assert.deepEqual(may('accounts', {}, { lastSeenAt: null }), none)
  assert.deepEqual(may('accounts', { lastSeenAt: null }, {}), none)
  assert.deepEqual(may('accounts', {}, { address: false }), none)
  assert.deepEqual(may('accounts', {}, { facts: { ...FACTS, sharing: false } }), none)
  assert.deepEqual(may('accounts', {}, {}, 'not_open'), none)
  for (const reason of ['two_networks', 'paused', 'no_account', 'blocks_incoming'] as const) assert.equal(may('accounts', {}, {}, reason).mayCheck, true)
})

type Paired = { token: string; machineId: MachineId }

const by = ({ token }: Paired) => ({ authorization: `Bearer ${token}` })

async function setup(t: TestContext) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      handle.workSwitch(async () => null)
      handle.buildGate(async () => null)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], { hub: { mode: 'on' } })
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const computers = handle
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform)
  const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) => app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const pair = async (name: string, accountId: AccountId = person.accountId) => {
    const { code } = await computers.createPairingCode(accountId)
    return (await (await call('POST', '/runner/pair', {}, { code, name, os: 'Linux' })).json()) as Paired
  }
  const commands = async (machine: Paired, version = LATEST_RUNNER_VERSION, more: object = {}) => {
    const res = await call('POST', '/runner/poll', by(machine), { agents: [], running: [], version, proxy: { address: AT, name: null }, network: FACTS, ...more })
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands
  }
  const poll = async (...asked: Parameters<typeof commands>) => (await commands(...asked)).flatMap((command): ConnectionAsk[] => (command.type === 'connect' ? [command] : []))
  const [laptop, desktop] = [await pair('Laptop'), await pair('Desktop')]
  for (const machine of [laptop, desktop]) await poll(machine)
  const press = (way: Way = 'accounts', { from = laptop, to = desktop, headers = person.headers } = {}) => call('POST', `/machines/${from.machineId}/connections/${to.machineId}/check`, headers, { way })
  const page = async () => (await (await call('GET', `/machines/${laptop.machineId}/others`, person.headers)).json()) as OtherComputers
  const line = async (): Promise<OtherComputer | undefined> => (await page()).others[0]
  const state = async () => (await line())?.connection?.check?.state
  const start = async (check: string, as = laptop) => {
    const res = await call('POST', '/runner/connections/start', by(as), { check })
    return res.status === 200 ? ((await res.json()) as ConnectionStart) : res.status
  }
  const ask = async () => {
    assert.equal((await press()).status, 202)
    const [found, ...more] = await poll(laptop)
    assert.ok(found)
    assert.equal(more.length, 0)
    const started = await start(found.check)
    assert.ok(typeof started === 'object' && started.way === 'accounts')
    return { check: found.check, ...started }
  }
  const redeem = async (ticket: string, { mark = MARK, as = desktop } = {}) => {
    const res = await call('POST', '/runner/connections/redeem', by(as), { ticket, mark })
    return res.status === 200 ? ((await res.json()) as { word: string }).word : res.status
  }
  const answer = async (body: object, as = laptop) => (await call('POST', '/runner/connections/answer', by(as), body)).status
  const stored = async () => (await platform.db.query('select * from machines_connection_checks')).rows
  const fail = async () => {
    const { check } = await ask()
    assert.equal(await answer({ check, result: 'refused' }), 204)
    assert.equal((await line())?.connection?.check?.newest, true)
  }
  return { fail, app, platform, person, call, pair, commands, poll, laptop, desktop, press, page, line, state, start, ask, redeem, answer, stored }
}

test('reachable needs the word that only the right computer gets, and nothing of it is kept', async t => {
  const s = await setup(t)
  assert.deepEqual((await s.line())?.connection, { mayCheck: true, text: null, check: null })
  assert.deepEqual(await s.poll(s.laptop), [])
  const { check, ticket, ...ask } = await s.ask()
  assert.deepEqual(ask, { way: 'accounts', address: AT })
  assert.deepEqual(await s.poll(s.laptop), [])
  assert.deepEqual(await s.poll(s.desktop), [])
  assert.equal(await s.state(), 'checking')
  const word = await s.redeem(ticket)
  assert.ok(typeof word === 'string')
  const kept = JSON.stringify(await s.stored())
  for (const secret of [ticket, word, AT]) assert.ok(!kept.includes(secret))
  assert.equal(await s.answer({ check, result: 'answered', word, mark: MARK }), 204)
  assert.deepEqual((await s.line())?.connection?.check, { state: 'reachable', text: 'Reachable. Legan on Desktop answers Laptop.', at: s.platform.clock.now().toISOString(), newest: true })
  assert.equal(await s.answer({ check, result: 'refused' }), 204)
  assert.equal(await s.state(), 'reachable')
  const [last] = await s.stored()
  assert.deepEqual([last?.['ticket_hash'], last?.['word_hash'], last?.['caller_mark']], [null, null, null])
})

test('a wrong computer, a used ticket, an old ticket, a made-up one and a grant of a run get no word', async t => {
  const s = await setup(t)
  const phone = await s.pair('Phone')
  const { ticket } = await s.ask()
  assert.equal(await s.redeem(ticket, { as: phone }), 403)
  assert.equal(await s.redeem(ticket, { as: s.laptop }), 403)
  assert.equal(await s.redeem(`lgc_${'x'.repeat(43)}`), 403)
  assert.equal(await s.redeem(`lgg_${ticket.slice(4)}`), 400)
  assert.equal(typeof await s.redeem(ticket), 'string')
  assert.equal(await s.redeem(ticket), 403)
  s.platform.clock.advance(20_000)
  for (const machine of [s.laptop, s.desktop]) await s.poll(machine)
  const second = await s.ask()
  assert.equal(await s.redeem(ticket), 403)
  s.platform.clock.advance(30_000)
  assert.equal(await s.redeem(second.ticket), 403)
  const grants = await Promise.all(['open', 'redeem'].map(step => s.call('POST', `/runner/grants/${step}`, by(s.desktop), { grant: second.ticket, session: randomUUID(), address: null })))
  assert.deepEqual(grants.map(({ status }) => status), [400, 400])
})

test('a made-up word, a word without a redeemed ticket and a relay each make a stranger, once and for good', async t => {
  const s = await setup(t)
  const cases: Array<(ticket: string) => Promise<{ word: string; mark: string }>> = [
    async ticket => ({ word: String(await s.redeem(ticket)).replace(/^./, first => (first === 'A' ? 'B' : 'A')), mark: MARK }),
    async () => ({ word: 'x'.repeat(43), mark: MARK }),
    async ticket => ({ word: String(await s.redeem(ticket, { mark: OTHER_MARK })), mark: MARK }),
  ]
  for (const wrong of cases) {
    const { check, ticket } = await s.ask()
    assert.equal(await s.answer({ check, result: 'answered', ...await wrong(ticket) }), 204)
    assert.match((await s.line())?.connection?.check?.text ?? '', /^Something else answers at Desktop’s address\./)
    await s.answer({ check, result: 'answered', word: 'x'.repeat(43), mark: MARK })
    assert.equal(await s.state(), 'fails')
  }
})

test('a computer can’t say reachable by itself, speak for another one, or add anything to its answer', async t => {
  const s = await setup(t)
  const { check } = await s.ask()
  assert.equal(await s.answer({ check, result: 'reachable' }), 204)
  assert.equal(await s.answer({ check, result: 'key' }), 204)
  assert.equal(await s.answer({ check, result: 'refused' }, s.desktop), 204)
  assert.equal(await s.state(), 'checking')
  for (const odd of [{ check, result: AT }, { check, result: 'answered' }, { check, result: 'answered', word: AT, mark: MARK }, { check }]) assert.equal(await s.answer(odd), 400)
  assert.equal(await s.answer({ check, result: 'blocked', name: 'kestrel-net' }), 204)
  assert.match((await s.line())?.connection?.check?.text ?? '', /something blocks Laptop from Legan there/)
  assert.ok(!JSON.stringify(await s.stored()).includes('kestrel'))
})

test('a press wakes a poll that is being held, so the ask leaves at once and asks for nothing else', async t => {
  const s = await setup(t)
  setPollHold(s.platform, 25_000, 50)
  const began = Date.now()
  const held = s.commands(s.laptop)
  await new Promise(ok => setTimeout(ok, 200))
  assert.equal((await s.press()).status, 202)
  const told = await held
  assert.deepEqual(told.map(({ type }) => type), ['connect'])
  assert.ok(Date.now() - began < 5000)
})

test('an ask whose poll answer got lost comes again without a press or a look, starts once, for that computer and in time', async t => {
  const s = await setup(t)
  assert.equal((await s.press()).status, 202)
  const [first] = await s.poll(s.laptop)
  assert.ok(first)
  setPollHold(s.platform, 25_000, 50)
  const began = Date.now()
  assert.deepEqual(await s.commands(s.laptop), [first])
  assert.ok(Date.now() - began < 5000)
  setPollHold(s.platform, 0)
  assert.equal(await s.start(first.check, s.desktop), 403)
  assert.equal(await s.start('con_none'), 403)
  assert.equal(typeof await s.start(first.check), 'object')
  assert.equal(await s.start(first.check), 403)
  assert.deepEqual(await s.poll(s.laptop), [])
  await s.answer({ check: first.check, result: 'unreachable' })
  assert.equal((await s.press()).status, 202)
  const [late] = await s.poll(s.laptop)
  assert.ok(late)
  s.platform.clock.advance(7_000)
  assert.equal(await s.start(late.check), 403)
})

test('a computer whose Legan is too old for the check is not asked, also after a press', async t => {
  const s = await setup(t)
  assert.equal((await s.press()).status, 202)
  assert.deepEqual(await s.poll(s.laptop, OLD), [])
  assert.equal((await s.poll(s.laptop)).length, 1)
})

test('a failure stops being the newest word when either computer reports something else, also when that turns back', async t => {
  const s = await setup(t)
  const newest = async () => (await s.line())?.connection?.check?.newest
  const changes: Array<[Paired, object]> = [[s.desktop, { proxy: null }], [s.desktop, { network: { ...FACTS, sharing: false } }], [s.desktop, { network: { ...FACTS, tailscale: 'stopped' } }], [s.laptop, { network: { ...FACTS, tailscale: 'stopped' } }]]
  for (const [machine, change] of changes) {
    await s.fail()
    for (const same of [s.laptop, s.desktop]) await s.poll(same)
    await s.poll(s.laptop, LATEST_RUNNER_VERSION, { proxy: null, network: { ...FACTS, sharing: false } })
    assert.equal(await newest(), true)
    await s.poll(machine, LATEST_RUNNER_VERSION, change)
    await s.poll(machine)
    const { state, text, newest: is } = (await s.line())?.connection?.check ?? {}
    assert.deepEqual([state, is], ['fails', false])
    assert.match(text ?? '', /^Legan isn’t running on Desktop/)
  }
  await s.fail()
  s.platform.clock.advance(20 * 60_000)
  for (const machine of [s.laptop, s.desktop]) await s.poll(machine)
  assert.equal(await newest(), false)
  assert.equal((await s.line())?.reason, 'no_account')
})

test('a press while the other computer is being removed leaves nothing behind', async t => {
  const s = await setup(t)
  let pressed: Promise<Response> | undefined
  await s.platform.db.tx(async tx => {
    await tx.query('update machines_computers set revoked_at = $2 where id = $1', [s.desktop.machineId, NOW])
    pressed = Promise.resolve(s.press())
    await new Promise(ok => setTimeout(ok, 300))
  })
  assert.equal((await pressed)?.status, 404)
  assert.deepEqual(await s.stored(), [])
})

test('an ask is not repeated while the computer works on it, and one whose way is gone ends at once', async t => {
  const s = await setup(t)
  await s.press()
  const [ask] = await s.poll(s.laptop)
  assert.ok(ask)
  assert.deepEqual(await s.poll(s.laptop, LATEST_RUNNER_VERSION, { checking: [ask.check] }), [])
  await s.poll(s.desktop, LATEST_RUNNER_VERSION, { proxy: null })
  assert.equal(await s.start(ask.check), 403)
  assert.equal(await s.state(), 'fails')
  assert.deepEqual(await s.poll(s.laptop), [])
})

test('a second press while a check runs starts none, and an ask nobody fetched in time is dropped', async t => {
  const s = await setup(t)
  const first = await s.ask()
  assert.equal((await s.press()).status, 202)
  assert.deepEqual(await s.poll(s.laptop), [])
  await s.answer({ check: first.check, result: 'unreachable' })
  assert.equal((await s.press()).status, 202)
  s.platform.clock.advance(7_000)
  assert.deepEqual(await s.poll(s.laptop), [])
  s.platform.clock.advance(13_000)
  assert.equal(await s.state(), 'unsure')
})

test('an old Legan, a computer that stopped sharing and a stranger’s page are refused, and a check goes with the computer', async t => {
  const s = await setup(t)
  const refused = async (words: RegExp, status = 409) => {
    const res = await s.press()
    assert.equal(res.status, status)
    assert.match(((await res.json()) as { error: { message: string } }).error.message, words)
  }
  await s.poll(s.desktop, OLD)
  await refused(/^Legan on Desktop is too old to check the connection\. Update Legan on Desktop\.$/)
  await s.poll(s.desktop, LATEST_RUNNER_VERSION, { proxy: null, network: { ...FACTS, sharing: false } })
  await refused(/^Desktop doesn’t share its accounts/)
  await s.poll(s.desktop)
  const other = await testSignIn(s.app, s.platform)
  assert.equal((await s.press('accounts', { headers: other.headers })).status, 404)
  const theirs = await s.pair('Theirs', other.accountId)
  assert.equal((await s.press('accounts', { to: theirs })).status, 404)
  assert.equal((await s.press('accounts', { to: s.laptop })).status, 404)
  assert.equal((await s.press('hub')).status, 404)
  assert.deepEqual(await s.stored(), [])
  await s.ask()
  assert.equal((await s.stored()).length, 1)
  await s.call('DELETE', `/machines/${s.desktop.machineId}`, s.person.headers)
  assert.deepEqual(await s.stored(), [])
})

test('the way to a hub is asked with the join only, and the computer’s own word counts there', async t => {
  const s = await setup(t)
  const hub = { rev: null, state: { address: '100.64.0.7:47820', version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] } }
  const both = async () => {
    await s.poll(s.desktop, OLD, { hub })
    return s.poll(s.laptop, LATEST_RUNNER_VERSION, { hub: { rev: null, state: null } })
  }
  await both()
  const use = async () => {
    const { join: { id } } = (await (await s.call('PUT', `/machines/${s.laptop.machineId}/hub`, s.person.headers, { hub: s.desktop.machineId })).json()) as { join: { id: string } }
    await s.platform.db.query("update machines_hub_joins set state = 'joined', hash = $1, address = '100.64.0.8'", [MARK])
    return id
  }
  const join = await use()
  assert.deepEqual((await s.page()).hub?.connection, { mayCheck: true, text: null, check: null })
  for (const [result, words] of [['reachable', /^The hub on Desktop answers Laptop\.$/], ['key', /doesn’t accept the key of Laptop/], ['blocked', /blocks Laptop from the hub there/]] as const) {
    assert.equal((await s.press('hub')).status, 202)
    const [ask] = await both()
    assert.ok(ask)
    assert.deepEqual(await s.start(ask.check), { way: 'hub', join })
    await s.answer({ check: ask.check, result: 'answered', word: 'x'.repeat(43), mark: MARK })
    assert.equal((await s.page()).hub?.connection?.check?.state, 'checking')
    await s.answer({ check: ask.check, result })
    assert.match((await s.page()).hub?.connection?.check?.text ?? '', words)
  }
  const newest = async () => (await s.page()).hub?.connection?.check?.newest
  await both()
  assert.equal(await newest(), true)
  await s.poll(s.desktop, OLD, { hub: { ...hub, state: null } })
  await both()
  assert.equal(await newest(), false)
  assert.equal((await s.call('DELETE', `/machines/${s.laptop.machineId}/hub`, s.person.headers)).status, 204)
  assert.deepEqual(await s.stored(), [])
  await use()
  assert.deepEqual((await s.page()).hub?.connection, { mayCheck: true, text: null, check: null })
  assert.equal((await s.line())?.connection?.check, null)
})

test('a computer that uses a teammate’s hub is told so when it has no key for its own, and only then', async t => {
  const s = await setup(t)
  const hub = { rev: null, state: { address: '100.64.0.7:47820', version: LATEST_RUNNER_VERSION, accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] } }
  const uses = { mark: 'guest_mira', name: 'Mira', state: 'answers', forms: [] }
  const laptop = (use: object | null) => s.poll(s.laptop, LATEST_RUNNER_VERSION, { hub: { rev: null, state: null, uses: use } })
  await s.poll(s.desktop, LATEST_RUNNER_VERSION, { hub })
  await laptop(null)
  assert.equal((await s.call('PUT', `/machines/${s.laptop.machineId}/hub`, s.person.headers, { hub: s.desktop.machineId })).status, 200)
  const join = (state: string, refusal: string | null = null) => {
    const [hash, address] = state === 'joined' ? [MARK, '100.64.0.8'] : [null, null]
    return s.platform.db.query('update machines_hub_joins set state = $1, refusal = $2, refused_by = $3, hash = $4, address = $5', [state, refusal, refusal && 'hub', hash, address])
  }
  const text = async () => (await s.page()).hub?.connection?.check?.text
  const check = async (result: ConnectionResult) => {
    assert.equal((await s.press('hub')).status, 202)
    const [ask] = await laptop(uses)
    assert.ok(ask)
    assert.equal(typeof await s.start(ask.check), 'object')
    assert.equal(await s.answer({ check: ask.check, result }), 204)
    return text()
  }
  await join('joined')
  assert.match(await check('refused') ?? '', /^The hub on Desktop is off, or its service doesn’t run\./)
  assert.equal(await check('key'), 'Laptop uses a teammate’s hub now, so it has no key for the hub on Desktop. To use the hub on Desktop instead, choose Stop using on that hub’s page if it’s there, then let Laptop use the hub again. To go back to the teammate’s hub later, Laptop needs a new code from them.')
  for (const [state, refusal, words] of [['asked', null, /^Laptop has asked to use the hub on Desktop\./], ['refused', 'other_user', /didn’t accept each other/], ['refused', 'removed_on_hub', /^Laptop was removed on the hub on Desktop\./]] as const) {
    await join(state, refusal)
    assert.match(await text() ?? '', words)
  }
  await join('joined')
  await laptop(null)
  assert.match(await text() ?? '', /^The hub on Desktop doesn’t accept the key of Laptop\./)
})
