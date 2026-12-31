import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { HubAction, HubRequest, HubRequests } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import type { HubAsk } from './hub-requests.ts'
import { HUB_REQUESTS_FROM, isBehind, STAYS_ON_CHANGES_FROM } from './install.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand } from './index.ts'

const OLD = '0.2.57'
const HUB = { rev: null, state: { address: '100.64.0.7:47820', version: LATEST_RUNNER_VERSION, accounts: [], callers: [] } }
const NO_HUB = { rev: null, state: null }

type Paired = { token: string; machineId: MachineId }
const by = ({ token }: Paired) => ({ authorization: `Bearer ${token}` })

const refused = async (res: Response) => ({ status: res.status, ...((await res.json()) as { error: { code: string; message: string } }).error })

async function setup(t: TestContext, options: TestPlatformOptions = { hub: { mode: 'on' } }) {
  let handle: MachinesHandle | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_platform, use) { handle = use(machines); return {} } }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const computers = handle
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform)
  const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) => app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const pair = async (name: string, accountId: AccountId = person.accountId, os = 'Linux', owner = accountId) => {
    const { code } = await computers.createPairingCode(accountId, owner)
    return (await (await call('POST', '/runner/pair', {}, { code, name, os })).json()) as Paired
  }
  const commands = async (machine: Paired, version = LATEST_RUNNER_VERSION, more: object = {}) => {
    const res = await call('POST', '/runner/poll', by(machine), { agents: [], running: [], version, hub: NO_HUB, ...more })
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands
  }
  const poll = async (...asked: Parameters<typeof commands>) => (await commands(...asked)).flatMap((command): HubAsk[] => (command.type === 'hub_request' ? [command] : []))
  const desk = await pair('Desktop')
  await poll(desk)
  const press = (action: unknown = 'hub_on', { to = desk, headers = person.headers } = {}) => call('POST', `/machines/${to.machineId}/hub/requests`, headers, { action })
  const asked = async (action: HubAction = 'hub_on') => {
    const res = await press(action)
    assert.equal(res.status, 202)
    return ((await res.json()) as { request: HubRequest }).request
  }
  const page = async (of = desk) => (await (await call('GET', `/machines/${of.machineId}/hub/requests`, person.headers)).json()) as HubRequests
  const state = async () => (await page()).requests.map(one => [one.action, one.state, one.reason])
  const start = async (request: string, as = desk) => {
    const res = await call('POST', '/runner/hub/requests/start', by(as), { request })
    return res.status === 200 ? ((await res.json()) as { action: string }).action : res.status
  }
  const answer = async (body: object, as = desk) => (await call('POST', '/runner/hub/requests/answer', by(as), body)).status
  const stored = async () => (await platform.db.query('select * from machines_hub_requests')).rows
  return { app, platform, person, call, pair, commands, poll, desk, press, asked, page, state, start, answer, stored }
}

test('no computer needs a newer Legan for a request than the newest there is', () => {
  for (const from of [HUB_REQUESTS_FROM, STAYS_ON_CHANGES_FROM]) assert.equal(isBehind(LATEST_RUNNER_VERSION, from), false)
})

test('a press becomes one request, the computer gets its id, claims the word once and answers once', async t => {
  const s = await setup(t)
  assert.deepEqual(await s.page(), { not: null, requests: [] })
  const { id, ...rest } = await s.asked()
  assert.deepEqual(rest, { machineId: s.desk.machineId, action: 'hub_on', state: 'asked', reason: null, askedAt: s.platform.clock.now().toISOString() })
  assert.deepEqual(await s.poll(s.desk), [{ type: 'hub_request', request: id }])
  assert.deepEqual(await s.poll(s.desk, LATEST_RUNNER_VERSION, { checking: [id] }), [])
  assert.equal(await s.answer({ request: id, done: true }), 409)
  assert.equal(await s.start(id), 'hub_on')
  assert.equal(await s.start(id), 409)
  assert.deepEqual([await s.state(), await s.poll(s.desk)], [[['hub_on', 'working', null]], []])
  assert.equal(await s.answer({ request: id, failed: 'port_taken' }), 204)
  assert.equal(await s.answer({ request: id, done: true }), 409)
  assert.deepEqual(await s.state(), [['hub_on', 'failed', 'port_taken']])
})

test('done counts once the computer reports it, and after ten seconds the page goes by the report alone', async t => {
  const s = await setup(t)
  for (const [action, hub] of [['hub_on', HUB], ['hub_restart', HUB], ['hub_off', NO_HUB]] as const) {
    await s.poll(s.desk, LATEST_RUNNER_VERSION, { hub: action === 'hub_off' ? HUB : NO_HUB })
    const { id } = await s.asked(action)
    await s.start(id)
    await s.answer({ request: id, done: true })
    assert.deepEqual((await s.state())[0], [action, 'working', null])
    await s.poll(s.desk, LATEST_RUNNER_VERSION, { hub })
    assert.deepEqual((await s.state())[0], [action, 'done', null])
    s.platform.clock.advance(1000)
  }
  const earlier = (await s.page()).requests.map(one => one.id)
  const { id } = await s.asked()
  assert.ok(!earlier.includes(id))
  await s.start(id)
  await s.answer({ request: id, done: true })
  s.platform.clock.advance(10_000)
  assert.deepEqual((await s.state())[0], ['hub_on', 'done', null])
})

test('a change that keeps the computer on is done once the computer reports it, and an earlier Legan is never asked', async t => {
  const s = await setup(t)
  const [yes, no] = [{ state: 'yes', why: null, fix: null }, { state: 'no', why: 'idle', fix: 'keep_awake' }]
  const facts = { sleep: no, restart: { state: 'no', why: 'at_sign_in', fix: 'start_after_restart' }, power: yes, battery: false }
  await s.poll(s.desk, LATEST_RUNNER_VERSION, { staysOn: facts })
  for (const [action, change] of [['keep_awake', { sleep: yes }], ['start_after_restart', { sleep: yes, restart: yes }]] as const) {
    const { id } = await s.asked(action)
    assert.deepEqual(await s.poll(s.desk), [{ type: 'hub_request', request: id }])
    assert.equal(await s.start(id), action)
    await s.answer({ request: id, done: true })
    assert.deepEqual((await s.state())[0], [action, 'working', null])
    await s.poll(s.desk, LATEST_RUNNER_VERSION, { staysOn: { ...facts, ...change } })
    assert.deepEqual((await s.state())[0], [action, 'done', null])
    s.platform.clock.advance(1000)
  }
  const { id } = await s.asked('start_after_restart')
  await s.start(id)
  await s.answer({ request: id, failed: 'needs_password' })
  assert.deepEqual((await s.state())[0], ['start_after_restart', 'failed', 'needs_password'])
  await s.poll(s.desk, HUB_REQUESTS_FROM)
  const { status, code } = await refused(await s.press('keep_awake'))
  assert.deepEqual([status, code, (await s.page()).not], [409, 'computer_too_old', null])
  assert.equal((await s.asked('hub_on')).state, 'asked')
})

test('another action can be pressed as soon as the computer has answered', async t => {
  const s = await setup(t)
  const { id } = await s.asked()
  await s.start(id)
  assert.equal((await s.press('hub_off')).status, 409)
  await s.answer({ request: id, done: true })
  assert.deepEqual([(await s.asked()).id, (await s.asked('hub_off')).action], [id, 'hub_off'])
})

test('a hub that is turned off on the computer right after it was turned on can be turned on again at once', async t => {
  const s = await setup(t)
  const { id } = await s.asked()
  await s.start(id)
  await s.poll(s.desk, LATEST_RUNNER_VERSION, { hub: HUB })
  await s.answer({ request: id, done: true })
  s.platform.clock.advance(1000)
  await s.poll(s.desk)
  assert.deepEqual(await s.state(), [['hub_on', 'done', null]])
  assert.notEqual((await s.asked()).id, id)
})

test('a second press isn’t done by what the hub did after the first one', async t => {
  const s = await setup(t)
  const first = await s.asked()
  await s.start(first.id)
  await s.answer({ request: first.id, done: true })
  await s.poll(s.desk, LATEST_RUNNER_VERSION, { hub: HUB })
  assert.deepEqual(await s.state(), [['hub_on', 'done', null]])
  s.platform.clock.advance(1000)
  await s.asked()
  s.platform.clock.advance(70_000)
  assert.deepEqual(await s.state(), [['hub_on', 'failed', 'no_answer']])
})

test('two presses at the same moment make one request, and another action waits for it', async t => {
  const s = await setup(t)
  const all = await Promise.all(Array.from({ length: 6 }, () => s.asked()))
  assert.equal(new Set(all.map(({ id }) => id)).size, 1)
  const mixed = await refused(await s.press('hub_off'))
  assert.deepEqual([mixed.status, mixed.code, (await s.stored()).length], [409, 'hub_request_open', 1])
  const row = () => s.platform.db.query("insert into machines_hub_requests (machine_id, account_id, action, id, asked_at) values ($1, $2, 'hub_on', $3, now())", [s.desk.machineId, s.person.accountId, `hrq_${randomUUID()}`])
  await assert.rejects(row(), /machines_hub_requests_pkey/)
})

test('on and off at the same moment leave one of them', async t => {
  const s = await setup(t)
  const all = await Promise.all((['hub_on', 'hub_off', 'hub_restart'] as const).map(action => s.press(action)))
  assert.deepEqual(all.map(({ status }) => status).toSorted(), [202, 409, 409])
  assert.equal((await s.stored()).length, 1)
})

test('nothing is kept for later: a computer that comes too late is not asked, and the page says it didn’t answer', async t => {
  const s = await setup(t)
  const { id } = await s.asked()
  s.platform.clock.advance(30_000)
  assert.deepEqual([await s.poll(s.desk), await s.start(id), await s.state()], [[], 409, [['hub_on', 'asked', null]]])
  s.platform.clock.advance(30_000)
  await s.poll(s.desk)
  assert.deepEqual(await s.state(), [['hub_on', 'failed', 'no_answer']])
  const again = await s.asked()
  assert.notEqual(again.id, id)
  assert.equal(await s.start(again.id), 'hub_on')
  s.platform.clock.advance(60_000)
  assert.deepEqual(await s.state(), [['hub_on', 'failed', 'no_answer']])
  assert.equal(await s.answer({ request: again.id, failed: 'stuck' }), 204)
  assert.deepEqual(await s.state(), [['hub_on', 'failed', 'stuck']])
  s.platform.clock.advance(10 * 60_000)
  assert.deepEqual(await s.state(), [])
  await s.poll(s.desk)
  const last = await s.asked()
  await s.start(last.id)
  s.platform.clock.advance(10 * 60_000)
  assert.equal(await s.answer({ request: last.id, done: true }), 409)
  assert.equal((await s.stored())[0]?.['answered_at'], null)
})

test('a reason ends once the computer reports what was asked for, and not before', async t => {
  const s = await setup(t)
  const report = async (on: boolean) => {
    s.platform.clock.advance(1000)
    await s.poll(s.desk, LATEST_RUNNER_VERSION, { hub: on ? HUB : NO_HUB })
  }
  for (const [action, ends] of [['hub_on', true], ['hub_restart', true], ['hub_off', false]] as const) {
    await report(true)
    await report(!ends)
    const { id } = await s.asked(action)
    await s.start(id)
    await s.answer({ request: id, failed: 'failed' })
    await report(!ends)
    assert.deepEqual((await s.state())[0], [action, 'failed', 'failed'])
    await report(ends)
    assert.deepEqual((await s.state())[0], [action, 'done', null])
  }
  await report(true)
  const steady = await s.asked('hub_restart')
  s.platform.clock.advance(59_000)
  await report(true)
  assert.deepEqual((await s.state())[0], ['hub_restart', 'failed', 'no_answer'])
  await s.poll(s.desk, LATEST_RUNNER_VERSION, { hub: { rev: null, state: { ...HUB.state, address: '100.64.0.8:47820' } } })
  assert.deepEqual((await s.state())[0], ['hub_restart', 'failed', 'no_answer'])
  await report(false)
  await report(true)
  assert.deepEqual((await s.state())[0], ['hub_restart', 'done', null])
  const codes = await s.asked('hub_off')
  assert.notEqual(codes.id, steady.id)
  await s.start(codes.id)
  await s.answer({ request: codes.id, failed: 'codes_kept' })
  await report(false)
  assert.deepEqual((await s.state())[0], ['hub_off', 'failed', 'codes_kept'])
})

test('a failed answer keeps its reason while the hub only stays on or turns the wrong way', async t => {
  const s = await setup(t)
  const report = async (hub: object) => {
    s.platform.clock.advance(1000)
    await s.poll(s.desk, LATEST_RUNNER_VERSION, { hub })
  }
  await report(HUB)
  const { id } = await s.asked('hub_restart')
  await s.start(id)
  await s.answer({ request: id, failed: 'busy' })
  for (const hub of [HUB, NO_HUB]) {
    await report(hub)
    assert.deepEqual((await s.state())[0], ['hub_restart', 'failed', 'busy'])
  }
})

test('a hub that isn’t open any more when the computer comes for the word gives none', async t => {
  const accounts = new Set<string>()
  const s = await setup(t, { hub: { mode: 'list', accounts } })
  accounts.add(s.person.accountId)
  const { id } = await s.asked()
  accounts.clear()
  assert.equal(await s.start(id), 409)
  assert.equal((await s.stored())[0]?.['started_at'], null)
})

test('an answer of an earlier press doesn’t end a later one', async t => {
  const s = await setup(t)
  const first = await s.asked()
  await s.start(first.id)
  s.platform.clock.advance(60_000)
  await s.poll(s.desk)
  const second = await s.asked()
  assert.equal(await s.answer({ request: first.id, done: true }), 409)
  assert.equal(await s.start(second.id), 'hub_on')
  assert.deepEqual(await s.state(), [['hub_on', 'working', null]])
})

test('a press wakes a poll that is being held', async t => {
  const s = await setup(t)
  setPollHold(s.platform, 25_000, 50)
  const began = Date.now()
  const held = s.commands(s.desk, LATEST_RUNNER_VERSION, { hub: undefined })
  await new Promise(ok => setTimeout(ok, 200))
  const { id } = await s.asked()
  assert.deepEqual(await held, [{ type: 'hub_request', request: id }])
  assert.ok(Date.now() - began < 5000)
})

test('a made-up kind, a word that isn’t a reason and a key are never stored', async t => {
  const s = await setup(t)
  for (const action of ['hub_sleep', 'constructor', 'hub_on; id', '', null, ['hub_on']]) assert.equal((await s.press(action)).status, 400)
  assert.deepEqual(await s.stored(), [])
  const { id } = await s.asked()
  await s.start(id)
  for (const odd of [{ request: id }, { request: id, done: false }, { request: id, failed: 7 }, { request: id, failed: `lgh_${'k'.repeat(43)}` }]) assert.equal(await s.answer(odd), 400)
  assert.equal(await s.answer({ request: id, failed: 'waits at 100.64.0.9 for kestrel-net' }), 204)
  assert.deepEqual(await s.state(), [['hub_on', 'failed', 'failed']])
  assert.ok(!JSON.stringify(await s.stored()).includes('kestrel'))
})

test('only the owner of the computer can ask it or read its requests, and only the computer itself can take one', async t => {
  const s = await setup(t)
  const stranger = await testSignIn(s.app, s.platform)
  const colleagues = await s.pair('Of a colleague', s.person.accountId, 'Linux', stranger.accountId)
  const other = await s.pair('Laptop')
  for (const machine of [colleagues, other]) await s.poll(machine)
  for (const [to, headers] of [[s.desk, stranger.headers], [colleagues, s.person.headers]] as const) {
    assert.equal((await s.press('hub_on', { to, headers })).status, 404)
    assert.equal((await s.call('GET', `/machines/${to.machineId}/hub/requests`, headers)).status, 404)
  }
  assert.deepEqual(await s.stored(), [])
  const { id } = await s.asked()
  assert.deepEqual(await s.poll(other), [])
  assert.deepEqual([await s.start(id, other), await s.start(`hrq_${randomUUID()}`), await s.start('hub_on')], [409, 409, 409])
  assert.equal(await s.start(id), 'hub_on')
  assert.equal(await s.answer({ request: id, done: true }, other), 409)
  assert.deepEqual(await s.state(), [['hub_on', 'working', null]])
})

test('a computer that can’t do it isn’t asked, and the page knows why', async t => {
  const s = await setup(t)
  const refusal = async (to = s.desk) => { const { status, code } = await refused(await s.press('hub_on', { to })); return [status, code, (await s.page(to)).not] }
  await s.poll(s.desk, OLD)
  assert.deepEqual(await refusal(), [409, 'computer_too_old', 'too_old'])
  const travel = await s.pair('Travel', s.person.accountId, 'Windows 11')
  await s.poll(travel)
  assert.deepEqual(await refusal(travel), [409, 'windows_hub', 'windows'])
  await s.poll(s.desk)
  const { id } = await s.asked()
  assert.deepEqual(await s.poll(s.desk, OLD), [])
  await s.poll(s.desk)
  s.platform.clock.advance(10 * 60_000)
  assert.deepEqual(await refusal(), [409, 'computer_offline', 'offline'])
  assert.equal(await s.start(id), 409)
  assert.equal((await s.stored()).length, 1)
  await s.call('DELETE', `/machines/${s.desk.machineId}`, s.person.headers)
  assert.deepEqual([(await s.press()).status, await s.stored()], [404, []])
})

test('a workspace without hubs has no requests', async t => {
  const s = await setup(t, { hub: { mode: 'off' } })
  const { status, code } = await refused(await s.press())
  assert.deepEqual([status, code, (await s.page()).not, await s.stored()], [403, 'hub_closed', 'not_open', []])
})
