import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AddressPlace, AddressStates } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { checkOf, placeText, type CheckResult } from './addresses.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type RunnerCommand } from './index.ts'
import { readableNetwork } from './network.ts'
import { CHECK, REVOKED_CHANNEL } from './store.ts'

const NOW = new Date('2026-12-25T12:00:00.000Z')
const HOST = 'attic.kestrel-net.ts.net:8000'
const FACTS = { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: false }
const SOURCE = { id: 'src-one', agent: 'claude', name: 'Attic model', kind: 'key', host: HOST, model: null, rev: 1, problem: null }
const AT: AddressPlace = { id: 'src-one', rev: 1, on: 'device', open: null }

const says = (on: AddressPlace['on'], host = HOST) => placeText({ on }, host, 'Laptop')

test('an address says which device it is on, by the name in the address only', () => {
  assert.equal(says('this'), 'It’s on Laptop.')
  assert.equal(says('device'), 'It’s on attic, a device of yours in Tailscale.')
  for (const bare of ['100.64.1.3:8000', '100.64.1.3', '[fd7a:115c:a1e0::3]:8000']) assert.equal(says('device', bare), 'It’s on another device of yours in Tailscale.')
  assert.equal(says('none'), 'It’s on none of your own devices in Tailscale.')
  assert.match(says('unknown'), /^Legan can’t read Tailscale on Laptop/)
  assert.equal(says('network'), 'It’s on your own network.')
})

test('each step that fails has its own sentence, and a check of an earlier address says nothing', () => {
  const row = { host: HOST, name: 'Laptop', rev: 2, check_rev: 2, asked_at: NOW, result: null as CheckResult | null, checked_at: null as Date | null }
  const done = (result: CheckResult) => checkOf({ ...row, result, checked_at: NOW }, NOW)
  const results: CheckResult[] = ['answers', 'name', 'connection', 'certificate', 'silent', 'missing']
  assert.equal(new Set(results.map(result => done(result)?.text)).size, results.length)
  assert.deepEqual(results.map(result => done(result)?.state), ['answers', 'fails', 'fails', 'fails', 'fails', 'fails'])
  assert.match(done('name')?.text ?? '', /can’t find the name/)
  assert.match(done('connection')?.text ?? '', /can’t connect/)
  assert.match(done('certificate')?.text ?? '', /certificate isn’t valid/)
  assert.match(done('answers')?.text ?? '', /sent it no key/)
  assert.equal(checkOf(row, NOW)?.state, 'checking')
  assert.equal(checkOf(row, new Date(NOW.getTime() + 60_000))?.state, 'late')
  assert.equal(checkOf({ ...row, check_rev: 1, result: 'answers' }, NOW), null)
  assert.equal(checkOf({ ...row, asked_at: null, check_rev: null }, NOW), null)
})

test('an odd report of a place costs only the places, and an empty one is none', () => {
  assert.deepEqual(readableNetwork({ ...FACTS, addresses: [AT] }), { ...FACTS, addresses: [AT] })
  for (const odd of [[], 'x', [{ ...AT, on: 'attic' }], [{ ...AT, id: 'a name with spaces' }], [{ ...AT, rev: 0 }]]) assert.deepEqual(readableNetwork({ ...FACTS, addresses: odd }), FACTS)
  assert.deepEqual(readableNetwork({ ...FACTS, addresses: [{ ...AT, name: 'attic' }] }), { ...FACTS, addresses: [AT] })
})

const SWITCHES = {
  on: { mode: 'on', listed: false, router: true, inUse: true },
  'on the list': { mode: 'list', listed: true, router: true, inUse: true },
  'not on the list': { mode: 'list', listed: false, router: true, inUse: false },
  'OWN_SOURCES off': { mode: 'off', listed: true, router: true, inUse: false },
  'ROUTER off': { mode: 'on', listed: false, router: false, inUse: false },
  'on the list, ROUTER off': { mode: 'list', listed: true, router: false, inUse: false },
} as const
type Switch = keyof typeof SWITCHES
const SWITCHED = Object.keys(SWITCHES) as Switch[]

async function setup(t: TestContext) {
  const opened: { records?: WorkspaceHandle } = {}
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      opened.records = use(workspace)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  const { records } = opened
  assert.ok(records)
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform)
  const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) => app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const pair = async (name: string) => {
    const { code } = (await (await call('POST', '/machines/pairing', person.headers)).json()) as { code: string }
    const { token, machineId } = (await (await call('POST', '/runner/pair', {}, { code, name, os: 'Linux' })).json()) as { token: string; machineId: string }
    return { machineId, headers: { authorization: `Bearer ${token}` } }
  }
  const laptop = await pair('Laptop')
  const poll = async (on = laptop, { sources = [SOURCE] as unknown[] | null, addresses = [AT] as unknown[] | null, checking = [] as string[] } = {}) => {
    const res = await call('POST', '/runner/poll', on.headers, { agents: [], running: [], version: LATEST_RUNNER_VERSION, checking, ...(sources && { sources }), ...(addresses && { network: { ...FACTS, addresses } }) })
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands
  }
  const read = async (headers = person.headers) => ((await (await call('GET', `/machines/${laptop.machineId}/addresses`, headers)).json()) as AddressStates).addresses
  const press = async (source: string, headers = person.headers) => (await call('POST', `/machines/${laptop.machineId}/sources/${source}/check`, headers)).status
  const tell = async (check: string, result: string, on = laptop) => (await call('POST', '/runner/checks', on.headers, { check, result })).status
  const other = await testSignIn(app, platform)
  const opens = (open: Switch) => {
    const { mode, listed, router } = SWITCHES[open]
    Object.assign(platform.config, { router, ownSourcesFor: { mode, accounts: new Set([listed ? person.accountId : other.accountId]) } })
  }
  const facts = async () => (await platform.db.query<{ facts: unknown }>('select facts from machines_networks')).rows.map(row => row.facts)
  const results = async () => (await platform.db.query<{ result: string | null }>('select result from machines_address_checks')).rows.map(row => row.result)
  return { app, platform, records, person, laptop, pair, poll, read, press, tell, opens, facts, results }
}

test('a check goes to the computer only after the press, once, and names no address', async t => {
  const s = await setup(t)
  assert.deepEqual(await s.poll(), [])
  const [shown] = await s.read()
  assert.ok(shown)
  assert.deepEqual(shown, { source: shown.source, text: 'It’s on attic, a device of yours in Tailscale.', warning: null, mayCheck: true, check: null })
  assert.deepEqual(await s.poll(), [])
  assert.equal(await s.press(shown.source), 202)
  assert.equal(await s.press(shown.source), 202)
  assert.equal((await s.read())[0]?.check?.state, 'checking')
  const [ask, ...more] = await s.poll()
  assert.ok(ask?.type === 'check')
  assert.deepEqual([more, ask], [[], { type: 'check', check: ask.check, source: 'src-one' }])
  assert.deepEqual(await s.poll(s.laptop, { checking: [ask.check] }), [])
  assert.equal(await s.tell(ask.check, 'https://attic.kestrel-net.ts.net'), 400)
  const desktop = await s.pair('Desktop')
  assert.equal(await s.tell(ask.check, 'name', desktop), 204)
  assert.equal((await s.read())[0]?.check?.state, 'checking')
  assert.equal(await s.tell(ask.check, 'certificate'), 204)
  assert.equal(await s.tell(ask.check, 'answers'), 204)
  assert.match((await s.read())[0]?.check?.text ?? '', /certificate isn’t valid/)
  assert.equal(await s.press(shown.source), 202)
  const [second] = await s.poll()
  assert.ok(second?.type === 'check' && second.check !== ask.check)
  await s.poll(s.laptop, { sources: [{ ...SOURCE, rev: 2 }], addresses: [{ ...AT, rev: 2 }] })
  assert.equal((await s.read())[0]?.check, null)
})

test('a check whose answer was lost comes again with every poll, until its result is here or its time is over, and no poll asks for a look', async t => {
  const s = await setup(t)
  await s.poll()
  const source = (await s.read())[0]?.source ?? ''
  await s.press(source)
  const lost = await s.poll()
  assert.deepEqual(lost.map(({ type }) => type), ['check'])
  assert.deepEqual(await s.poll(), lost)
  const [ask] = lost
  assert.ok(ask?.type === 'check')
  assert.deepEqual(await s.poll(s.laptop, { checking: [ask.check] }), [])
  assert.deepEqual(await s.poll(), lost)
  s.platform.clock.advance(31_000)
  assert.deepEqual(await s.poll(), [])
  await s.press(source)
  s.platform.clock.advance(15_000)
  await s.press(source)
  const [again] = await s.poll()
  assert.ok(again?.type === 'check' && again.check !== ask.check)
  assert.equal(await s.tell(again.check, 'answers'), 204)
  assert.deepEqual(await s.poll(), [])
})

test('a press reaches a computer whose poll is waiting, at once and without a look', async t => {
  const s = await setup(t)
  await s.poll()
  const source = (await s.read())[0]?.source ?? ''
  setPollHold(s.platform, 20_000)
  const began = Date.now()
  const waiting = s.poll()
  await new Promise(ok => setTimeout(ok, 300))
  assert.equal(await s.press(source), 202)
  assert.deepEqual((await waiting).map(({ type }) => type), ['check'])
  assert.ok(Date.now() - began < 10_000)
})

test('a warning shows for an address that Funnel opens, and an address on the internet has no line and no check', async t => {
  const s = await setup(t)
  await s.poll(s.laptop, { addresses: [{ ...AT, on: 'this', open: true }] })
  const [open] = await s.read()
  assert.deepEqual([open?.text, open?.warning], ['It’s on Laptop.', 'This address is open to the whole internet. If you don’t want that, turn off Funnel for it in Tailscale.'])
  await s.poll(s.laptop, { sources: [{ ...SOURCE, kind: 'local', host: 'localhost:11434' }], addresses: [{ ...AT, on: 'this', open: true }] })
  const [local] = await s.read()
  assert.deepEqual([local?.text, local?.warning, local?.mayCheck], [null, open?.warning, true])
  await s.poll(s.laptop, { addresses: [] })
  assert.deepEqual(await s.read(), [])
  assert.equal(await s.press(open?.source ?? ''), 409)
})

test('a changed address shows no place, no warning and no check of the earlier one until the computer has looked at it', async t => {
  const s = await setup(t)
  const open = { ...AT, on: 'this', open: true }
  await s.poll(s.laptop, { addresses: [open] })
  const source = (await s.read())[0]?.source ?? ''
  assert.equal(await s.press(source), 202)
  const changed = { ...SOURCE, host: 'studio.kestrel-net.ts.net', rev: 2 }
  assert.deepEqual(await s.poll(s.laptop, { sources: [changed], addresses: [open] }), [])
  assert.deepEqual(await s.read(), [])
  assert.equal(await s.press(source), 409)
  await s.poll(s.laptop, { sources: [changed], addresses: [{ ...open, rev: 2 }] })
  const [now] = await s.read()
  assert.deepEqual([now?.text, now?.warning === null, now?.check], ['It’s on Laptop.', false, null])
})

test('the earlier versions of an address that stay after its computer is removed hold what Privacy names, and never its place or its check', async t => {
  const s = await setup(t)
  await s.poll()
  const [shown] = await s.read()
  assert.ok(shown)
  assert.equal(await s.press(shown.source), 202)
  const [ask] = await s.poll()
  assert.ok(ask?.type === 'check')
  assert.equal(await s.tell(ask.check, 'answers'), 204)
  await s.poll(s.laptop, { sources: [{ ...SOURCE, name: 'Loft model', rev: 2 }] })
  assert.ok((await s.app.request(`/api/machines/${s.laptop.machineId}`, { method: 'DELETE', headers: s.person.headers })).ok)
  for (const table of ['machines_sources', 'machines_networks', 'machines_address_checks']) assert.deepEqual((await s.platform.db.query(`select * from ${table}`)).rows, [], table)
  const since = await s.records.changesSince(s.person.accountId, 0)
  assert.ok(!since.resync)
  const kept = since.changes.flatMap(({ id, data }) => (id === shown.source && data ? [data] : []))
  assert.deepEqual(kept.map(data => data['name']), ['Attic model', 'Loft model'])
  for (const data of kept) assert.deepEqual(Object.keys(data).toSorted(), ['agent', 'host', 'kind', 'machine', 'model', 'name', 'source', 'state'])
})

for (const open of SWITCHED) {
  const { inUse } = SWITCHES[open]

  test(`${open}: the place of an address is ${inUse ? 'stored' : 'not stored, and one stored earlier goes with the next report'}`, async t => {
    const s = await setup(t)
    const kept = [inUse ? { ...FACTS, addresses: [AT] } : FACTS]
    s.opens(open)
    await s.poll()
    assert.deepEqual(await s.facts(), kept)
    assert.equal((await s.platform.db.query('select 1 from machines_sources')).rowCount, inUse ? 1 : 0)
    s.opens('on')
    await s.poll()
    assert.deepEqual(await s.facts(), [{ ...FACTS, addresses: [AT] }])
    s.opens(open)
    await s.poll()
    assert.deepEqual(await s.facts(), kept)
  })

  test(`${open}: the page ${inUse ? 'shows an address and its last check, and may ask for another' : 'shows nothing of an address stored earlier, and a press starts no check'}`, async t => {
    const s = await setup(t)
    await s.poll()
    const source = (await s.read())[0]?.source ?? ''
    await s.press(source)
    const [ask] = await s.poll()
    assert.ok(ask?.type === 'check')
    await s.tell(ask.check, 'answers')
    const before = await s.read()
    assert.equal(before[0]?.check?.state, 'answers')
    s.opens(open)
    assert.deepEqual(await s.read(), inUse ? before : [])
    assert.equal(await s.press(source), inUse ? 202 : 404)
    assert.deepEqual(await s.results(), [inUse ? null : 'answers'])
  })

  test(`${open}: a check that waits ${inUse ? 'goes to the computer, and its answer is stored' : 'stays here, and an answer that comes is not stored'}`, async t => {
    const s = await setup(t)
    await s.poll()
    await s.press((await s.read())[0]?.source ?? '')
    const [ask] = await s.poll()
    assert.ok(ask?.type === 'check')
    s.opens(open)
    const given = inUse ? [ask] : []
    assert.deepEqual(await s.poll(), given)
    setPollHold(s.platform, 20_000)
    const held = s.poll(s.laptop, { sources: null })
    const news = setInterval(() => void s.platform.db.query('select pg_notify($1, $2)', [REVOKED_CHANNEL, `${CHECK}${s.laptop.machineId}`]), 50)
    const late = await held.finally(() => clearInterval(news))
    assert.deepEqual(late, given)
    assert.equal(await s.tell(ask.check, 'answers'), 204)
    assert.deepEqual(await s.results(), [inUse ? 'answers' : null])
  })
}

test('a check that waits goes out with the first poll of a computer that has just started', async t => {
  const s = await setup(t)
  await s.poll()
  await s.press((await s.read())[0]?.source ?? '')
  assert.deepEqual((await s.poll(s.laptop, { addresses: null })).map(({ type }) => type), ['check'])
})

test('only the owner sees and checks an address, an offline computer checks nothing, and a check goes with the address', async t => {
  const s = await setup(t)
  await s.poll()
  const source = (await s.read())[0]?.source ?? ''
  const stranger = await testSignIn(s.app, s.platform)
  assert.deepEqual(await s.read(stranger.headers), [])
  assert.equal(await s.press(source, stranger.headers), 404)
  await s.platform.db.query('update machines_computers set owner_id = $1', [stranger.accountId])
  assert.deepEqual([await s.read(), await s.press(source)], [[], 404])
  await s.platform.db.query('update machines_computers set owner_id = null')
  assert.equal(await s.press(source), 202)
  s.platform.clock.advance(60_000)
  assert.deepEqual(await s.poll(), [])
  assert.equal((await s.read())[0]?.check?.state, 'late')
  s.platform.clock.advance(60_000)
  assert.equal((await s.read())[0]?.mayCheck, false)
  assert.equal(await s.press(source), 409)
  await s.app.request(`/api/machines/${s.laptop.machineId}`, { method: 'DELETE', headers: s.person.headers })
  assert.equal((await s.platform.db.query('select 1 from machines_address_checks')).rowCount, 0)
})
