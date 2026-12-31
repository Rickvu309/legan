import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { connect } from 'node:net'
import os, { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { Refused, Unreachable } from '../api.mjs'
import { legan } from '../home.mjs'
import { hashOf, newKey } from '../hub-callers.mjs'
import { hubCommand } from '../hub-command.mjs'
import { askHub, createVisit } from '../hub-guest.mjs'
import { createGuests, newInvitation, readCode, TOLD_DAYS } from '../hub-invite.mjs'
import { createHubJoin, hubUse } from '../hub-join.mjs'
import { isHeard, moment } from '../hub-limits.mjs'
import { createHub } from '../hub-listen.mjs'
import { Busy, withLists } from '../hub-lock.mjs'
import { openNear } from '../hub-near.mjs'
import { createHubRequests } from '../hub-requests.mjs'
import { removeHub } from '../hub-service.mjs'
import { hubStore } from '../hub-store.mjs'
import { createTelling } from '../hub-used-send.mjs'
import { redact } from '../redact.mjs'
import { within } from './clock.mjs'
import { eventually, sleep } from './harness.mjs'
import { bytesOf, standInProvider } from './hub-provider.mjs'
import { ciOnly } from './real-processes.mjs'

const LINUX = { skip: process.platform !== 'linux' && 'only Linux has more than one loopback address' }
const [HUB, AN, BO, OWN] = ['127.0.0.1', '127.0.0.2', '127.0.0.3', '127.0.0.4']
const NO_API = { hub: { used: async () => {} } }
const PROVIDER_KEY = 'made-up-provider-key'
const account = (address, more = {}) => ({ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', address, key: PROVIDER_KEY, models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z', ...more })

function call(port, { from = AN, method = 'POST', path = '/hub/join', key, headers = {}, body = '' } = {}) {
  return new Promise((ok, no) => {
    const req = request({ host: HUB, port, method, path, localAddress: from, agent: false, headers: { ...(key && { authorization: `Bearer ${key}` }), ...headers } })
    req.on('error', no)
    req.once('response', async res => {
      const text = String(await bytesOf(res).catch(no))
      const { date: _, ...rest } = res.headers
      ok({ status: res.statusCode, headers: rest, text })
    })
    req.end(typeof body === 'string' ? body : JSON.stringify(body))
  })
}

async function world(t, { answer, wrong, start = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-invite-'))
  const provider = await standInProvider(t, answer)
  const devices = Object.fromEntries([[HUB, 'nHUB', '7'], [AN, 'nAN', '8'], [BO, 'nBO', '9'], [OWN, 'nOWN', '7']].map(([address, id, user]) => [address, { name: id.toLowerCase(), id, user, tagged: false, routes: [], addresses: [address] }]))
  const as = own => ({
    allowed: address => address.startsWith('127.'), held: address => address === own, address: async () => own,
    whois: async address => devices[address] ?? null,
    devices: async () => Object.values(devices).map(one => ({ ...one, self: one.addresses[0] === own })),
  })
  const lines = []
  function computer(name, own) {
    const home = legan(join(dir, name))
    home.writeConfig({ server: 'http://127.0.0.1:1', machineId: `mach_${name}`, name, token: 'made-up-token' })
    const network = as(own)
    const run = async (args, { input = [], hub = true } = {}) => {
      const said = []
      const [typed, shown] = [new PassThrough(), new PassThrough()]
      shown.on('data', chunk => said.push(String(chunk)))
      typed.end(input.map(line => `${line}\n`).join(''))
      const code = await hubCommand(home, args, line => said.push(line), { input: typed, output: shown, network, platform: 'linux', api: { me: async () => ({ hub }) } })
      return { code, said: said.join('\n') }
    }
    return { home, network, run, store: hubStore(home), use: () => hubUse(home).read() }
  }
  const desk = computer('desk', HUB)
  let port
  const choosePort = () => {
    port = 24_000 + Math.floor(Math.random() * 8000)
    desk.store.saveSettings({ on: true, port, owner: 'Mira' })
  }
  choosePort()
  desk.store.mark([])
  desk.store.saveHeard(moment())
  desk.store.saveAccounts([account(provider.address)])
  const hub = createHub({ home: desk.home, network: desk.network, log: line => lines.push(line), lookMs: 30, seenMs: 20, wrong, fresh: { askMs: 0, keepMs: 0 } })
  if (start && (await hub.start()).waiting) {
    for (let tries = 0; !hub.address() && tries < 50; tries++) {
      if (tries % 10 === 0) choosePort()
      await sleep(30)
    }
    assert.ok(hub.address(), 'the hub found a free port')
  }
  t.after(async () => {
    await hub.close({ waitMs: 0 })
    rmSync(dir, { recursive: true, force: true })
  })
  const invite = async (name = 'An') => {
    const { code, said } = await desk.run(['invite', name])
    assert.equal(code, 0, said)
    return /lgi_[\w-]+/.exec(said)[0]
  }
  const enter = (code, { hash = newKey().hash, ...options } = {}) => call(port, { body: { secret: readCode(code).secret, hash }, ...options })
  const guest = async (options = {}) => {
    const { key, hash } = newKey()
    const answer = await enter(await invite(options.name), { hash, ...options })
    assert.equal(answer.status, 200, answer.text)
    return { key, hash, mark: JSON.parse(answer.text).mark }
  }
  const own = () => {
    const { key, hash } = newKey()
    desk.store.saveCallers([{ id: 'c1', name: 'nown', hash, device: { id: 'nOWN', user: '7' } }])
    return (options = {}) => message(key, { from: OWN, ...options })
  }
  const turnOff = () => {
    const said = []
    const service = { canTurnOff() {}, remove() {} }
    return hubCommand(desk.home, ['off'], line => said.push(line), { network: desk.network, service, finishMs: -5000 }).then(code => ({ code, said: said.join('\n') }))
  }
  const message = (key, options = {}) => call(port, { path: '/v1/messages', key, body: '{"model":"m"}', ...options })
  return { call: options => call(port, options), dir, provider, devices, lines, computer, desk, port, hub, invite, enter, guest, message, own, turnOff }
}

test('a code lets one device in once, and the same device with the same key gets the same answer again', LINUX, async t => {
  const w = await world(t)
  const code = await w.invite()
  const { key, hash } = newKey()
  const first = await w.enter(code, { hash })
  assert.equal(first.status, 200)
  const { mark, name } = JSON.parse(first.text)
  assert.match(mark, /^guest_[\w-]+$/)
  assert.equal(name, 'Mira')
  assert.deepEqual(JSON.parse((await w.enter(code, { hash })).text), { mark, name })
  assert.equal((await w.message(key)).status, 200)
  for (const again of [{ hash, from: BO }, { from: AN }, { from: BO }]) assert.equal((await w.enter(code, again)).status, 401)
  assert.deepEqual(w.desk.store.guests().map(one => [one.name, one.computer, one.hash, one.device]), [['An', 'nan', hash, { id: 'nAN', user: '8' }]])
  assert.equal((await w.message(key, { from: BO })).status, 401)
})

test('two devices with one code at the same moment: one gets in', LINUX, async t => {
  const w = await world(t)
  for (let round = 0; round < 10; round++) {
    const code = await w.invite(`An ${round}`)
    const answers = await Promise.all([AN, BO, OWN].map(from => w.enter(code, { from })))
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 401, 401])
  }
  assert.equal(w.desk.store.guests().length, 10)
})

test('every refusal is the same answer, and the hub’s own log holds no code', LINUX, async t => {
  const w = await world(t, { wrong: { max: 100, ms: 60_000 } })
  const codes = { cancelled: await w.invite('Cancelled'), used: await w.invite('Used'), old: await w.invite('Old') }
  await w.desk.run(['forget', 'Cancelled'])
  await w.enter(codes.used, { from: BO })
  w.desk.store.saveInvitations(w.desk.store.invitations().map(one => one.name === 'Old' ? { ...one, until: new Date(Date.now() - 1).toISOString() } : one))
  const answers = [
    await w.enter(newInvitation({ name: 'x', address: `${HUB}:1` }).code),
    await w.enter(codes.cancelled), await w.enter(codes.used), await w.enter(codes.old),
    await call(w.port, { body: '{' }), await call(w.port, { body: 'x'.repeat(5000) }), await call(w.port, { body: { secret: 1, hash: null } }),
    await call(w.port, { path: '/v1/messages', body: '{}' }),
  ]
  for (const answer of answers) assert.deepEqual(answer, { status: 401, headers: { connection: 'close', 'content-length': '0' }, text: '' })
  for (const code of Object.values(codes)) assert.ok(!w.lines.join('\n').includes(readCode(code).secret))
})

test('a code ends after 24 hours, also when the clock is set back', LINUX, async t => {
  const w = await world(t)
  const at = Date.now()
  const DAY = 24 * 60 * 60_000
  for (const [now, status] of [[at - DAY + 60_000, 200], [at - DAY - 1000, 401], [at + 60 * 60_000, 401]]) {
    const { code, invitation } = newInvitation({ name: 'An', address: `${HUB}:${w.port}`, now })
    w.desk.store.saveInvitations([invitation])
    assert.equal((await w.enter(code)).status, status)
  }
})

test('turning the hub off ends its open invitations, and they stay ended when it is on again', LINUX, async t => {
  const w = await world(t)
  const code = await w.invite()
  await w.turnOff()
  assert.deepEqual(w.desk.store.invitations(), [])
  assert.equal((await w.enter(code)).status, 401)
  w.desk.store.saveSettings({ ...w.desk.store.settings(), on: true })
  assert.equal((await w.enter(code)).status, 401)
})

test('a cancelled invitation stays cancelled when the hub was reading its list at that moment', LINUX, async t => {
  const w = await world(t)
  const code = await w.invite()
  const before = w.desk.store.invitations()
  await w.desk.run(['forget', 'An'])
  w.desk.store.saveInvitations(before)
  assert.equal((await w.enter(code)).status, 401)
})

test('how a request came and which device sends it count for a code as for a key', LINUX, async t => {
  const w = await world(t, { wrong: { max: 100, ms: 60_000 } })
  const code = await w.invite()
  for (const headers of [{ 'tailscale-user-login': 'x' }, { origin: 'https://example.com' }]) assert.equal((await w.enter(code, { headers })).status, 401)
  for (const change of [{ routes: ['192.168.7.0/24'] }, { addresses: ['127.0.0.9'] }]) {
    const was = w.devices[AN]
    w.devices[AN] = { ...was, ...change }
    assert.equal((await w.enter(code)).status, 401)
    w.devices[AN] = was
  }
  delete w.devices[BO]
  assert.equal((await w.enter(code, { from: BO })).status, 401)
  assert.equal((await w.enter(code)).status, 200)
})

test('failed codes and failed keys share one limit for each address', LINUX, async t => {
  const w = await world(t, { wrong: { max: 4, ms: 60_000 } })
  const code = await w.invite()
  const wrong = newInvitation({ name: 'x', address: `${HUB}:1` }).code
  for (let i = 0; i < 2; i++) {
    assert.equal((await w.enter(wrong)).status, 401)
    assert.equal((await w.message(newKey().key)).status, 401)
  }
  assert.equal((await w.enter(code)).status, 429)
  assert.equal((await w.message(newKey().key)).status, 429)
  assert.equal((await w.enter(code, { from: BO })).status, 200)
})

test('a request with a code that stops arriving is closed', LINUX, async t => {
  const w = await world(t)
  const req = request({ host: HUB, port: w.port, method: 'POST', path: '/hub/join', localAddress: AN, agent: false, headers: { 'content-length': 100 } })
  const from = performance.now()
  const ended = new Promise(ok => req.once('error', ok).once('response', ok))
  const drip = setInterval(() => req.write('x'), 500)
  await ended
  clearInterval(drip)
  req.destroy()
  assert.ok(performance.now() - from < 8000)
})

test('a device with a tag is a guest only by a code, and a guest whose device changes hands is refused', LINUX, async t => {
  const w = await world(t, { wrong: { max: 100, ms: 60_000 } })
  const tagged = { ...w.devices[AN], user: '99', tagged: true }
  w.devices[AN] = tagged
  const { key } = await w.guest()
  assert.equal((await w.message(key)).status, 200)
  for (const change of [{ user: '8', tagged: false }, { tagged: false }, { id: 'nNEW' }, { routes: ['10.0.0.0/8'] }]) {
    w.devices[AN] = { ...tagged, ...change }
    assert.equal((await w.message(key)).status, 401, JSON.stringify(change))
  }
  w.devices[AN] = tagged
  const other = newKey()
  const bo = await w.guest({ name: 'Bo', from: BO })
  w.devices[BO] = { ...w.devices[BO], tagged: true }
  assert.equal((await w.message(bo.key, { from: BO })).status, 401)
  for (const tag of [undefined, true]) {
    w.desk.store.saveCallers([{ id: 'c1', name: 'desk', hash: other.hash, device: { id: 'nAN', user: '99', ...(tag && { tag }) } }])
    assert.equal((await w.message(other.key)).status, 401)
  }
})

test('a key belongs to one caller, and a new code for the same device ends its earlier key', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  assert.equal((await w.enter(await w.invite('Bo'), { from: BO, hash: an.hash })).status, 401)
  const next = await w.guest({ name: 'An 2' })
  assert.equal((await w.message(an.key)).status, 401)
  assert.equal((await w.message(next.key)).status, 200)
})

test('forgetting a guest ends their key at once, touches nobody else, and a used code stays used', LINUX, async t => {
  const w = await world(t)
  const code = await w.invite()
  const an = newKey()
  await w.enter(code, { hash: an.hash })
  const bo = await w.guest({ name: 'Bo', from: BO })
  assert.match((await w.desk.run(['list'])).said, /An, on nan {2}\(/)
  const { said } = await w.desk.run(['forget', 'an'])
  assert.match(said, /An \(nan\) can no longer use this hub/)
  assert.equal((await w.message(an.key)).status, 401)
  assert.equal((await w.message(bo.key, { from: BO })).status, 200)
  await eventually(() => w.desk.store.guests().length === 1, 'the forgotten guest to go')
  assert.equal((await w.enter(code, { hash: an.hash })).status, 401)
})

test('a guest sees the hub’s name, its forms and their own numbers, and nothing of anyone else', LINUX, async t => {
  const w = await world(t, { answer: (_, res) => res.end(JSON.stringify({ model: 'm1', usage: { input_tokens: 3, output_tokens: 4 } })) })
  w.desk.store.saveAccounts([account(w.provider.address, { also: ['chat'] }), account(w.provider.address, { id: 'a2', label: 'Second key' }), account(w.provider.address, { id: 'a3', kind: 'local', label: 'Off model', form: 'responses', on: false })])
  const an = await w.guest()
  const bo = await w.guest({ name: 'Bo', from: BO })
  const own = newKey()
  w.desk.store.saveCallers([{ id: 'c1', name: 'desk', hash: own.hash, device: { id: 'nOWN', user: '7' } }])
  await w.message(an.key)
  await w.message(an.key)
  await w.message(bo.key, { from: BO })
  const me = (key, options) => call(w.port, { method: 'GET', path: '/hub/me', key, ...options })
  await eventually(async () => JSON.parse((await me(an.key)).text).days[0]?.totals[0].requests === 2, 'the count')
  const { text } = await me(an.key)
  const said = JSON.parse(text)
  assert.deepEqual([said.name, said.forms], ['Mira', [{ form: 'anthropic', kind: 'key' }, { form: 'chat', kind: 'key' }]])
  assert.deepEqual(said.days.map(({ totals }) => totals), [[{ model: 'm1', kind: null, fresh: 6, cached: 0, written: 0, output: 8, requests: 2, notCounted: 0 }]])
  assert.deepEqual(Object.keys(said).sort(), ['days', 'forms', 'ledger', 'limited', 'name'])
  for (const hidden of ['Work key', 'Second key', 'Off model', 'Bo', '"a1"', '127.0.0', PROVIDER_KEY]) assert.ok(!text.includes(hidden), hidden)
  for (const method of ['GET', 'DELETE']) {
    assert.equal((await me(own.key, { from: OWN, method })).status, 404)
    assert.equal((await me(newKey().key, { from: OWN, method })).status, 401)
  }
})

test('a guest is served by keys and local models only, and the hub’s own computers by every kind', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const own = newKey()
  w.desk.store.saveCallers([{ id: 'c1', name: 'desk', hash: own.hash, device: { id: 'nOWN', user: '7' } }])
  for (const [kind, status] of [['key', 200], ['local', 200], ['plan', 403], ['later', 403]]) {
    w.desk.store.saveAccounts([account(w.provider.address, { kind })])
    assert.equal((await w.message(an.key)).status, status, kind)
    assert.equal((await w.message(own.key, { from: OWN })).status, 200)
  }
})

test('a guest hears the model of the first account that serves guests, and the hub’s own computers that of the first account', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const ask = w.own()
  const asked = async answer => JSON.parse((await answer).text).model
  const [guest, own] = [() => asked(w.message(an.key, { method: 'GET', path: '/legan/model', body: '' })), () => asked(ask({ method: 'GET', path: '/legan/model', body: '' }))]
  const later = account(w.provider.address, { id: 'a0', kind: 'later', label: 'Mine', models: ['of-the-owner'] })
  w.desk.store.saveAccounts([later, account(w.provider.address, { models: ['for-everyone'] })])
  assert.deepEqual([await guest(), await own()], ['for-everyone', 'of-the-owner'])
  w.desk.store.saveAccounts([later])
  assert.deepEqual([await guest(), await own()], [null, 'of-the-owner'])
  assert.deepEqual(w.provider.requests, [])
})

test('the chat form goes to accounts that answer it, and its stream passes as it is', LINUX, async t => {
  const body = 'data: {"choices":[]}\n\ndata: [DONE]\n\n'
  const w = await world(t, { answer: (_, res) => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(body) })
  const { key } = await w.guest()
  const chat = () => call(w.port, { path: '/v1/chat/completions', key, body: '{"model":"m"}' })
  assert.match((await chat()).text, /OpenAI’s chat form/)
  for (const more of [{ form: 'chat' }, { form: 'responses', also: ['chat'] }, { form: 'anthropic', also: ['chat'] }]) {
    w.desk.store.saveAccounts([account(w.provider.address, more)])
    assert.equal((await chat()).text, body)
    const { path, headers } = w.provider.requests.at(-1)
    assert.deepEqual([path, headers.authorization, headers['x-api-key']], ['/v1/chat/completions', `Bearer ${PROVIDER_KEY}`, undefined])
    assert.equal((await call(w.port, { method: 'GET', path: '/v1/models', key })).status, more.form === 'anthropic' && !more.also ? 403 : 200)
  }
})

test('a new code for a teammate and a device let in drop an earlier "turn off" that Legan kept; what is refused, a limit and a removal don’t', LINUX, async t => {
  const w = await world(t)
  await w.guest({ name: 'Bo' })
  let kept = w.desk.store.settings().turn
  const takes = async () => {
    const said = []
    const api = { hub: { requests: { start: async () => ({ action: 'hub_off', turn: kept }), answer: async body => { said.push(body) } } } }
    const actions = () => ({ off: async () => ({ ok: true, state: 'off', reason: null, lines: [] }) })
    await createHubRequests({ home: w.desk.home, network: null, api, log: () => {}, platform: 'linux', actions }).take({ request: 'hrq_1' })
    return said[0]
  }
  assert.equal((await w.desk.run(['invite', 'Bo'])).code, 1)
  assert.equal((await w.desk.run(['allow', 'nobody'])).code, 1)
  assert.equal((await w.desk.run(['limit', 'Bo', '--requests', '5'])).code, 0)
  assert.equal((await w.desk.run(['forget', 'Bo'])).code, 0)
  assert.deepEqual(await takes(), { request: 'hrq_1', done: true })
  for (const lets of [() => w.desk.run(['invite', 'An']), () => w.desk.run(['allow', 'nown']), () => w.desk.run(['allow', 'nbo', '--for', 'Bo'])]) {
    kept = w.desk.store.settings().turn
    assert.equal((await lets()).code, 0)
    assert.deepEqual(await takes(), { request: 'hrq_1', failed: 'turned_on_since' })
  }
  const { on, port, owner } = w.desk.store.settings()
  assert.deepEqual([on, port, owner], [true, w.port, 'Mira'])
})

test('invite says what a code opens, takes a name once, keeps at most 20 open and stores no code', LINUX, async t => {
  const w = await world(t)
  w.desk.store.saveSettings({ on: true, port: w.port })
  const first = await w.desk.run(['invite', 'An'], { input: ['Mira'] })
  const code = /lgi_[\w-]+/.exec(first.said)[0]
  assert.ok(first.said.indexOf('every key and local model of this hub that is on, until you remove them') < first.said.indexOf(code))
  assert.equal(first.said.split(code).length, 2)
  assert.equal(w.desk.store.settings().owner, 'Mira')
  const second = await w.desk.run(['invite', 'an'])
  assert.deepEqual([second.code, /already has a computer or an open invitation named “an”/.test(second.said)], [1, true])
  for (let i = 2; i <= 20; i++) await w.invite(`An ${i}`)
  assert.match((await w.desk.run(['invite', 'One more'])).said, /20 open invitations, which is the most/)
  const listed = await w.desk.run(['list'])
  assert.match(listed.said, /Open invitations. Each works once:\n {2}An {2}\(until /)
  const files = readdirSync(w.desk.store.folder, { withFileTypes: true }).filter(one => one.isFile()).map(one => readFileSync(join(w.desk.store.folder, one.name), 'utf8')).join('\n')
  const { secret } = readCode(code)
  for (const text of [listed.said, files, w.lines.join('\n'), redact(`x ${code} y`)]) assert.ok(!text.includes(secret))
  assert.match((await w.desk.run(['forget', 'An'])).said, /The invitation for An is cancelled/)
})

test('a teammate joins with a code, uses the hub, is told when it ends, and can leave', LINUX, async t => {
  const w = await world(t)
  const an = w.computer('an', AN)
  const code = await w.invite()
  const joined = await an.run(['join'], { input: ['yes', code] })
  assert.equal(joined.code, 0, joined.said)
  assert.ok(joined.said.indexOf('The hub’s owner can read what you send and what comes back, and can change the answers. Claude Code on this computer acts on those answers. Join only the hub of someone you would let work on this computer.') < joined.said.indexOf('Join?'))
  assert.match(joined.said, /uses Mira’s hub now/)
  assert.ok(!joined.said.includes(readCode(code).secret))
  const use = an.use()
  assert.deepEqual([use.by, use.name, use.address, use.device], ['code', 'Mira', `${HUB}:${w.port}`, { id: 'nHUB', user: '7' }])
  assert.match((await an.run(['status'])).said, /This computer uses Mira’s hub\./)
  await w.desk.run(['forget', 'An'])
  assert.match((await an.run(['status'])).said, /This computer no longer uses Mira’s hub/)
  const left = await an.run(['leave'])
  assert.match(left.said, /no longer uses Mira’s hub. Its key is deleted/)
  assert.equal(an.use(), null)
  assert.equal((await an.run(['leave'])).code, 1)
})

test('join changes nothing without a yes, a whole code, a hub that answers and a workspace that may use one', LINUX, async t => {
  const w = await world(t)
  const an = w.computer('an', AN)
  const code = await w.invite()
  const far = newInvitation({ name: 'x', address: '100.64.0.9:1' }).code
  for (const [options, why] of [
    [{ input: ['no'] }, /Nothing was changed/], [{ input: ['yes', 'lgi_short'] }, /not a whole code/], [{ input: ['yes', code], hub: false }, /not open for this workspace/],
    [{ input: ['yes', far] }, /doesn’t lead to a computer in Tailscale/], [{ input: ['yes', newInvitation({ name: 'x', address: `${HUB}:${w.port}` }).code] }, /refused this code/],
  ]) {
    const { code: ended, said } = await an.run(['join'], options)
    assert.equal(ended, 1)
    assert.match(said, why)
    assert.equal(an.use(), null)
  }
  const typed = await an.run(['join', code])
  assert.match(typed.said, /may now be in the history/)
  assert.ok(!typed.said.includes(code))
  assert.match((await w.desk.run(['join'], { input: ['yes', code] })).said, /hub on this computer/)
  assert.equal((await an.run(['join'], { input: ['yes', code] })).code, 0)
  assert.match(await new Promise(ok => { const said = []; void hubCommand(an.home, ['join'], line => said.push(line), { platform: 'win32' }).then(() => ok(said.join())) }), /Windows computer can’t use the hub of another person/)
})

test('leaving frees the key on the hub, and the used code lets nobody in again', LINUX, async t => {
  const w = await world(t)
  const an = w.computer('an', AN)
  const code = await w.invite()
  await an.run(['join'], { input: ['yes', code] })
  const { key } = an.use()
  await an.run(['leave'])
  assert.equal((await w.message(key)).status, 401)
  await sleep(100)
  for (const hash of [hashOf(key), newKey().hash]) assert.equal((await w.enter(code, { hash })).status, 401)
})

test('the runner keeps a hub that came by a code when Legan names none, and one press replaces it', LINUX, async t => {
  const w = await world(t)
  const an = w.computer('an', AN)
  await an.run(['join'], { input: ['yes', await w.invite()] })
  const before = an.use()
  let own = null
  const api = { hub: { wanted: async () => ({ rev: own ? 'r2' : 'r1', callers: [], join: own }), offer: async () => ({ state: 'offered' }), answer: async () => ({ state: 'refused' }) } }
  const lines = []
  const joins = createHubJoin({ home: an.home, api, network: { ...an.network, whois: async at => ({ ...w.devices[at], user: '8' }) }, log: line => lines.push(line), lookMs: 20 })
  t.after(() => joins.close())
  await joins.start()
  joins.heard('r1')
  await eventually(() => joins.facts().rev === 'r1', 'the first round')
  await sleep(50)
  assert.deepEqual(an.use(), before)
  own = { id: 'join_1', state: 'asked', hash: null, hub: { name: 'Laptop', address: `${BO}:20000` } }
  joins.heard('r2')
  await eventually(() => an.use()?.join === 'join_1', 'the press to win')
  assert.match(lines.join('\n'), /uses the hub on Laptop now, and no longer a teammate’s/)
  await eventually(async () => (await w.message(before.key)).status === 401, 'the earlier hub to know')
})

test('a computer that was removed says so once, keeps its key and asks less often', LINUX, async t => {
  const w = await world(t)
  const an = w.computer('an', AN)
  await an.run(['join'], { input: ['yes', await w.invite()] })
  const ending = new AbortController()
  t.after(() => ending.abort())
  const lines = []
  const visit = createVisit({ home: an.home, network: an.network, api: NO_API, log: line => lines.push(line), signal: ending.signal, lookMs: 20, everyMs: 20, refusedMs: 60_000 })
  await eventually(() => visit.facts()?.state === 'answers', 'the first answer')
  assert.deepEqual(visit.facts().forms, [{ form: 'anthropic', kind: 'key' }])
  await w.desk.run(['forget', 'An'])
  await eventually(() => visit.facts().state === 'refused', 'the refusal')
  await sleep(300)
  const refusals = w.lines.filter(line => /refused/.test(line)).length
  assert.deepEqual(lines, ['hub: this computer no longer uses a teammate’s hub.'])
  assert.ok(an.use().key)
  await sleep(200)
  assert.equal(w.lines.filter(line => /refused/.test(line)).length, refusals)
  const near = await openNear({ home: an.home, network: an.network, join: an.use().join, kind: null })
  t.after(() => near.close())
  const answer = await call(new URL(near.address).port, { from: HUB, path: '/v1/messages', key: near.key, headers: { host: new URL(near.address).host }, body: '{}' })
  assert.match(answer.text, /This computer no longer uses Mira’s hub/)
  assert.equal((await near.ended).reason, 'hub_left')
})

test('a device of another person is allowed by name only with --for, and only without a tag', LINUX, async t => {
  const w = await world(t)
  assert.match((await w.desk.run(['allow', 'nan'])).said, /belongs to another person/)
  const { code, said } = await w.desk.run(['allow', 'nan', '--for', 'An'])
  assert.equal(code, 0, said)
  assert.match(said, /every key and local model of this hub that is on/)
  const key = /lgh_[\w-]{43}/.exec(said)[0]
  assert.equal((await w.message(key)).status, 200)
  w.desk.store.saveAccounts([account(w.provider.address, { kind: 'plan' })])
  assert.equal((await w.message(key)).status, 403)
  assert.equal((await call(w.port, { method: 'GET', path: '/hub/me', key })).status, 404)
  assert.match((await w.desk.run(['allow', 'nown', '--for', 'Me'])).said, /your own device/)
  w.devices[BO] = { ...w.devices[BO], tagged: true }
  assert.match((await w.desk.run(['allow', 'nbo', '--for', 'Bo'])).said, /only with a code/)
  assert.match((await w.desk.run(['forget', 'An'])).said, /An \(nan\) can no longer/)
  assert.equal((await w.message(key)).status, 401)
})

test('a list of invitations or guests that can’t be read lets nobody in and stops nobody else', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const code = await w.invite('Bo')
  writeFileSync(join(w.desk.store.folder, 'invites.json'), '{')
  assert.notEqual((await w.enter(code, { from: BO })).status, 200)
  assert.equal((await w.message(an.key)).status, 200)
})

const unread = (store, name) => writeFileSync(join(store.folder, name), '{')

test('joins have places of their own, so the hub answers its computers while they are taken', LINUX, async t => {
  const w = await world(t)
  const ask = w.own()
  const sockets = []
  const knock = () => {
    for (let i = 0; i < 80; i++) {
      const socket = connect({ host: HUB, port: w.port, localAddress: BO }).on('error', () => {})
      socket.write('POST /hub/join HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\n')
      sockets.push(socket)
    }
  }
  knock()
  const more = setInterval(knock, 700)
  t.after(() => {
    clearInterval(more)
    for (const socket of sockets) socket.destroy()
  })
  const seen = []
  for (let i = 0; i < 12; i++) {
    await sleep(200)
    seen.push((await ask()).status)
  }
  assert.deepEqual(new Set(seen), new Set([200]))
  assert.equal(w.hub.open(), 0)
})

test('teammates share half of the hub’s places, and may still ask about themselves when it is full', LINUX, async t => {
  const w = await world(t, { answer: () => new Promise(() => {}) })
  const [an, bo] = [await w.guest(), await w.guest({ name: 'Bo', from: BO })]
  const ask = w.own()
  for (let i = 0; i < 32; i++) for (const [{ key }, from] of [[an, AN], [bo, BO]]) w.message(key, { from }).catch(() => {})
  await eventually(() => w.provider.requests.length >= 32, 'the places to fill')
  await sleep(200)
  assert.equal(w.hub.open(), 32)
  const more = await w.message(bo.key, { from: BO })
  assert.equal(more.status, 503)
  assert.match(more.text, /as many requests of teammates as it can/)
  assert.equal((await call(w.port, { method: 'GET', path: '/hub/me', key: bo.key, from: BO })).status, 200)
  void ask().catch(() => {})
  await eventually(() => w.provider.requests.length === 33, 'the hub’s own computer to be served')
})

test('a teammate who joined is served again after the hub was off, and the codes nobody used are not', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const [code, late] = [await w.invite('Bo'), await w.invite('Cy')]
  w.desk.store.saveInvitations(w.desk.store.invitations().map(one => one.name === 'Cy' ? { ...one, until: '2020-01-01T00:00:00.000Z' } : one))
  await w.turnOff()
  assert.deepEqual(w.desk.store.invitations().map(({ name }) => name), ['An'])
  assert.equal(w.desk.store.forgotten().length, 2)
  w.desk.store.saveSettings({ ...w.desk.store.settings(), on: true })
  await sleep(100)
  assert.equal((await w.message(an.key)).status, 200)
  for (const each of [code, late]) assert.equal((await w.enter(each, { from: BO })).status, 401)
})

test('turning the hub off goes on when a list can’t be read, and says which codes it left', LINUX, async t => {
  const w = await world(t, { start: false })
  w.desk.store.mark([])
  unread(w.desk.store, 'invites.json')
  const { code, said } = await w.turnOff()
  assert.equal(code, 1)
  assert.match(said, /The hub is off\..*may work again when you turn it on.*invites\.json can’t be read/s)
  assert.equal(w.desk.store.settings().on, false)
  writeFileSync(join(w.desk.store.folder, 'invites.json'), '{"invitations":[]}')
  const { invitation } = newInvitation({ name: 'An', address: `${HUB}:20000` })
  w.desk.store.saveInvitations([invitation])
  const again = await w.turnOff()
  assert.deepEqual([again.code, /Codes that nobody had used yet no longer work/.test(again.said)], [0, true])
  assert.doesNotMatch((await w.turnOff()).said, /Codes/)
})

test('a used code stays used when the clock goes ahead and comes back', LINUX, async t => {
  const w = await world(t)
  const first = await w.invite()
  assert.equal((await w.enter(first)).status, 200)
  await w.guest({ name: 'An 2' })
  await w.desk.run(['forget', 'An 2'])
  const real = Date.now
  t.after(() => { Date.now = real })
  Date.now = () => real() + 25 * 3600_000
  await sleep(150)
  Date.now = real
  assert.equal((await w.enter(first, { from: BO })).status, 401)
})

test('a computer that was removed from Legan ends the codes nobody used, and keeps its teammates', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const code = await w.invite('Bo')
  const joins = createHubJoin({ home: w.desk.home, api: {}, network: w.desk.network, log: line => w.lines.push(line) })
  joins.removed()
  assert.equal((await w.enter(code, { from: BO })).status, 401)
  assert.equal((await w.message(an.key)).status, 200)
  assert.ok(w.lines.includes('hub: the codes that nobody had used no longer work.'))
})

test('a teammate reads nothing about the hub’s accounts, and the owner’s own computer still does', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const ask = w.own()
  const org = { 'anthropic-organization-id': 'org-1', 'openai-organization': 'org-1', 'openai-project': 'proj-1' }
  for (const [answer, words] of [
    [(_, res) => res.writeHead(401).end('{}'), /An account on the hub was refused by its provider/],
    [(_, res) => res.writeHead(302, { location: 'http://127.0.0.1:1' }).end(), /An account on the hub can’t be used now/],
    [(_, res) => res.writeHead(500, { 'content-encoding': 'gzip' }).end('x'), /The provider of an account on the hub answered with the error 500/],
    [(req) => req.socket.destroy(), /The hub got no answer from an account/],
  ]) {
    w.provider.answer = answer
    const [theirs, mine] = [await w.message(an.key), await ask()]
    assert.match(theirs.text, words)
    assert.equal(theirs.text.includes('Work key'), false)
    assert.match(mine.text, /Work key/)
    assert.equal(theirs.status, mine.status)
  }
  w.provider.answer = (_, res) => res.writeHead(200, { ...org, 'anthropic-ratelimit-requests-remaining': '9' }).end('{}')
  const [theirs, mine] = [await w.message(an.key, { headers: org }), await ask({ headers: org })]
  const [asTeammate, asOwner] = w.provider.requests.slice(-2)
  for (const name of Object.keys(org)) {
    assert.deepEqual([theirs.headers[name], asTeammate.headers[name]], [undefined, undefined], name)
    assert.deepEqual([mine.headers[name], asOwner.headers[name]], [org[name], org[name]], name)
  }
  assert.equal(theirs.headers['anthropic-ratelimit-requests-remaining'], '9')
})

test('leaving a hub that already ended the access says only that', LINUX, async t => {
  const w = await world(t)
  const an = w.computer('an', AN)
  await an.run(['join'], { input: ['yes', await w.invite()] })
  await w.desk.run(['forget', 'An'])
  const { code, said } = await an.run(['leave'])
  assert.equal(code, 0)
  assert.match(said, /no longer uses Mira’s hub/)
  assert.doesNotMatch(said, /didn’t answer/)
})

test('a join that replaces a hub says when that one didn’t answer', LINUX, async t => {
  const w = await world(t)
  const an = w.computer('an', AN)
  await an.run(['join'], { input: ['yes', await w.invite()] })
  const use = an.use()
  hubUse(an.home).save({ ...use, name: 'Bo', address: `${HUB}:1` })
  const { code, said } = await an.run(['join'], { input: ['yes', await w.invite('An 2')] })
  assert.equal(code, 0, said)
  assert.match(said, /uses Mira’s hub now.*Bo’s hub didn’t answer, so its owner may still see this computer/s)
})

test('forgetting ends the computers first, whichever other list can’t be read', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const ask = w.own()
  const guests = readFileSync(join(w.desk.store.folder, 'guests.json'), 'utf8')
  unread(w.desk.store, 'invites.json')
  const { code, said } = await w.desk.run(['forget', 'An'])
  assert.equal(code, 0)
  assert.match(said, /An \(nan\) can no longer use this hub.*invites\.json can’t be read/s)
  assert.equal((await w.message(an.key)).status, 401)
  assert.equal((await w.desk.run(['forget', 'Dora'])).code, 1)
  unread(w.desk.store, 'guests.json')
  assert.match((await w.desk.run(['forget', 'nown'])).said, /nown can no longer use this hub/)
  assert.equal((await ask()).status, 503)
  writeFileSync(join(w.desk.store.folder, 'guests.json'), guests)
  assert.equal((await ask()).status, 401)
})

test('while the list of ended access can’t be read, no teammate with a code is served and the owner’s computer is', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const ask = w.own()
  assert.equal((await w.message(an.key)).status, 200)
  const whole = readFileSync(join(w.desk.store.folder, 'forgotten.json'), 'utf8')
  unread(w.desk.store, 'forgotten.json')
  assert.equal((await w.message(an.key)).status, 503)
  assert.equal((await ask()).status, 200)
  assert.equal(w.desk.store.guests().length, 1)
  assert.match((await w.desk.run(['list'])).said, /forgotten\.json can’t be read\. It says who may no longer use this hub, so don’t move it away\. Fix it\./)
  writeFileSync(join(w.desk.store.folder, 'forgotten.json'), whole)
  assert.equal((await w.message(an.key)).status, 200)
})

test('while a list of teammates can’t be read, a key or a code nobody knows waits, tries are counted, and who was in is in again after it', LINUX, async t => {
  const w = await world(t, { wrong: { max: 4, ms: 60_000 } })
  const { folder } = w.desk.store
  const an = await w.guest()
  const code = await w.invite('Bo')
  assert.equal((await w.message(an.key)).status, 200)
  for (const name of ['guests.json', 'forgotten.json']) {
    const whole = readFileSync(join(folder, name), 'utf8')
    unread(w.desk.store, name)
    const fresh = hubStore(w.desk.home).lists(() => {})
    assert.deepEqual([fresh.unsure(), fresh.callers()], [true, []], 'a hub that starts now')
    assert.equal((await w.enter(code, { from: BO })).status, 503)
    assert.equal((await w.message(newKey().key, { from: BO })).status, 503)
    assert.equal((await w.message(an.key)).status, name === 'guests.json' ? 200 : 503, name)
    writeFileSync(join(folder, name), whole)
    assert.equal((await w.message(an.key)).status, 200)
  }
  assert.equal((await w.message(newKey().key, { from: BO })).status, 429)
  assert.equal((await w.enter(code, { from: BO })).status, 429)
  assert.equal((await w.message(newKey().key)).status, 401)
  await w.desk.run(['forget', 'An'])
  assert.equal((await w.message(an.key)).status, 401)
})

test('a teammate’s computer that Tailscale doesn’t know for a moment is served again after it', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const { [AN]: was } = w.devices
  delete w.devices[AN]
  assert.equal((await w.message(an.key)).status, 503)
  assert.equal((await w.message(newKey().key)).status, 401)
  w.devices[AN] = was
  assert.equal((await w.message(an.key)).status, 200)
})

test('invite and allow --for tell the owner what they can read and who pays', LINUX, async t => {
  const w = await world(t)
  for (const args of [['invite', 'Bo'], ['allow', 'nan', '--for', 'An']]) assert.match((await w.desk.run(args)).said, /You can read every prompt they send through it, and you pay for what they use\. Tell (An|Bo) so\./)
})

test('a teammate’s computer sends its key only while the address belongs to the hub’s device', LINUX, async t => {
  const w = await world(t)
  const an = w.computer('an', AN)
  await an.run(['join'], { input: ['yes', await w.invite()] })
  await w.hub.close({ waitMs: 0 })
  const heard = []
  const other = createServer((req, res) => {
    heard.push(req.url)
    res.end('{}')
  })
  await new Promise(ok => other.listen(w.port, HUB, ok))
  t.after(() => other.close())
  const { [HUB]: was } = w.devices
  for (const now of [{ ...was, id: 'nELSE' }, { ...was, user: '66' }, { ...was, tagged: true }]) {
    w.devices[HUB] = now
    assert.match((await an.run(['status'])).said, /uses Mira’s hub, which doesn’t answer now/)
  }
  const ending = new AbortController()
  t.after(() => ending.abort())
  const visit = createVisit({ home: an.home, network: an.network, api: NO_API, log() {}, signal: ending.signal, lookMs: 20, everyMs: 20 })
  await eventually(() => visit.facts()?.state === 'silent', 'the visit')
  assert.match((await an.run(['leave'])).said, /Mira’s hub didn’t answer/)
  assert.equal(an.use(), null)
  assert.deepEqual(heard, [])
})

test('a hub on a device with a tag is joined, visited and used by a job, until its tag goes', LINUX, async t => {
  const w = await world(t)
  const invitation = await w.invite()
  w.devices[HUB] = { ...w.devices[HUB], tagged: true }
  const an = w.computer('an', AN)
  assert.equal((await an.run(['join'], { input: ['yes', invitation] })).code, 0)
  assert.deepEqual(an.use().device, { id: 'nHUB', user: '7', tag: true })
  const ending = new AbortController()
  t.after(() => ending.abort())
  const visit = createVisit({ home: an.home, network: an.network, api: NO_API, log() {}, signal: ending.signal, lookMs: 20, everyMs: 20 })
  await eventually(() => visit.facts()?.state === 'answers', 'the visit')
  const job = async () => {
    const near = await openNear({ home: an.home, network: an.network, join: an.use().join, kind: null })
    t.after(() => near.close())
    const { host, port } = new URL(near.address)
    return { near, answer: await call(port, { from: HUB, path: '/v1/messages', key: near.key, headers: { host }, body: '{}' }) }
  }
  assert.equal((await job()).answer.status, 200)
  w.devices[HUB] = { ...w.devices[HUB], tagged: false }
  const { near, answer } = await job()
  assert.equal(answer.status, 402)
  assert.equal((await near.ended).reason, 'hub_off')
})

const nowIn = () => new Date().toISOString().slice(0, 10)

function visitOf(t, w, more = {}) {
  const ending = new AbortController()
  t.after(() => ending.abort())
  const an = w.computer('an', AN)
  const told = { sent: [], changes: 0, lines: [], fail: null }
  const api = { hub: { used: async body => {
    if (told.fail) throw told.fail
    told.sent.push(structuredClone(body))
  } } }
  const visit = createVisit({ home: an.home, network: an.network, api, log: line => told.lines.push(line), signal: ending.signal, onChange: () => { told.changes++ }, lookMs: 20, everyMs: 40, silentMs: 20, ...more })
  return { an, told, visit }
}

test('a teammate’s computer reports the hub it uses, when it falls silent and when it ends', LINUX, async t => {
  const w = await world(t)
  const { an, told, visit } = visitOf(t, w)
  await eventually(() => visit.uses().uses === null, 'the first look')
  await an.run(['join'], { input: ['yes', await w.invite()] })
  const mark = an.use().join
  await eventually(() => visit.uses().uses, 'the hub to be reported')
  assert.deepEqual(visit.uses(), { uses: { mark, name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] } })
  const { changes } = told
  await sleep(150)
  assert.equal(told.changes, changes)
  await w.hub.close({ waitMs: 0 })
  await eventually(() => visit.uses().uses.state === 'silent', 'the silence')
  assert.deepEqual(visit.uses(), { uses: { mark, name: 'Mira', state: 'silent' } })
  await an.run(['leave'])
  await eventually(() => visit.uses().uses === null, 'the end')
  assert.equal(told.changes, changes + 2)
  assert.equal(JSON.stringify([told, visit.uses()]).includes('lgh_'), false)
})

test('a teammate’s computer counts as out after three refusals, stays out through a silence, and is back with an answer', LINUX, async t => {
  const w = await world(t)
  const answers = []
  const asked = []
  let status = 200
  const far = createServer((req, res) => {
    asked.push(performance.now())
    const now = answers.shift() ?? status
    if (now === 0) return req.socket.destroy()
    res.writeHead(now).end('{"forms":[]}')
  })
  await new Promise(ok => far.listen(0, HUB, ok))
  t.after(() => far.close())
  const { an, told, visit } = visitOf(t, w, { silentMs: 60, everyMs: 60, refusedMs: 150 })
  hubUse(an.home).save({ join: 'guest_1', by: 'code', name: 'Mira', address: `${HUB}:${far.address().port}`, device: { id: 'nHUB', user: '7' }, key: newKey().key })
  const state = () => visit.uses().uses?.state
  const seen = []
  const watching = setInterval(() => { if (state() !== seen.at(-1)) seen.push(state()) }, 2)
  t.after(() => clearInterval(watching))
  await eventually(() => state() === 'answers', 'the first answer')
  answers.push(401, 200, 401, 0, 401, 200)
  await eventually(() => !answers.length && state() === 'answers', 'refusals that are too few')
  assert.equal(seen.includes('refused'), false)
  assert.deepEqual(told.lines, [])
  const before = asked.length
  status = 401
  await eventually(() => state() === 'refused', 'the end')
  assert.equal(asked.length - before, 3)
  assert.ok(asked.at(-1) - asked.at(-3) >= 110)
  assert.deepEqual(told.lines, ['hub: this computer no longer uses a teammate’s hub.'])
  answers.push(0, 503)
  await eventually(() => !answers.length, 'a silence')
  await sleep(50)
  assert.equal(state(), 'refused')
  status = 200
  await eventually(() => state() === 'answers', 'the way back')
  assert.equal(told.lines.at(-1), 'hub: this computer uses a teammate’s hub again.')
})

test('jobs that ask about the hub at once make one refusal count once', LINUX, async t => {
  const w = await world(t)
  let status = 200
  let asked = 0
  const far = createServer((req, res) => {
    asked++
    res.writeHead(status).end('{"forms":[]}')
  })
  await new Promise(ok => far.listen(0, HUB, ok))
  t.after(() => far.close())
  const { an, told, visit } = visitOf(t, w, { silentMs: 60_000, everyMs: 60_000 })
  hubUse(an.home).save({ join: 'guest_1', by: 'code', name: 'Mira', address: `${HUB}:${far.address().port}`, device: { id: 'nHUB', user: '7' }, key: newKey().key })
  await eventually(() => visit.uses().uses?.state === 'answers', 'the first answer')
  status = 401
  const before = asked
  for (let n = 0; n < 4; n++) await visit.askNow()
  assert.ok(asked - before >= 4)
  assert.deepEqual([visit.uses().uses.state, told.lines], ['silent', []])
})

test('a teammate’s computer sends its own count to its own account, each day again only when it changed', LINUX, async t => {
  const w = await world(t, { answer: (_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ model: 'm', usage: { input_tokens: 5, output_tokens: 7 } })) })
  const { an, told } = visitOf(t, w)
  told.fail = new Unreachable('Legan can’t be reached.')
  await an.run(['join'], { input: ['yes', await w.invite()] })
  const { key, join: mark } = an.use()
  await w.message(key, { from: HUB })
  await eventually(() => told.lines.some(line => /own count waits/.test(line)), 'the count to wait')
  told.fail = null
  await eventually(() => told.sent.length, 'the count')
  const [{ ledger, ...first }] = told.sent
  assert.match(ledger, /^[\w-]{8,64}$/)
  assert.deepEqual(first, { mark, name: 'Mira', days: [{ day: nowIn(), totals: [{ model: 'm', kind: null, fresh: 5, cached: 0, written: 0, output: 7, requests: 1, notCounted: 0 }] }] })
  await sleep(150)
  assert.equal(told.sent.length, 1)
  told.fail = new Refused(400, 'invalid_request', 'Not this.')
  await w.message(key, { from: HUB })
  await eventually(() => told.lines.some(line => /didn’t take/.test(line)), 'the refusal')
  await sleep(120)
  assert.equal(told.lines.filter(line => /didn’t take/.test(line)).length, 1)
  told.fail = null
  await w.message(key, { from: HUB })
  await eventually(() => told.sent.length === 2, 'the later count')
  assert.equal(told.sent[1].days[0].totals[0].requests, 3)
})

test('a count for one’s own account holds no stored value, and models without a name are counted together', async () => {
  const count = { kind: null, fresh: 1, cached: 2, written: 3, output: 4, requests: 5, notCounted: 0 }
  const sent = []
  const tell = createTelling({ home: { secrets: () => ['qzqz-made-up-value'] }, api: { hub: { used: async body => sent.push(body) } }, log() {} })
  await tell({ join: 'guest_1', name: 'Mira qzqz-made-up-value' }, { ledger: 'ledger-one', days: [{ day: '2027-01-02', totals: [{ model: 'm', ...count }, { model: 'a-qzqz-made-up-value', ...count }, { model: 'qzqz-made-up-value', ...count }] }] })
  assert.deepEqual(sent, [{ mark: 'guest_1', name: 'Mira [redacted]', ledger: 'ledger-one', days: [{ day: '2027-01-02', totals: [{ model: 'm', ...count }, { model: 'other', kind: null, fresh: 2, cached: 4, written: 6, output: 8, requests: 10, notCounted: 0 }] }] }])
})

test('a teammate’s computer tells its own account when its limit starts again, and nothing else of it', LINUX, async t => {
  const w = await world(t, { answer: (_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ model: 'm', usage: { input_tokens: 5, output_tokens: 7 } })) })
  const { an, visit } = visitOf(t, w)
  await an.run(['join'], { input: ['yes', await w.invite()] })
  await eventually(() => visit.uses().uses, 'the hub to be reported')
  assert.equal('limited' in visit.uses().uses, false)
  assert.equal((await w.desk.run(['limit', 'An', '--tokens', '12', '--per', 'day'])).code, 0)
  await w.message(an.use().key, { from: HUB })
  await eventually(() => visit.uses().uses.limited, 'the reached limit')
  const { limited, state } = visit.uses().uses
  const [now, until] = [new Date(), new Date(limited.until)]
  assert.deepEqual([state, Object.keys(limited), until.getHours(), until > now, until - now <= 25 * 3600_000], ['answers', ['until'], 0, true, true])
  await w.desk.run(['limit', 'An', '--none'])
  await eventually(() => !visit.uses().uses.limited, 'the end of the limit')
})

test('Legan hears of a reached limit before the job that met it ends', LINUX, async t => {
  const w = await world(t, { answer: (_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ model: 'm', usage: { input_tokens: 5, output_tokens: 7 } })) })
  const { an, told, visit } = visitOf(t, w, { everyMs: 3600_000 })
  await an.run(['join'], { input: ['yes', await w.invite()] })
  await eventually(() => visit.uses().uses, 'the hub to be reported')
  await w.desk.run(['limit', 'An', '--tokens', '12', '--per', 'day'])
  const { changes } = told
  const job = async () => {
    const near = await openNear({ home: an.home, join: an.use().join, kind: 'document', network: an.network, onLimit: visit.askNow })
    const seen = near.ended.then(fact => ({ fact, limited: visit.uses().uses.limited, changes: told.changes }))
    const { port, host } = new URL(near.address)
    const { status } = await call(port, { from: HUB, path: '/v1/messages', key: near.key, headers: { host }, body: '{}' })
    await near.close()
    return { status, ...await seen }
  }
  const first = await job()
  assert.deepEqual([first.status, first.fact, first.limited], [200, null, undefined])
  const second = await job()
  assert.deepEqual([second.status, second.fact.reason, second.changes], [402, 'plan_limit', changes + 1])
  assert.equal(new Date(second.limited.until).getTime(), new Date(second.fact.until).getTime())
  await sleep(100)
  assert.equal(told.changes, changes + 1)
})

test('a hub tells a teammate the count of its last 31 days, today included, and their computer takes each of them', LINUX, async t => {
  const zone = process.env.TZ
  t.after(() => zone === undefined ? delete process.env.TZ : process.env.TZ = zone)
  const count = { fresh: 1, cached: 0, written: 0, output: 1, requests: 1, notCounted: 0 }
  const guests = createGuests({ store: { settings: () => ({}) }, accounts: () => [], log() {}, totals: async ({ from }) => ({ ledger: 'ledger-one', days: Object.fromEntries(all.filter(day => day >= from).map(day => [day, [{ caller: 'guest_an', account: 'a1', model: 'm', kind: null, ...count }]])) }) })
  let all = []
  const far = createServer((req, res) => void guests.me(req, res, { id: 'guest_an' }))
  await new Promise(ok => far.listen(0, HUB, ok))
  t.after(() => far.close())
  for (const place of ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    process.env.TZ = place
    const now = new Date()
    all = Array.from({ length: 40 }, (_, ago) => {
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago, 12)
      return [at.getFullYear(), at.getMonth() + 1, at.getDate()].map(part => String(part).padStart(2, '0')).join('-')
    })
    const told = JSON.parse((await call(far.address().port, { method: 'GET', path: '/hub/me' })).text)
    assert.deepEqual(told.days.map(({ day }) => day), all.slice(0, TOLD_DAYS), place)
    const heard = await askHub({ address: `${HUB}:${far.address().port}`, key: 'lgh_made-up' }, async () => true)
    assert.deepEqual(heard.days.map(({ day }) => day), all.slice(0, TOLD_DAYS), place)
  }
  assert.equal(TOLD_DAYS, 31)
})

test('what another person’s hub says is read by its shape, and the rest is left out', LINUX, async t => {
  const count = { fresh: 1, cached: 0, written: 0, output: 1, requests: 1, notCounted: 0 }
  const far = createServer((req, res) => req.resume() && res.end(JSON.stringify({ name: 7, ledger: 'short', limited: { until: 'soon' }, forms: [{ form: 'shell', kind: 'key' }, { form: 'chat', kind: 'local' }], days: [
    { day: nowIn(), totals: [{ model: 'm\u202e ', kind: null, ...count }, { model: 'm', kind: null, ...count, fresh: 9 }, { model: ' ', kind: null, ...count }, { model: 'n', kind: null, ...count, requests: 0 }, { model: 'n', kind: null, ...count, notCounted: 2 }] },
    { day: 'today', totals: [] },
  ] })))
  await new Promise(ok => far.listen(0, HUB, ok))
  t.after(() => far.close())
  const heard = await askHub({ address: `${HUB}:${far.address().port}`, key: 'lgh_made-up' }, async () => true)
  assert.deepEqual(heard, { state: 'answers', forms: [{ form: 'chat', kind: 'local' }], ledger: null, limited: null, days: [{ day: nowIn(), totals: [{ model: 'm', kind: null, ...count, fresh: 9 }] }] })
})

test('the hub tells its owner’s account who joined with a code, and a removal there ends their access', LINUX, async t => {
  const w = await world(t)
  const [an, bo] = [await w.guest(), await w.guest({ name: 'Bo', from: BO })]
  await w.message(an.key)
  let removed
  const answers = []
  const api = { hub: { wanted: async () => ({ rev: `r${removed?.length ?? 0}`, callers: [], join: null, ...(removed && { removed }) }), answer: async body => void answers.push(body) } }
  const lines = []
  const joins = createHubJoin({ home: w.desk.home, api, network: w.desk.network, log: line => lines.push(line), lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  await joins.start()
  const guests = () => joins.facts().state?.guests
  await eventually(() => guests()?.[0].lastUsedAt, 'the last use')
  assert.deepEqual(guests().map(({ id, name, computer }) => ({ id, name, computer })), [{ id: an.mark, name: 'An', computer: 'nan' }, { id: bo.mark, name: 'Bo', computer: 'nbo' }])
  assert.equal(Date.parse(guests()[0].lastUsedAt) % (15 * 60_000), 0)

  const whole = readFileSync(join(w.desk.store.folder, 'forgotten.json'), 'utf8')
  writeFileSync(join(w.desk.store.folder, 'forgotten.json'), '{')
  await eventually(() => joins.facts().state.guests === undefined, 'the hub to say that it can’t tell')
  removed = [an.mark, 'guest_nobody']
  joins.heard('r2')
  await eventually(() => lines.some(line => /a join waits/.test(line)), 'the removal to wait')
  writeFileSync(join(w.desk.store.folder, 'forgotten.json'), whole)
  await eventually(() => guests()?.length === 1, 'the removal')
  assert.equal(guests()[0].id, bo.mark)
  assert.equal((await w.message(an.key)).status, 401)
  assert.equal((await w.message(bo.key, { from: BO })).status, 200)
  assert.ok(lines.includes('hub: a teammate can no longer use this hub. It was ended in Legan.'))
  assert.deepEqual(answers, [])
})

test('marks and invitations that several processes save at the same moment are all kept', LINUX, async t => {
  const w = await world(t, { start: false })
  const script = `
    import { legan } from ${JSON.stringify(new URL('../home.mjs', import.meta.url).href)}
    import { hubStore } from ${JSON.stringify(new URL('../hub-store.mjs', import.meta.url).href)}
    const [folder, who] = process.argv.slice(1)
    const store = hubStore(legan(folder))
    const until = new Date(Date.now() + 60_000).toISOString()
    for (let n = 0; n < 12; n++) {
      store.mark([who + n])
      store.addInvitation({ id: 'invite_' + who + n, name: who + n, hash: 'a'.repeat(64), made: until, until })
    }
  `
  const names = ['a', 'b', 'c', 'd']
  const codes = await Promise.all(names.map(who => new Promise(ok => spawn(process.execPath, ['--input-type=module', '-e', script, join(w.dir, 'desk'), who], { stdio: 'ignore' }).once('exit', ok))))
  assert.deepEqual(codes, [0, 0, 0, 0])
  const all = names.flatMap(who => Array.from({ length: 12 }, (_, n) => who + n)).sort()
  assert.deepEqual(w.desk.store.forgotten().sort(), all)
  assert.deepEqual(w.desk.store.invitations().map(({ name }) => name).sort(), all)
})

test('a count of a day that Legan doesn’t take is let go, and the next days still go', async () => {
  const total = { model: 'm', kind: null, fresh: 1, cached: 0, written: 0, output: 0, requests: 1, notCounted: 0 }
  for (const status of [400, 413]) {
    const asked = []
    const used = async ({ days: [{ day }] }) => {
      asked.push(day)
      if (day === '2027-01-02') throw new Refused(status, 'refused', 'Not this.')
    }
    const tell = createTelling({ home: { secrets: () => [] }, api: { hub: { used } }, log() {} })
    for (let time = 0; time < 2; time++) await tell({ join: 'guest_1', name: 'Mira' }, { ledger: 'ledger-one', days: ['2027-01-02', '2027-01-03'].map(day => ({ day, totals: [total] })) })
    assert.deepEqual(asked, ['2027-01-02', '2027-01-03'], String(status))
  }
})

const LOCK = new URL('../hub-lock.mjs', import.meta.url).href

async function holding(t, folder, ms) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { existsSync, readFileSync, writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    import { withLists } from ${JSON.stringify(LOCK)}
    const file = join(${JSON.stringify(folder)}, 'forgotten.json')
    if (!existsSync(file)) writeFileSync(file, '{"joins":[]}')
    withLists(${JSON.stringify(folder)}, () => {
      const { joins } = JSON.parse(readFileSync(file, 'utf8'))
      process.stdout.write('read')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms})
      writeFileSync(file, JSON.stringify({ joins: [...joins, 'slow'] }))
    })
  `], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  const ended = new Promise(ok => child.once('exit', ok))
  await Promise.race([new Promise(ok => child.stdout.once('data', ok)), ended.then(code => assert.fail(`the holder ended with ${code}`))])
  return { ended, kill: () => { child.kill('SIGKILL'); return ended } }
}

test('a process that takes long between reading and saving the ended access loses nothing, its own or another’s', LINUX, async t => {
  const w = await world(t, { start: false })
  w.desk.store.mark(['first'])
  const slow = await holding(t, w.desk.store.folder, 400)
  w.desk.store.mark(['second'])
  assert.equal(await slow.ended, 0)
  assert.deepEqual(w.desk.store.forgotten(), ['first', 'slow', 'second'])
})

test('a lock of a process that ended, or whose number another process has now, is taken over', ciOnly(LINUX), async t => {
  const w = await world(t, { start: false })
  w.desk.store.mark(['first'])
  await (await holding(t, w.desk.store.folder, 60_000)).kill()
  w.desk.store.mark(['second'])
  const [last] = readdirSync(w.desk.store.folder).filter(name => name.startsWith('lists.lock.'))
  writeFileSync(join(w.desk.store.folder, last), JSON.stringify({ pid: process.ppid, start: 'an earlier start' }))
  w.desk.store.mark(['third'])
  assert.deepEqual(w.desk.store.forgotten(), ['first', 'second', 'third'])
  assert.equal(readdirSync(w.desk.store.folder).filter(name => name.startsWith('lists.')).length, 1)
})

test('a lock holds its process and its start', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'legan-hub-lock-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = join(folder, 'lists.lock.1')
  const started = Date.parse('Sat Dec 26 10:00:00 2026 UTC')
  const taken = (holder, now) => {
    writeFileSync(file, JSON.stringify({ pid: process.pid, start: null, ...holder }))
    try {
      return withLists(folder, () => true, { waitMs: 60, startOf: () => now })
    } catch (error) {
      assert.ok(error instanceof Busy)
      return false
    } finally {
      for (const name of readdirSync(folder)) rmSync(join(folder, name))
    }
  }
  assert.equal(taken({ started }, 'Sat Dec 26 10:00:05 2026'), true)
  for (const now of ['Sat Dec 26 10:00:00 2026', 'Sat Dec 26 10:00:02 2026', 'Sat Dec 26 09:59:00 2026', undefined]) assert.equal(taken({ started }, now), false, `${now}`)
  assert.equal(taken({}, 'Sat Dec 26 10:00:05 2026'), false)
  assert.equal(taken({ started }, null), true)
  let saved = null
  withLists(folder, () => { saved = JSON.parse(readFileSync(file, 'utf8')) }, { startOf: () => undefined })
  assert.deepEqual([saved.pid, saved.start], [process.pid, null])
  assert.ok(Math.abs(saved.started - (Date.now() - process.uptime() * 1000)) < 2000)
})

test('while another process holds the lists, a command fails and says that nothing was saved, and the runner tries again', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  const lines = []
  const api = { hub: { wanted: async () => ({ rev: 'r1', callers: [], join: null, removed: [an.mark] }) } }
  const joins = createHubJoin({ home: w.desk.home, api, network: w.desk.network, log: line => lines.push(line), lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  await joins.start()
  await eventually(() => joins.facts().state?.guests?.length === 1, 'the teammate')
  const slow = await holding(t, w.desk.store.folder, 60_000)
  const { code, said } = await w.desk.run(['forget', 'An'])
  assert.equal(code, 1)
  assert.match(said, /^Nothing was saved, because another Legan process is still changing who may use this hub\. Try again\.$/)
  assert.equal((await w.desk.run(['invite', 'Bo'])).code, 1)
  joins.heard('r1')
  await eventually(() => lines.some(line => /a join waits: Nothing was saved/.test(line)), 'the runner to wait')
  assert.deepEqual([w.desk.store.forgotten(), joins.facts().state.guests.length, lines.some(line => /can no longer use/.test(line))], [[], 1, false])
  assert.equal((await w.message(an.key)).status, 200)
  await slow.kill()
  await eventually(() => joins.facts().state.guests.length === 0, 'the removal')
  assert.ok(lines.includes('hub: a teammate can no longer use this hub. It was ended in Legan.'))
  assert.equal((await w.message(an.key)).status, 401)
})

test('removing a hub that teammates used leaves nothing of it, also the lists file of a process killed while it waited after the write was renamed', LINUX, async t => {
  const w = await world(t)
  const an = await w.guest()
  assert.equal((await w.message(an.key)).status, 200)
  await w.guest({ name: 'Bo', from: BO })
  await w.invite('Cy')
  assert.equal((await w.desk.run(['forget', 'Bo'])).code, 0)
  const { folder } = w.desk.store
  const slow = await holding(t, folder, 60_000)
  const next = spawn(process.execPath, ['--input-type=module', '-e', `import { withLists } from ${JSON.stringify(LOCK)}; withLists(${JSON.stringify(folder)}, () => {}, { waitMs: 60_000 })`], { stdio: 'ignore' })
  t.after(() => next.kill('SIGKILL'))
  const waits = () => readdirSync(folder).filter(name => /^lists\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/.test(name)).length === 1
  await eventually(waits, 'the next one to wait')
  const ended = new Promise(ok => next.once('exit', ok))
  next.kill('SIGKILL')
  await Promise.all([ended, slow.kill()])
  await w.hub.close({ waitMs: 0 })
  assert.ok(waits())
  for (const name of ['invites.json', 'guests.json', 'forgotten.json']) assert.ok(existsSync(join(folder, name)), name)
  assert.ok(readdirSync(folder).some(name => name.startsWith('lists.lock.')))
  assert.equal(await removeHub(w.desk.home, { platform: 'linux', userHome: join(w.dir, 'person'), run: async () => ({ failed: true, stdout: '' }), tryMs: 1, env: {} }), true)
  assert.deepEqual(readdirSync(w.desk.home.home), ['runner.json'])
})

function heldAsOwn({ folder }) {
  const isText = value => typeof value === 'string' && value !== ''
  const isCaller = caller => isText(caller?.id) && isText(caller.name) && /^[0-9a-f]{64}$/.test(caller.hash) && isText(caller.device?.id) && isText(caller.device.user)
  return ['callers.json', 'joined.json'].flatMap(name => existsSync(join(folder, name)) ? JSON.parse(readFileSync(join(folder, name), 'utf8')).callers.filter(isCaller) : []).map(({ name }) => name)
}

test('teammates are kept in a list of their own, apart from the owner’s computers, however they were let in', LINUX, async t => {
  const w = await world(t)
  const allow = async (...args) => /lgh_[\w-]{43}/.exec((await w.desk.run(['allow', ...args])).said)[0]
  const [own, an] = [await allow('nown'), await allow('nan', '--for', 'An')]
  const bo = await w.guest({ name: 'Bo', from: BO })
  assert.deepEqual(heldAsOwn(w.desk.store), ['nown'])
  assert.deepEqual(w.desk.store.guests().map(({ name, computer, by }) => [name, computer, by]), [['An', 'nan', 'command'], ['Bo', 'nbo', undefined]])
  const answers = async () => [await w.message(own, { from: OWN }), await w.message(an), await w.message(bo.key, { from: BO })].map(({ status }) => status)
  assert.deepEqual(await answers(), [200, 200, 200])
  w.desk.store.saveCallers(w.desk.store.callers())
  w.desk.store.saveSettings({ on: true, port: w.port })
  assert.deepEqual(await answers(), [200, 200, 200])
  w.desk.store.saveSettings({ on: true, port: w.port, owner: 'Mira' })
  assert.match((await w.desk.run(['list'])).said, /An, on nan/)
  assert.match((await w.desk.run(['allow', 'nan', '--for', 'An two'])).said, /can already use this hub/)
  const byCode = await w.guest({ name: 'Cy' })
  assert.deepEqual([(await w.message(an)).status, (await w.message(byCode.key)).status], [200, 200], 'a code for the same computer ends no other access of it')
  assert.match((await w.desk.run(['forget', 'An'])).said, /An \(nan\) can no longer/)
  await eventually(() => !w.desk.store.guests().some(({ name }) => name === 'An'), 'the entry to go')
  assert.deepEqual([(await w.message(an)).status, (await w.message(byCode.key)).status], [401, 200])
  assert.equal(await allow('nan', '--for', 'An').catch(() => null), null, 'the computer is still here by its code')
})

test('an ended access stays ended, however many end after it, and also when a list can’t be read', LINUX, async t => {
  const w = await world(t, { start: false })
  const { store } = w.desk
  const entry = (id, more) => ({ id, name: id, hash: hashOf(id), device: { id: `n${id}`, user: '8' }, ...more })
  store.saveGuests([entry('guest_an', { invite: 'invite_an' }), entry('tool', { by: 'command', computer: 'nan' }), entry('guest_bo', { invite: 'invite_bo' })])
  store.saveJoined([entry('join_1'), entry('join_2')])
  store.mark(['invite_an', 'tool', 'join_1'])
  const here = () => hubStore(w.desk.home).lists(() => {}).callers().map(({ id }) => id)
  assert.deepEqual(here(), ['join_2', 'guest_bo'])
  const more = Array.from({ length: 620 }, (_, n) => `later_${n}`)
  store.mark(more.slice(0, 610))
  for (const one of more.slice(610)) store.mark([one])
  assert.deepEqual(here(), ['join_2', 'guest_bo'])
  assert.deepEqual(store.forgotten(), [...more.slice(-500), 'invite_an', 'tool', 'join_1'])
  writeFileSync(join(store.folder, 'forgotten.json'), JSON.stringify({ joins: [...JSON.parse(readFileSync(join(store.folder, 'forgotten.json'), 'utf8')).joins, 'join_9'].slice(-500) }))
  assert.deepEqual(here(), ['join_2', 'guest_bo'])
  const before = store.forgotten()
  for (const name of ['joined.json', 'invites.json', 'guests.json']) {
    const file = join(store.folder, name)
    const whole = existsSync(file) ? readFileSync(file, 'utf8') : null
    writeFileSync(file, '{')
    store.mark([`while_${name}`])
    if (whole) writeFileSync(file, whole)
    else rmSync(file)
  }
  assert.deepEqual(store.forgotten().filter(id => !id.startsWith('while_')), before)
  store.saveGuests([])
  store.saveJoined([])
  store.mark(['last'])
  assert.equal(store.forgotten().length, 500)
})

const REMOVED_BY_MAIN = ['hub', 'accounts', 'callers', 'joined', 'forgotten', 'live', 'background', 'seen', 'usage-sent'].map(name => `${name}.json`)
const inHub = store => ({
  read: name => readFileSync(join(store.folder, name), 'utf8'),
  put: (name, text) => writeFileSync(join(store.folder, name), text),
  there: name => existsSync(join(store.folder, name)),
})
const STARTS_ANEW = 'hub: this hub starts without the teammates and codes of the hub that was here before: guests.json was moved to guests.ended.json, invites.json was deleted.'

async function hubOfOldTeammates(t) {
  const w = await world(t)
  const [an, bo] = [await w.guest(), await w.guest({ name: 'Bo', from: BO })]
  const cy = await w.invite('Cy')
  assert.equal((await w.desk.run(['forget', 'Bo'])).code, 0)
  const joins = createHubJoin({ home: w.desk.home, api: { hub: { wanted: async () => ({ rev: null, callers: [], join: null }) } }, network: w.desk.network, log() {}, lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  await joins.start()
  await eventually(() => joins.facts().state?.guests?.length === 1, 'the report')
  const statuses = async () => [(await w.message(an.key)).status, (await w.message(bo.key, { from: BO })).status, (await w.enter(cy, { from: BO, hash: hashOf('cy') })).status]
  const nobody = async () => {
    w.desk.store.saveHeard(moment())
    assert.deepEqual(await statuses(), [401, 401, 401])
    assert.doesNotMatch((await w.desk.run(['list'])).said, /\b(An|Bo|Cy)\b/)
    await eventually(() => !joins.facts().state?.guests?.some(({ id }) => id === an.mark), 'a report without them')
  }
  return { ...w, ...inHub(w.desk.store), store: w.desk.store, an, statuses, nobody }
}

for (const [what, change] of [
  ['', () => {}],
  [' and that ended the access of a computer since', w => w.put('forgotten.json', '{"joins":["join_1"]}')],
]) test(`a hub that was removed${what} starts without its old teammates, and keeps their list aside`, LINUX, async t => {
  const w = await hubOfOldTeammates(t)
  const first = w.read('guests.json')
  const kept = ['hub.json', 'accounts.json', 'live.json'].map(name => [name, w.read(name)])
  for (const name of REMOVED_BY_MAIN) rmSync(join(w.store.folder, name), { force: true })
  for (const [name, text] of kept) w.put(name, text)
  change(w)
  await w.nobody()
  assert.equal(w.read('guests.json'), first)

  const lines = []
  const again = hubStore(w.desk.home, line => lines.push(line))
  again.mark(['join_2'])
  again.mark(['join_3'])
  assert.deepEqual(lines, [STARTS_ANEW])
  assert.deepEqual([w.read('guests.ended.json'), w.there('guests.json'), w.there('invites.json')], [first, false, false])
  await w.nobody()

  const di = await w.guest({ name: 'Di' })
  assert.equal((await w.message(di.key)).status, 200)
  await w.nobody()
  assert.deepEqual([w.store.guests().map(({ name }) => name), w.read('guests.ended.json')], [['Di'], first])

  const second = w.read('guests.json')
  w.put('forgotten.json', '{"joins":[]}')
  assert.equal((await w.message(di.key)).status, 401)
  again.mark(['join_4'])
  assert.deepEqual([w.read('guests.ended.json'), w.there('guests.json'), lines.length], [second, false, 2])
  assert.equal((await w.message(di.key)).status, 401)
})

test('while the list of ended access can’t be read, the lists of teammates stay as they are and nobody is let in', LINUX, async t => {
  const w = await hubOfOldTeammates(t)
  const before = ['guests.json', 'invites.json'].map(name => w.read(name))
  w.put('forgotten.json', '{')
  assert.deepEqual(await w.statuses(), [503, 503, 503])
  for (const args of [['invite', 'Di'], ['allow', 'nan', '--for', 'Di'], ['forget', 'An']]) assert.equal((await w.desk.run(args)).code, 1, args[0])
  assert.throws(() => w.store.mark(['join_2']), /forgotten\.json can’t be read/)
  assert.deepEqual(['guests.json', 'invites.json'].map(name => w.read(name)), before)
  assert.deepEqual([w.read('forgotten.json'), w.there('guests.ended.json')], ['{', false])
  assert.deepEqual(await w.statuses(), [503, 503, 503])
})

test('when the list of old teammates can’t be moved aside, nothing changes, nobody is let in and the command says so', LINUX, async t => {
  const w = await hubOfOldTeammates(t)
  const before = ['guests.json', 'invites.json'].map(name => w.read(name))
  rmSync(join(w.store.folder, 'forgotten.json'))
  mkdirSync(join(w.store.folder, 'guests.ended.json'))
  const { code, said } = await w.desk.run(['invite', 'Di'])
  assert.equal(code, 1)
  assert.match(said, /Nothing was saved, because .*guests\.json is from a hub that was here before and couldn’t be moved to guests\.ended\.json/)
  assert.doesNotMatch(said, /lgi_/)
  assert.deepEqual([['guests.json', 'invites.json'].map(name => w.read(name)), w.there('forgotten.json')], [before, false])
  await w.nobody()
})

test('what changes in the list of computers while another one is let in stays, and both are checked against it', LINUX, async t => {
  const w = await world(t)
  const names = () => w.desk.store.lists(() => {}).guests().map(({ name }) => name)
  const { whois } = w.desk.network
  const meanwhile = act => {
    w.desk.network.whois = async address => {
      w.desk.network.whois = whois
      await act()
      return whois(address)
    }
  }
  const ask = w.own()
  assert.equal((await ask()).status, 200)
  meanwhile(async () => assert.equal((await w.desk.run(['forget', 'nown'])).code, 0))
  assert.equal((await w.desk.run(['allow', 'nan', '--for', 'An'])).code, 0)
  assert.deepEqual([w.desk.store.callers(), names()], [[], ['An']])
  assert.equal((await ask()).status, 401)

  let inner
  meanwhile(async () => { inner = await w.desk.run(['allow', 'nbo', '--for', 'Bo']) })
  const { code, said } = await w.desk.run(['allow', 'nbo', '--for', 'Cy'])
  assert.deepEqual([inner.code, code], [0, 1])
  assert.match(said, /^nbo can already use this hub\./)
  assert.deepEqual(names(), ['An', 'Bo'])

  assert.equal((await w.desk.run(['forget', 'Bo'])).code, 0)
  meanwhile(() => w.desk.store.changeCallers(callers => [...callers, { id: 'c9', name: 'Bo', hash: newKey().hash, device: { id: 'nOTHER', user: '9' } }]))
  assert.equal((await w.desk.run(['allow', 'nbo', '--for', 'Bo'])).code, 1)
  assert.deepEqual([w.desk.store.callers().map(({ id }) => id), names()], [['c9'], ['An']])
})

const MINUTE = 60_000
const ago = (ms, more = {}) => {
  const { wall, up, boot } = moment()
  return { wall: wall - ms, up: up - ms, boot, ...more }
}

function heardIn({ folder }) {
  const file = join(folder, 'forgotten.json')
  const whole = () => JSON.parse(readFileSync(file, 'utf8'))
  return { heard: () => whole().heard, put: heard => writeFileSync(file, JSON.stringify({ joins: whole().joins, ...(heard !== undefined && { heard }) })) }
}

async function hubWithTeammates(t, options) {
  const w = await world(t, options)
  const an = await w.guest()
  const bo = /lgh_[\w-]{43}/.exec((await w.desk.run(['allow', 'nbo', '--for', 'Bo'])).said)[0]
  const own = w.own()
  const statuses = async () => [(await w.message(an.key)).status, (await w.message(bo, { from: BO })).status, (await own()).status]
  return { ...w, ...heardIn(w.desk.store), an, ask: own, statuses }
}

test('a hub answers teammates while it heard from Legan within 60 minutes on both clocks, and its owner’s computers always', LINUX, async t => {
  const w = await hubWithTeammates(t)
  const { wall, up } = moment()
  const cases = [
    ['just now', ago(0), 200],
    ['58 minutes ago', ago(58 * MINUTE, { up: up - Math.min(up, 58 * MINUTE) }), 200],
    ['60 minutes ago', ago(60 * MINUTE), 503],
    ['60 minutes ago by the clock on the wall', ago(0, { wall: wall - 60 * MINUTE }), 503],
    ['60 minutes ago by the computer’s own clock', ago(0, { up: up - 60 * MINUTE }), 503],
    ['later than now by the clock on the wall', ago(0, { wall: wall + 10 * MINUTE }), 503],
    ['later than now by the computer’s own clock', ago(0, { up: up + 10 * MINUTE }), 503],
    ['before the computer started again', ago(0, { boot: 'an-earlier-start' }), 503],
    ['in a start that is not known', ago(0, { boot: null }), 503],
    ['never', undefined, 503],
    ...[null, 'now', 7, [], {}, { wall }, { ...ago(0), wall: String(wall) }, { ...ago(0), up: null }].map(value => [`not readable: ${JSON.stringify(value)}`, value, 503]),
  ]
  for (const [name, heard, status] of cases) {
    w.put(heard)
    assert.deepEqual(await w.statuses(), [status, status, 200], name)
  }
  w.put(ago(0))
  assert.deepEqual(await w.statuses(), [200, 200, 200])
})

test('the hub that waits for Legan says so in its own mark, counts no wrong try and takes the same code later', LINUX, async t => {
  const w = await hubWithTeammates(t, { wrong: { max: 2, ms: 60_000 } })
  const code = await w.invite('Cy')
  w.put(undefined)
  for (let tries = 0; tries < 4; tries++) {
    const refused = await w.message(w.an.key)
    assert.deepEqual([refused.status, refused.headers['x-legan-hub']], [503, 'not_heard'])
    assert.match(refused.text, /has not heard from Legan for 60 minutes, so it answers no teammate now/)
    assert.equal((await w.call({ key: w.an.key, method: 'GET', path: '/hub/me' })).status, 503)
    const knocked = await w.enter(code, { from: BO })
    assert.deepEqual([knocked.status, knocked.text, knocked.headers['x-legan-hub']], [503, '', undefined])
  }
  assert.equal(w.provider.requests.length, 0)
  w.put(ago(0))
  assert.equal((await w.enter(code, { from: BO })).status, 200)
  assert.equal((await w.message(w.an.key)).status, 200)
})

test('the 60 minutes end while the hub runs: the open request is finished, new ones wait, and they are answered again without a new start', LINUX, async t => {
  let finish
  const w = await hubWithTeammates(t, { answer: async (_, res) => {
    res.write('{')
    await new Promise(ok => { finish = ok })
    res.end('}')
  } })
  w.put(ago(0))
  const open = w.message(w.an.key)
  await eventually(() => finish, 'the open request')
  const late = request({ host: HUB, port: w.port, method: 'POST', path: '/v1/messages', localAddress: AN, agent: false, headers: { authorization: `Bearer ${w.an.key}`, 'content-length': 13 } })
  const answered = new Promise((ok, no) => late.once('response', res => { res.resume(); ok(res) }).once('error', no))
  late.write('{"model"')
  await sleep(100)
  w.put(ago(60 * MINUTE))
  late.end(':"m"}')
  const { statusCode, headers } = await answered
  assert.deepEqual([statusCode, headers['x-legan-hub']], [503, 'not_heard'])
  assert.equal((await w.message(w.an.key)).status, 503)
  finish()
  const { status, text } = await open
  assert.deepEqual([status, text, w.provider.requests.length], [200, '{}', 1])
  w.provider.answer = (_, res) => res.end('{}')
  w.put(ago(0))
  assert.equal((await w.message(w.an.key)).status, 200)
})

test('Legan counts as heard once the ended access is on the disk, and again with each later answer that brings nothing new', LINUX, async t => {
  const w = await hubWithTeammates(t)
  const file = join(w.desk.store.folder, 'forgotten.json')
  const lines = []
  let wanted = async () => { throw new Unreachable('no answer') }
  const joins = createHubJoin({ home: w.desk.home, api: { hub: { wanted: () => wanted() } }, network: w.desk.network, log: line => lines.push(line), lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  w.put(undefined)
  await joins.start()
  joins.heard('r1', joins.asking({ hub: joins.facts() }))
  await sleep(100)
  joins.heard(undefined, joins.asking({ hub: joins.facts() }))
  assert.equal(w.heard(), undefined)

  const whole = readFileSync(file, 'utf8')
  writeFileSync(file, '{')
  wanted = async () => ({ rev: 'r1', callers: [], join: null, removed: [w.an.mark] })
  await sleep(100)
  joins.heard(undefined, joins.asking({ hub: joins.facts() }))
  assert.equal(readFileSync(file, 'utf8'), '{')
  assert.equal((await w.message(w.an.key)).status, 503)
  writeFileSync(file, whole)
  await eventually(() => w.heard(), 'the time')
  assert.deepEqual([w.desk.store.forgotten().includes(w.an.mark), await w.statuses()], [true, [401, 200, 200]])

  const first = w.heard()
  await sleep(20)
  joins.heard(undefined, joins.asking({ hub: joins.facts() }))
  await sleep(60)
  assert.deepEqual(w.heard(), first)
  w.put(ago(6 * MINUTE))
  const asked = joins.asking({ hub: joins.facts() })
  joins.heard(undefined, asked)
  assert.deepEqual(w.heard(), asked.at)
  w.put(undefined)
  joins.heard(undefined, { rev: 'r0', at: moment() })
  joins.heard(undefined, { rev: null, at: moment() })
  await eventually(() => w.heard(), 'the time that is still known')
  assert.deepEqual(w.heard(), asked.at)
})

test('an ended access that can’t be saved keeps Legan from counting as heard, also when the time itself could be saved', LINUX, async t => {
  const w = await hubWithTeammates(t)
  const file = join(w.desk.store.folder, 'guests.json')
  const joins = createHubJoin({ home: w.desk.home, api: { hub: { wanted: async () => ({ rev: 'r1', callers: [], join: null, removed: [w.an.mark] }) } }, network: w.desk.network, log: () => {}, lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  w.put(undefined)
  const whole = readFileSync(file, 'utf8')
  writeFileSync(file, '{')
  await joins.start()
  joins.heard('r1', joins.asking({ hub: joins.facts() }))
  await sleep(100)
  joins.heard(undefined, joins.asking({ hub: joins.facts() }))
  assert.equal(w.heard(), undefined)
  writeFileSync(file, whole)
  await eventually(() => w.heard(), 'the time')
  assert.deepEqual([w.desk.store.forgotten().includes(w.an.mark), await w.statuses()], [true, [401, 200, 200]])
})

test('while the computer doesn’t say how long it is on, its owner’s computers are served, teammates wait, and the time that was saved stays', LINUX, async t => {
  const w = await hubWithTeammates(t)
  const joins = createHubJoin({ home: w.desk.home, api: { hub: { wanted: async () => ({ rev: 'r1', callers: [], join: null, removed: [] }) } }, network: w.desk.network, log: () => {}, lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  w.put(undefined)
  await joins.start()
  joins.heard('r1', joins.asking({ hub: joins.facts() }))
  await eventually(() => w.heard(), 'the time')
  const saved = w.heard()

  const unread = t.mock.method(os, 'uptime', () => { throw new Error('not allowed') })
  syncBuiltinESMExports()
  t.after(() => { unread.mock.restore(); syncBuiltinESMExports() })
  assert.deepEqual(await w.statuses(), [503, 503, 200])
  assert.equal((await w.message(w.an.key)).headers['x-legan-hub'], 'not_heard')
  joins.heard(undefined, joins.asking({ hub: joins.facts() }))
  joins.heard('r2', joins.asking({ hub: joins.facts() }))
  await sleep(100)
  joins.heard(undefined, joins.asking({ hub: joins.facts() }))
  assert.deepEqual(w.heard(), saved)

  unread.mock.restore()
  syncBuiltinESMExports()
  assert.deepEqual(await w.statuses(), [200, 200, 200])
})

function clocksOf(t) {
  let passed = 0
  const [wall, up] = [Date.now.bind(Date), os.uptime]
  t.mock.method(Date, 'now', () => wall() + passed)
  t.mock.method(os, 'uptime', () => up() + passed / 1000)
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  return { pass: ms => { passed += ms } }
}

function standInLegan(t, w) {
  const order = { removed: [] }
  const revOf = () => hashOf(JSON.stringify(order.removed)).slice(0, 32)
  const server = {
    order, revOf, silent: false, asked: 0,
    poll({ hub }) {
      if (typeof hub !== 'object' || hub === null) return { commands: [] }
      if (hub.state?.guests) order.removed = order.removed.filter(id => hub.state.guests.some(guest => guest.id === id))
      return { commands: [], ...(hub.rev !== revOf() && { hub: revOf() }) }
    },
  }
  const wanted = async () => {
    server.asked++
    if (server.silent) throw new Unreachable('no answer')
    return { rev: revOf(), callers: [], join: null, ...(order.removed.length && { removed: [...order.removed] }) }
  }
  const joins = createHubJoin({ home: w.desk.home, api: { hub: { wanted } }, network: w.desk.network, log() {}, lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  const turn = (change = report => report) => {
    const report = change({ hub: structuredClone(joins.facts()) })
    const asked = joins.asking(report)
    if (!server.silent) joins.heard(server.poll(report).hub, asked)
  }
  const settle = () => eventually(() => {
    turn()
    return joins.facts().rev === revOf() && w.heard()
  }, 'the order to be taken over')
  return { server, joins, turn, settle }
}

test('teammates are served through hours of answers that bring nothing new, and not through answers to a report without the order that was taken over', LINUX, async t => {
  const clocks = clocksOf(t)
  const w = await hubWithTeammates(t)
  const { server, joins, turn, settle } = standInLegan(t, w)
  await joins.start()
  await settle()
  const { asked } = server
  for (let minute = 0; minute < 61; minute++) {
    clocks.pass(MINUTE)
    turn()
  }
  assert.deepEqual([await w.statuses(), server.asked], [[200, 200, 200], asked])
  for (const change of [() => ({}), () => ({ hub: null }), () => ({ hub: 'unreadable' }), ({ hub }) => ({ hub: { ...hub, rev: undefined } })]) {
    for (let minute = 0; minute < 61; minute++) {
      clocks.pass(MINUTE)
      const report = change({ hub: joins.facts() })
      joins.heard(undefined, joins.asking(report))
    }
    assert.deepEqual(await w.statuses(), [503, 503, 200])
    turn()
    assert.deepEqual(await w.statuses(), [200, 200, 200])
  }
})

test('when Legan is silent for 60 minutes teammates wait, and the next good answer serves them again', LINUX, async t => {
  const clocks = clocksOf(t)
  const w = await hubWithTeammates(t)
  const { server, joins, turn, settle } = standInLegan(t, w)
  await joins.start()
  await settle()
  server.silent = true
  for (let minute = 0; minute < 54; minute++) {
    clocks.pass(MINUTE)
    turn()
  }
  assert.deepEqual(await w.statuses(), [200, 200, 200])
  clocks.pass(6 * MINUTE)
  turn()
  assert.deepEqual(await w.statuses(), [503, 503, 200])
  server.silent = false
  turn()
  assert.deepEqual(await w.statuses(), [200, 200, 200])
})

test('after sleep, and after a new start of the hub, teammates wait until the first answer of Legan', LINUX, async t => {
  const clocks = clocksOf(t)
  const w = await hubWithTeammates(t)
  const { joins, turn, settle } = standInLegan(t, w)
  await joins.start()
  await settle()
  assert.deepEqual(await w.statuses(), [200, 200, 200])
  const asked = joins.asking({ hub: joins.facts() })
  clocks.pass(61 * MINUTE)
  assert.deepEqual(await w.statuses(), [503, 503, 200])
  joins.heard(undefined, asked)
  assert.deepEqual(await w.statuses(), [503, 503, 200], 'an answer to what was asked before the sleep')
  turn()
  assert.deepEqual(await w.statuses(), [200, 200, 200])

  await w.hub.close({ waitMs: 0 })
  clocks.pass(61 * MINUTE)
  const next = createHub({ home: w.desk.home, network: w.desk.network, log() {}, lookMs: 30, seenMs: 20, fresh: { askMs: 0, keepMs: 0 } })
  t.after(() => next.close({ waitMs: 0 }))
  await next.start()
  await eventually(() => next.address(), 'the hub to start again')
  assert.deepEqual(await w.statuses(), [503, 503, 200])
  turn()
  assert.deepEqual(await w.statuses(), [200, 200, 200])
})

test('a hub that is paired again with a removal waiting answers no teammate until that teammate’s access has ended', LINUX, async t => {
  const clocks = clocksOf(t)
  const w = await hubWithTeammates(t)
  const before = standInLegan(t, w)
  await before.joins.start()
  await before.settle()
  assert.deepEqual(await w.statuses(), [200, 200, 200])
  before.joins.close()
  clocks.pass(61 * MINUTE)

  const list = Promise.withResolvers()
  let asked = 0
  const joins = createHubJoin({ home: w.desk.home, api: { hub: { wanted: () => { asked++; return list.promise } } }, network: w.desk.network, log() {}, lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  const turn = () => {
    const report = { hub: structuredClone(joins.facts()) }
    joins.heard(report.hub.rev === 'r1' ? undefined : 'r1', joins.asking(report))
  }
  await joins.start()
  assert.equal(joins.facts().rev, null)
  turn()
  turn()
  await sleep(100)
  assert.deepEqual([asked, w.desk.store.heard(), await w.statuses()], [1, false, [503, 503, 200]], 'the list is still on its way')

  const file = join(w.desk.store.folder, 'guests.json')
  const whole = readFileSync(file, 'utf8')
  writeFileSync(file, '{')
  list.resolve({ rev: 'r1', callers: [], join: null, removed: [w.an.mark] })
  await eventually(() => asked > 1, 'the next try to end the access')
  turn()
  assert.deepEqual([w.desk.store.forgotten().includes(w.an.mark), isHeard(w.heard())], [false, false], 'the access has not ended yet')
  writeFileSync(file, whole)
  await eventually(() => isHeard(w.heard()), 'the time')
  assert.equal(w.desk.store.forgotten().includes(w.an.mark), true)
  assert.deepEqual(await w.statuses(), [401, 200, 200])
})

test('an order that comes back as it was counts only when it was taken over again', LINUX, async t => {
  const clocks = clocksOf(t)
  const w = await hubWithTeammates(t)
  const { server, joins, turn, settle } = standInLegan(t, w)
  await joins.start()
  await settle()
  const first = server.revOf()
  server.order.removed = [w.an.mark]
  await eventually(() => {
    turn()
    return w.desk.store.forgotten().includes(w.an.mark) && server.revOf() === first && joins.facts().rev === first
  }, 'the removal, and the order as it was before')
  await settle()
  assert.deepEqual(await w.statuses(), [401, 200, 200])

  server.silent = true
  joins.heard('another-order', joins.asking({ hub: { rev: first } }))
  joins.heard(first, joins.asking({ hub: { rev: 'another-order' } }))
  clocks.pass(61 * MINUTE)
  joins.heard(undefined, joins.asking({ hub: joins.facts() }))
  await sleep(100)
  assert.deepEqual([joins.facts().rev, await w.statuses()], [first, [401, 503, 200]])
  server.silent = false
  await eventually(async () => (await w.statuses())[1] === 200, 'the order to be taken over again')
})

test('an answer of Legan that names a change does not count as heard before the change is taken over', LINUX, async t => {
  const w = await hubWithTeammates(t)
  let give
  const joins = createHubJoin({ home: w.desk.home, api: { hub: { wanted: () => new Promise(ok => { give = ok }) } }, network: w.desk.network, log() {}, lookMs: 20, retryMs: [20] })
  t.after(() => joins.close())
  w.put(undefined)
  await joins.start()
  joins.heard('r1', joins.asking({ hub: joins.facts() }))
  joins.heard('r1', joins.asking({ hub: joins.facts() }))
  await sleep(100)
  assert.equal(w.heard(), undefined)
  give({ rev: 'r1', callers: [], join: null })
  await eventually(() => w.heard(), 'the time')
  assert.deepEqual(await w.statuses(), [200, 200, 200])
})

test('the time stays when an access is ended here, and a list that an older version of Legan wrote counts as not heard', LINUX, async t => {
  const w = await hubWithTeammates(t)
  const heard = ago(MINUTE)
  w.put(heard)
  w.desk.store.mark(['join_1'])
  assert.deepEqual(w.heard(), heard)
  const { joins } = JSON.parse(readFileSync(join(w.desk.store.folder, 'forgotten.json'), 'utf8'))
  assert.ok(joins.every(id => typeof id === 'string') && joins.includes('join_1'))
  w.put(undefined)
  assert.deepEqual(await w.statuses(), [503, 503, 200])
})

test('a hub without teammates keeps no time', LINUX, async t => {
  const w = await world(t, { start: false })
  rmSync(join(w.desk.store.folder, 'forgotten.json'))
  const joins = createHubJoin({ home: w.desk.home, api: { hub: { wanted: async () => ({ rev: 'r1', callers: [], join: null }) } }, network: w.desk.network, log() {}, lookMs: 20 })
  t.after(() => joins.close())
  await joins.start()
  joins.heard('r1', joins.asking({ hub: joins.facts() }))
  await sleep(100)
  assert.equal(existsSync(join(w.desk.store.folder, 'forgotten.json')), false)
})

test('status and list say while teammates get no answer, and why', LINUX, async t => {
  const w = await hubWithTeammates(t)
  const why = /Teammates get no answer now, because this hub has not heard from Legan for more than 60 minutes\. It answers them again by itself when it has\./
  const service = { lasts: async () => 'It lasts.' }
  const said = async word => {
    const lines = []
    assert.equal(await hubCommand(w.desk.home, [word], line => lines.push(line), { network: w.desk.network, platform: 'linux', service }), 0)
    return lines.join('\n')
  }
  for (const word of ['status', 'list']) assert.doesNotMatch(await said(word), /Teammates get no answer/, word)
  w.put(undefined)
  for (const word of ['status', 'list']) assert.match(await said(word), why, word)
  await w.message(w.an.key)
  await eventually(() => w.desk.store.seen()[w.an.mark]?.refused, 'the refusal')
  assert.match(await said('list'), /Last refused .+: this hub had not heard from Legan for 60 minutes\./)
  for (const name of ['An', 'Bo']) assert.equal((await w.desk.run(['forget', name])).code, 0)
  for (const word of ['status', 'list']) assert.doesNotMatch(await said(word), /Teammates get no answer/, word)
})

test('status and list say when teammates get no answer because the computer doesn’t say how long it has been on', LINUX, async t => {
  const w = await hubWithTeammates(t)
  const unread = t.mock.method(os, 'uptime', () => { throw new Error('not allowed') })
  syncBuiltinESMExports()
  t.after(() => { unread.mock.restore(); syncBuiltinESMExports() })
  for (const word of ['status', 'list']) {
    const lines = []
    assert.equal(await hubCommand(w.desk.home, [word], line => lines.push(line), { network: w.desk.network, platform: 'linux', service: { lasts: async () => 'It lasts.' } }), 0)
    assert.ok(lines.includes('Teammates get no answer, because this computer doesn’t say how long it has been on. Your own computers are not affected.'), word)
    assert.doesNotMatch(lines.join('\n'), /by itself/, word)
  }
})

test('while the hub waits for Legan a teammate’s job ends as with a silent hub, new work waits, and it goes on by itself', LINUX, async t => {
  const w = await hubWithTeammates(t)
  const { an, visit } = visitOf(t, w, { everyMs: 3600_000 })
  await an.run(['join'], { input: ['yes', await w.invite('Cy')] })
  await eventually(() => visit.uses().uses?.state === 'answers', 'the hub to answer')
  w.put(undefined)
  const near = await openNear({ home: an.home, join: an.use().join, kind: 'document', network: an.network, onLimit: visit.askNow })
  t.after(() => near.close())
  const { port, host } = new URL(near.address)
  const { status } = await call(port, { from: HUB, path: '/v1/messages', key: near.key, headers: { host }, body: '{}' })
  assert.deepEqual([status, (await within(5000, near.ended, 'the end of the job')).reason, visit.uses().uses.state], [402, 'hub_off', 'silent'])
  await near.close()
  w.put(ago(0))
  await eventually(() => visit.uses().uses.state === 'answers', 'the hub to answer again')
})
