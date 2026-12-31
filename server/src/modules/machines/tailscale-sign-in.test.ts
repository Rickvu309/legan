import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { TailscaleLink, TailscaleOnComputer, TailscaleSignIn } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand } from './index.ts'
import { TAILSCALE_SIGN_IN_FROM, isBehind } from './install.ts'
import { LINK_LIVES_MS } from './tailscale-sign-in.ts'

const HOUR = 60 * 60_000
const LINK = 'https://login.tailscale.com/a/madeup0000001'
const OTHER_LINK = 'https://login.tailscale.com/a/madeup0000002'
const EMAIL = 'mira@legan.test'
const OUT = { tailscale: 'signed_out', keyExpiresAt: null, blocksIncoming: null, mark: null, sharing: false }
const on = (mark: string) => ({ ...OUT, tailscale: 'running', mark: mark.repeat(64) })

type Paired = { token: string; machineId: MachineId }
const by = ({ token }: Paired) => ({ authorization: `Bearer ${token}` })
const codeOf = async (res: Response) => [res.status, ((await res.json()) as { error: { code: string } }).error.code]

async function setup(t: TestContext, options: TestPlatformOptions = { hub: { mode: 'on' } }) {
  let handle: MachinesHandle | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_platform, use) { handle = use(machines); return {} } }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const computers = handle
  setPollHold(platform, 0)
  const person = await testSignIn(app, platform, EMAIL)
  const texts: string[] = []
  const call = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    if (!path.endsWith('/tailscale/link') || res.status !== 200) texts.push(await res.clone().text())
    return res
  }
  const pair = async (name: string, os = 'Linux', owner: AccountId = person.accountId) => {
    const { code } = await computers.createPairingCode(person.accountId, owner)
    return (await (await call('POST', '/runner/pair', {}, { code, name, os })).json()) as Paired
  }
  const poll = async (machine: Paired, network: object = OUT, version = LATEST_RUNNER_VERSION) => {
    const res = await call('POST', '/runner/poll', by(machine), { agents: [], running: [], version, hub: { rev: null, state: null }, network })
    assert.equal(res.status, 200)
    return ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(command => (command.type === 'hub_request' ? [command.request] : []))
  }
  const laptop = await pair('Laptop')
  await poll(laptop)
  const press = (to = laptop, headers = person.headers) => call('POST', `/machines/${to.machineId}/tailscale/sign-in`, headers)
  const start = async (request: string, as = laptop) => {
    const res = await call('POST', '/runner/hub/requests/start', by(as), { request })
    return res.status === 200 ? ((await res.json()) as { action: string }).action : res.status
  }
  const tell = async (body: object, as = laptop) => (await call('POST', '/runner/hub/tailscale', by(as), body)).status
  const page = async (query = '', headers = person.headers) => (await (await call('GET', `/machines/${laptop.machineId}/tailscale${query}`, headers)).json()) as TailscaleOnComputer
  const step = async () => { const { signIn } = await page(); return signIn && [signIn.step, signIn.reason] }
  const link = (headers = person.headers, of = laptop) => call('POST', `/machines/${of.machineId}/tailscale/link`, headers)
  const begin = async () => {
    assert.equal((await press()).status, 202)
    const [request = ''] = await poll(laptop)
    assert.equal(await start(request), 'tailscale_sign_in')
    assert.equal((await call('POST', '/runner/hub/requests/answer', by(laptop), { request, done: true })).status, 204)
    return request
  }
  const stored = async () => (await platform.db.query<{ link: string | null }>('select * from machines_tailscale_sign_ins')).rows
  return { app, platform, person, computers, call, pair, poll, laptop, press, start, tell, page, step, link, begin, stored, texts }
}

test('no computer needs a newer Legan for a sign-in than the newest there is', () => {
  assert.equal(isBehind(LATEST_RUNNER_VERSION, TAILSCALE_SIGN_IN_FROM), false)
})

test('a press gets a link from the computer, its owner opens it, and it’s gone when the computer is connected', async t => {
  const s = await setup(t)
  assert.deepEqual(await s.page(), { not: null, tailscale: 'signed_out', network: null, recent: true, signIn: null })
  const request = await s.begin()
  assert.deepEqual(await s.step(), ['asked', null])
  assert.deepEqual(await codeOf(await s.link()), [409, 'sign_in_link_gone'])
  assert.equal(await s.tell({ request, step: 'link', link: LINK }), 204)
  const ends = new Date(s.platform.clock.now().getTime() + LINK_LIVES_MS).toISOString()
  assert.deepEqual([await s.step(), (await s.page()).signIn?.endsAt], [['link', null], ends])
  const answer = await s.link()
  assert.deepEqual([await answer.json(), answer.headers.get('cache-control')], [{ link: LINK, livesMs: LINK_LIVES_MS }, 'no-store'])
  assert.equal(await s.tell({ request, step: 'joined' }), 204)
  assert.deepEqual([await s.step(), (await s.stored()).map(row => row.link)], [['joined', null], [null]])
  assert.deepEqual(await codeOf(await s.link()), [409, 'sign_in_link_gone'])
})

test('pressed twice or in two tabs, there is one request and one link, and its time doesn’t start again', async t => {
  const s = await setup(t)
  const both = await Promise.all([s.press(), s.press()])
  assert.deepEqual(both.map(({ status }) => status), [202, 202])
  const requests = await s.poll(s.laptop)
  assert.equal(requests.length, 1)
  const [request = ''] = requests
  await s.start(request)
  await s.tell({ request, step: 'link', link: LINK })
  s.platform.clock.advance(60_000)
  await s.poll(s.laptop)
  const pressed = ((await (await s.press()).json()) as { signIn: TailscaleSignIn }).signIn
  assert.deepEqual([pressed.step, await s.poll(s.laptop)], ['link', []])
  await s.tell({ request, step: 'link', link: LINK })
  assert.equal((await s.page()).signIn?.endsAt, pressed.endsAt)
  const links = await Promise.all([s.link(), s.link()])
  assert.deepEqual(await Promise.all(links.map(res => res.json())), [{ link: LINK, livesMs: LINK_LIVES_MS - 60_000 }, { link: LINK, livesMs: LINK_LIVES_MS - 60_000 }])
})

test('a link nobody opened is deleted after ten minutes, and the next press starts anew', async t => {
  const s = await setup(t)
  const request = await s.begin()
  await s.tell({ request, step: 'link', link: LINK })
  s.platform.clock.advance(LINK_LIVES_MS)
  await s.poll(s.laptop)
  assert.deepEqual([await s.step(), await codeOf(await s.link())], [null, [409, 'sign_in_link_gone']])
  await s.computers.sweep()
  assert.deepEqual((await s.stored()).map(({ link }) => link), [null])
  assert.equal(await s.tell({ request, step: 'failed', reason: 'not_approved' }), 204)
  assert.deepEqual(await s.step(), ['failed', 'not_approved'])
  const next = await s.begin()
  assert.deepEqual([await s.step(), await s.tell({ request, step: 'link', link: LINK })], [['asked', null], 409])
  await s.tell({ request: next, step: 'link', link: OTHER_LINK })
  assert.deepEqual(await (await s.link()).json(), { link: OTHER_LINK, livesMs: LINK_LIVES_MS })
})

test('after the end nothing more is taken for the same request, also once the link is deleted', async t => {
  const s = await setup(t)
  for (const [end, seen] of [[{ step: 'joined' }, ['joined', null]], [{ step: 'failed', reason: 'not_approved' }, ['failed', 'not_approved']]] as const) {
    const request = await s.begin()
    await s.tell({ request, step: 'needs_rights' })
    await s.tell({ request, step: 'link', link: LINK })
    assert.equal(await s.tell({ request, ...end }), 204)
    for (const late of [{ step: 'link', link: LINK }, { step: 'needs_rights' }, { step: 'joined' }, { step: 'failed', reason: 'failed' }]) assert.equal(await s.tell({ request, ...late }), 409)
    assert.deepEqual([await s.step(), await codeOf(await s.link()), (await s.stored()).map(({ link }) => link)], [seen, [409, 'sign_in_link_gone'], [null]])
    s.platform.clock.advance(LINK_LIVES_MS)
    await s.computers.sweep()
    assert.equal(await s.tell({ request, step: 'link', link: LINK }), 409)
    await s.poll(s.laptop)
  }
})

test('a link ends ten minutes after the first one of its request, whatever the computer says later', async t => {
  const s = await setup(t)
  const request = await s.begin()
  await s.tell({ request, step: 'needs_rights' })
  s.platform.clock.advance(5 * 60_000)
  await s.tell({ request, step: 'link', link: LINK })
  const ends = (await s.page()).signIn?.endsAt
  assert.equal(ends, new Date(s.platform.clock.now().getTime() + LINK_LIVES_MS).toISOString())
  s.platform.clock.advance(LINK_LIVES_MS - 1000)
  assert.deepEqual([await s.tell({ request, step: 'link', link: OTHER_LINK }), (await s.page()).signIn?.endsAt, await s.tell({ request, step: 'needs_rights' })], [204, ends, 409])
  s.platform.clock.advance(1000)
  assert.deepEqual([await s.tell({ request, step: 'link', link: OTHER_LINK }), await s.step()], [409, null])
  await s.computers.sweep()
  assert.deepEqual([(await s.stored()).map(({ link }) => link), await s.tell({ request, step: 'link', link: OTHER_LINK })], [[null], 409])
  s.platform.clock.advance(30 * 60_000)
  await s.computers.sweep()
  assert.deepEqual([await s.stored(), await s.tell({ request, step: 'link', link: LINK })], [[], 409])
})

test('only a sign-in that this computer began in the last half hour can be told', async t => {
  const s = await setup(t)
  await s.press()
  const [request = ''] = await s.poll(s.laptop)
  assert.equal(await s.tell({ request, step: 'link', link: LINK }), 409)
  await s.start(request)
  s.platform.clock.advance(30 * 60_000)
  assert.equal(await s.tell({ request, step: 'link', link: LINK }), 409)
  await s.poll(s.laptop)
  assert.equal((await s.call('POST', `/machines/${s.laptop.machineId}/hub/requests`, s.person.headers, { action: 'hub_on' })).status, 202)
  const [hubOn = ''] = await s.poll(s.laptop)
  assert.equal(await s.start(hubOn), 'hub_on')
  assert.deepEqual([await s.tell({ request: hubOn, step: 'link', link: LINK }), await s.stored()], [409, []])
})

test('a computer that is removed during the press isn’t asked', async t => {
  const s = await setup(t)
  const { db } = s.platform
  const tx = db.tx.bind(db)
  const { mock } = t.mock.method(db, 'tx', async (work: Parameters<typeof tx>[0]) => {
    await db.query('update machines_computers set revoked_at = $2 where id = $1', [s.laptop.machineId, s.platform.clock.now()])
    return tx(work)
  })
  const { status } = await s.press()
  mock.restore()
  assert.deepEqual([status, (await db.query('select 1 from machines_hub_requests')).rowCount], [404, 0])
})

test('a new press ends the link of the one before', async t => {
  const s = await setup(t)
  const request = await s.begin()
  await s.tell({ request, step: 'link', link: LINK })
  await s.platform.db.query("update machines_hub_requests set id = 'hrq_newer' where id = $1", [request])
  assert.deepEqual([(await s.stored()).length, await codeOf(await s.link())], [1, [409, 'sign_in_link_gone']])
})

test('the link needs a sign-in to Legan within the last hour, by the session that asks', async t => {
  const s = await setup(t)
  s.platform.clock.advance(HOUR - 60_000)
  await s.poll(s.laptop)
  const request = await s.begin()
  await s.tell({ request, step: 'link', link: LINK })
  assert.equal((await s.link()).status, 200)
  s.platform.clock.advance(60_000)
  assert.deepEqual([await codeOf(await s.link()), (await s.page()).recent], [[403, 'confirm_first'], false])
  const again = await testSignIn(s.app, s.platform, EMAIL)
  assert.equal(again.accountId, s.person.accountId)
  assert.deepEqual([(await s.link(again.headers)).status, (await s.page('', again.headers)).recent, (await s.link()).status], [200, true, 403])
})

test('a code from the person’s mail opens the link without a new sign-in, only in the session that confirmed', async t => {
  const s = await setup(t)
  s.platform.clock.advance(60_000)
  const other = await testSignIn(s.app, s.platform, EMAIL)
  s.platform.clock.advance(HOUR)
  await s.poll(s.laptop)
  const request = await s.begin()
  await s.tell({ request, step: 'link', link: LINK })
  assert.deepEqual(await codeOf(await s.link()), [403, 'confirm_first'])
  assert.equal((await s.call('POST', '/auth/confirm', s.person.headers, {})).status, 200)
  const mail = s.platform.mail.sent.at(-1)
  assert.doesNotMatch(`${mail?.subject}${mail?.text}${mail?.html}`, /Laptop|tailscale/i)
  const code = /^(\d{6})$/m.exec(mail?.text ?? '')?.[1]
  assert.equal((await s.call('POST', '/auth/confirm/verify', s.person.headers, { code })).status, 204)
  assert.deepEqual([((await (await s.link()).json()) as TailscaleLink).link, (await s.page()).recent, (await s.link(other.headers)).status], [LINK, true, 403])
})

test('nobody but the owner of the computer can ask, look or get the link, and no other computer can tell', async t => {
  const s = await setup(t)
  const stranger = await testSignIn(s.app, s.platform)
  const colleagues = await s.pair('Of a colleague', 'Linux', stranger.accountId)
  const other = await s.pair('Studio')
  for (const machine of [colleagues, other]) await s.poll(machine)
  const request = await s.begin()
  assert.deepEqual([await s.tell({ request, step: 'link', link: OTHER_LINK }, other), await s.tell({ request, step: 'link', link: OTHER_LINK }, colleagues)], [409, 409])
  await s.tell({ request, step: 'link', link: LINK })
  for (const [of, headers] of [[s.laptop, stranger.headers], [colleagues, s.person.headers], [colleagues, stranger.headers]] as const) {
    assert.deepEqual([(await s.link(headers, of)).status, (await s.press(of, headers)).status, (await s.call('GET', `/machines/${of.machineId}/tailscale`, headers)).status], [404, 404, 404])
  }
  assert.equal((await s.call('GET', `/machines/${s.laptop.machineId}/tailscale?hub=${colleagues.machineId}`, s.person.headers)).status, 404)
  assert.equal((await s.call('POST', `/machines/${s.laptop.machineId}/tailscale/link`, by(s.laptop))).status, 401)
  assert.equal((await s.link({ ...s.person.headers, origin: 'https://example.com' })).status, 403)
})

test('only a link to Tailscale’s own sign-in page is taken, and nothing else about it is stored', async t => {
  const s = await setup(t)
  const request = await s.begin()
  const odd = [
    'http://login.tailscale.com/a/madeup0000001', 'https://login.tailscale.com:443/a/madeup0000001', 'https://mira@login.tailscale.com/a/madeup0000001', 'https://login.tailscale.com@example.com/a/madeup0000001',
    'https://login.tailscale.com.example.com/a/madeup0000001', 'https://login-tailscale.com/a/madeup0000001', 'https://login.tailscale.com./a/madeup0000001', 'https://login.tailscale.com/admin/machines',
    'https://login.tailscale.com/a/madeup0000001?next=x', 'https://login.tailscale.com/a/madeup0000001#x', 'https://login.tailscale.com/a/madeup0000001\n', 'javascript:alert(1)', '', null, 7, [LINK],
  ]
  for (const link of odd) assert.equal(await s.tell({ request, step: 'link', link }), 400, String(link))
  for (const more of [{ step: 'link' }, { step: 'joined', link: LINK }, { step: 'link', link: LINK, name: LINK }, { step: LINK }, { step: 'failed', reason: 7 }]) assert.equal(await s.tell({ request, ...more }), 400)
  assert.deepEqual(await s.stored(), [])
  assert.equal(await s.tell({ request, step: 'failed', reason: LINK }), 204)
  assert.deepEqual(await s.step(), ['failed', 'failed'])
  assert.deepEqual(s.texts.filter(text => text.includes('madeup')), [])
})

test('the link is in no log, no synced record, no error text and no other answer', async t => {
  const s = await setup(t)
  const request = await s.begin()
  await s.tell({ request, step: 'link', link: LINK })
  await s.page()
  await s.link()
  await s.press()
  await s.tell({ request: 'hrq_odd', step: 'link', link: LINK })
  await s.tell({ request, step: 'link', link: `${LINK}?odd` })
  await s.call('GET', '/sync/snapshot', s.person.headers)
  await s.call('GET', '/machines', s.person.headers)
  await s.call('GET', `/machines/${s.laptop.machineId}/others`, s.person.headers)
  await s.call('GET', `/machines/${s.laptop.machineId}/hub/requests`, s.person.headers)
  const { rows: tables } = await s.platform.db.query<{ name: string }>("select quote_ident(table_name) as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
  const holds: string[] = []
  for (const { name } of tables) if ((await s.platform.db.query(`select 1 from ${name} one where one::text like '%madeup%' limit 1`)).rowCount) holds.push(name)
  assert.deepEqual(holds, ['machines_tailscale_sign_ins'])
  assert.ok(tables.length > 20 && s.platform.logs.length > 5)
  assert.deepEqual([...s.platform.logs.map(line => JSON.stringify(line)), ...s.texts].filter(text => text.includes('madeup')), [])
  await s.platform.db.query('alter table machines_tailscale_sign_ins add constraint nothing_more check (false) not valid')
  assert.equal(await s.tell({ request, step: 'link', link: LINK }), 500)
  assert.ok(!JSON.stringify([s.platform.logs, s.texts]).includes('madeup'))
})

test('the page hears that a right is missing, and goes on when the link comes', async t => {
  const s = await setup(t)
  const request = await s.begin()
  await s.tell({ request, step: 'needs_rights' })
  assert.deepEqual(await s.step(), ['needs_rights', null])
  await s.tell({ request, step: 'link', link: LINK })
  assert.deepEqual(await s.step(), ['link', null])
})

test('a computer that never says a word has not answered', async t => {
  const s = await setup(t)
  await s.press()
  s.platform.clock.advance(30_000)
  assert.deepEqual([await s.poll(s.laptop), await s.step()], [[], ['asked', null]])
  s.platform.clock.advance(60_000)
  assert.deepEqual(await s.step(), ['failed', 'no_answer'])
  await s.poll(s.laptop)
  const [request = ''] = (await s.press(), await s.poll(s.laptop))
  await s.start(request)
  await s.call('POST', '/runner/hub/requests/answer', by(s.laptop), { request, failed: 'not_known' })
  assert.deepEqual(await s.step(), ['failed', 'failed'])
})

test('the page knows whether the computer joined the network of the hub, and when a key has ended', async t => {
  const s = await setup(t)
  const desk = await s.pair('Desktop')
  await s.poll(desk, on('a'))
  const seen = async (network: object) => {
    await s.poll(s.laptop, network)
    const { tailscale, network: which } = await s.page(`?hub=${desk.machineId}`)
    return [tailscale, which]
  }
  assert.deepEqual(await seen(OUT), ['signed_out', null])
  assert.deepEqual(await seen({ ...OUT, mark: 'a'.repeat(64) }), ['signed_out', null])
  assert.deepEqual(await seen({ ...on('a'), mark: null }), ['running', 'unknown'])
  assert.deepEqual(await seen(on('a')), ['running', 'same'])
  assert.deepEqual(await seen(on('b')), ['running', 'other'])
  assert.deepEqual(await seen({ ...OUT, keyExpiresAt: '2020-01-01T00:00:00.000Z' }), ['ended', null])
  assert.deepEqual(await seen({ ...OUT, tailscale: 'stopped', keyExpiresAt: '2020-01-01T00:00:00.000Z' }), ['stopped', null])
  s.platform.clock.advance(44_000)
  assert.deepEqual(await seen(on('a')), ['running', 'same'])
  s.platform.clock.advance(1000)
  assert.deepEqual(await seen(on('a')), ['running', 'unknown'])
  assert.deepEqual(await seen(OUT), ['signed_out', null])
  await s.poll(desk, { ...on('a'), tailscale: 'signed_out' })
  assert.deepEqual(await seen(on('a')), ['running', 'unknown'])
})

test('the sign-in and the buttons of the hub don’t hold each other up, and the hub’s page doesn’t list it', async t => {
  const s = await setup(t)
  await s.press()
  const hub = `/machines/${s.laptop.machineId}/hub/requests`
  assert.equal((await s.call('POST', hub, s.person.headers, { action: 'hub_on' })).status, 202)
  assert.equal((await s.poll(s.laptop)).length, 2)
  const { requests } = (await (await s.call('GET', hub, s.person.headers)).json()) as { requests: { action: string }[] }
  assert.deepEqual(requests.map(({ action }) => action), ['hub_on'])
  assert.equal((await s.call('POST', hub, s.person.headers, { action: 'tailscale_sign_in' })).status, 400)
})

test('a computer that can’t do it isn’t asked, and a removed one keeps no link', async t => {
  const s = await setup(t)
  await s.poll(s.laptop, OUT, '0.2.216')
  assert.deepEqual([await codeOf(await s.press()), (await s.page()).not], [[409, 'computer_too_old'], 'too_old'])
  const travel = await s.pair('Travel', 'Windows 11')
  await s.poll(travel)
  assert.deepEqual(await codeOf(await s.press(travel)), [409, 'windows_tailscale'])
  await s.poll(s.laptop)
  const request = await s.begin()
  await s.tell({ request, step: 'link', link: LINK })
  await s.call('DELETE', `/machines/${s.laptop.machineId}`, s.person.headers)
  assert.deepEqual([await s.stored(), (await s.link()).status], [[], 404])
  const closed = await setup(t, { hub: { mode: 'off' } })
  assert.deepEqual([await codeOf(await closed.press()), await codeOf(await closed.link()), (await closed.page()).not], [[403, 'hub_closed'], [403, 'hub_closed'], 'not_open'])
})
