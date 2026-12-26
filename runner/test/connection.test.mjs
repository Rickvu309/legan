import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as http, request } from 'node:http'
import { createServer as tcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Refused, Unreachable } from '../api.mjs'
import { createConnections, markOf } from '../connection.mjs'
import { legan } from '../home.mjs'
import { hashOf, newKey } from '../hub-callers.mjs'
import { hubUse } from '../hub-join.mjs'
import { createHub } from '../hub-listen.mjs'
import { hubStore } from '../hub-store.mjs'
import { createProxyHost } from '../proxy.mjs'
import { proxySwitch } from '../proxy-switch.mjs'
import { ping, tailnetOf } from '../tailscale.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { eventually } from './harness.mjs'
import { HUBS_SAY, standInProvider } from './hub-provider.mjs'

const POSIX = { skip: process.platform === 'win32' && 'computers lend and hubs run on macOS and Linux' }
const LINUX = { skip: process.platform !== 'linux' && 'only Linux has more than one loopback address' }
const HERE = '127.0.0.1'
const NOWHERE = '192.0.2.1:47810'
const TICKET = `lgc_${'t'.repeat(43)}`
const GRANT = `lgg_${'g'.repeat(43)}`
const WORD = 'w'.repeat(43)
const QUICK = { connectMs: 1000, answerMs: 1000 }
const LAPTOP = { StableID: 'nLAPTOP', User: 7, Addresses: ['127.0.0.1/32'] }
const PHONE = { StableID: 'nPHONE', User: 7, Addresses: ['127.0.0.1/32'] }

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-connection-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function tailscale(dir, { pong = false, device = LAPTOP, up = true } = {}) {
  const calls = join(dir, 'calls')
  const command = fakeAgent(dir, 'tailscale', `const args = process.argv.slice(2)
require('node:fs').appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n')
if (args[0] === 'status') console.log(JSON.stringify({ BackendState: ${up} ? 'Running' : 'Stopped', Self: { TailscaleIPs: ['127.0.0.1'] } }))
else if (args[0] === 'whois') console.log(JSON.stringify({ Node: ${JSON.stringify(device)} }))
else if (args[0] === 'ping' && ${pong}) console.log('pong from desktop (' + args.at(-1) + ') via DERP(sin) in 31ms')
else { console.log('ping timed out'); process.exitCode = 1 }
`)
  return { network: { ...tailnetOf('http://127.0.0.1:1', command), allowed: () => true }, command, calls: () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [] }
}

function caller(t, { network: change, ...options } = {}) {
  const dir = folder(t)
  const own = tailscale(dir, options)
  const home = legan(join(dir, 'home'))
  const told = []
  let started = null
  const starts = []
  const api = { connections: { start: async body => { starts.push(body); return started }, answer: async answer => void told.push(answer) } }
  const connections = createConnections({ home, network: { ...own.network, ...change }, api, times: QUICK })
  const check = async asked => {
    started = { way: 'accounts', ticket: TICKET, ...asked }
    await connections.check({ type: 'connect', check: 'con_1' })
    return told.at(-1)
  }
  return { ...own, home, check, connections, starts, told, pings: () => own.calls().filter(line => line.startsWith('ping')) }
}

async function answering(t, server, host = HERE) {
  await new Promise(ok => server.listen(0, host, ok))
  t.after(() => {
    server.closeAllConnections?.()
    server.close()
  })
  return `${host}:${server.address().port}`
}

const says = (t, status, body, headers = {}) => answering(t, http((_, res) => res.writeHead(status, headers).end(body)))

async function holder(t, { redeem = async () => ({ word: WORD }), on = true, ...options } = {}) {
  const dir = folder(t)
  const home = legan(join(dir, 'home'))
  proxySwitch(home).turn(true)
  const asked = []
  const lines = []
  const grants = []
  const step = name => async body => {
    grants.push(name, body)
    throw new Refused(403, 'grant_refused', 'No.')
  }
  const host = createProxyHost({
    home, signedIn: async () => { throw new Error('A check reads no sign-in.') }, commands: {}, log: line => lines.push(line), address: async () => HERE, allowed: () => true, port: 0, switchMs: 60_000, scratch: dir,
    api: { grants: { check: step('check'), redeem: step('redeem'), beat: step('beat'), finish: step('finish') }, connections: { redeem: async body => { asked.push(body); return redeem(body) } } }, ...options,
  })
  t.after(() => host.close())
  await host.start()
  const { address } = host.reported()
  if (!on) proxySwitch(home).turn(false)
  return { address, asked, lines, grants, host, home }
}

const ask = (address, headers = {}, { path = '/check', ...more } = {}) => new Promise((ok, no) => {
  const [host, port] = address.split(':')
  request({ host, port, path, headers, agent: false, ...more }, async res => {
    let body = ''
    for await (const piece of res) body += piece
    ok({ status: res.statusCode, body })
  }).on('error', no).end()
})
const bearer = secret => ({ authorization: `Bearer ${secret}` })

test('the holder shows the ticket to Legan and gives the word back, and both sides mark the same address', POSIX, async t => {
  const { address, asked, lines, grants, host } = await holder(t)
  const { check, calls } = caller(t)
  const mark = markOf(TICKET, HERE)
  assert.deepEqual(await check({ address }), { check: 'con_1', result: 'answered', word: WORD, mark })
  assert.deepEqual(asked, [{ ticket: TICKET, mark }])
  assert.deepEqual([grants, lines.filter(line => line.includes('run')), host.working()], [[], [], 0])
  assert.deepEqual(calls(), ['status --json --peers=false'])
  assert.ok(!lines.join('\n').includes(TICKET))
})

test('an ask that comes again while its check runs starts no second one', POSIX, async t => {
  const { address, asked } = await holder(t)
  const own = caller(t)
  const first = own.check({ address })
  await own.connections.check({ type: 'connect', check: 'con_1' })
  await first
  assert.deepEqual([own.starts, own.told.length, asked.length], [[{ check: 'con_1' }], 1, 1])
})

test('an ask that comes after its check began is refused by Legan and touches nobody', POSIX, async t => {
  const { address, asked } = await holder(t)
  const own = caller(t)
  await own.check({ address })
  const late = createConnections({ home: own.home, network: own.network, api: { connections: { start: async () => { throw new Refused(403, 'grant_refused', 'No.') }, answer: async answer => void own.told.push(answer) } } })
  await assert.rejects(late.check({ type: 'connect', check: 'con_1' }), Refused)
  assert.deepEqual([own.told.length, asked.length], [1, 1])
})

test('an IPv4 address marks the same when it is written in IPv6 form, and another address does not', () => {
  assert.equal(markOf(TICKET, '::ffff:100.64.0.7'), markOf(TICKET, '100.64.0.7'))
  assert.notEqual(markOf(TICKET, '100.64.0.8'), markOf(TICKET, '100.64.0.7'))
  assert.notEqual(markOf(`${TICKET}x`, '100.64.0.7'), markOf(TICKET, '100.64.0.7'))
  assert.ok(!markOf(TICKET, '100.64.0.7').includes('100.64'))
})

test('a ticket that is passed on brings a true word back, but the two marks differ', LINUX, async t => {
  const { address, asked } = await holder(t)
  const relay = await answering(t, http(async (req, res) => {
    const { status, body } = await ask(address, { authorization: req.headers.authorization }, { path: req.url, localAddress: '127.0.0.3' })
    res.writeHead(status).end(body)
  }))
  const told = await caller(t).check({ address: relay })
  assert.deepEqual([told.result, told.word], ['answered', WORD])
  assert.equal(asked[0].mark, markOf(TICKET, '127.0.0.3'))
  assert.notEqual(told.mark, asked[0].mark)
})

test('a refused port says refused without a ping, whatever Tailscale would say', async t => {
  const server = tcp()
  await new Promise(ok => server.listen(0, HERE, ok))
  const address = `${HERE}:${server.address().port}`
  await new Promise(ok => server.close(ok))
  for (const pong of [true, false]) {
    const { check, pings } = caller(t, { pong })
    assert.deepEqual(await check({ address }), { check: 'con_1', result: 'refused' })
    assert.deepEqual(pings(), [])
  }
})

test('a port without an answer is blocked when Tailscale gets a reply, and unreachable when it does not', async t => {
  for (const [pong, result] of [[true, 'blocked'], [false, 'unreachable']]) {
    const { check, pings } = caller(t, { pong })
    assert.deepEqual(await check({ address: NOWHERE }), { check: 'con_1', result })
    assert.deepEqual(pings(), ['ping --c=1 --until-direct=false --timeout=3s 192.0.2.1'])
  }
})

test('a ping goes to an address only, and a missing Tailscale is no reply', async t => {
  const dir = folder(t)
  const { command, calls } = tailscale(dir, { pong: true })
  for (const odd of ['desktop', '--help', '', null]) assert.equal(await ping(odd, { command }), false)
  assert.deepEqual(calls(), [])
  assert.equal(await ping('100.64.0.7', { command: join(dir, 'nowhere') }), false)
})

test('nothing is sent when Tailscale is off here or the address is outside the network', async t => {
  let heard = 0
  const address = await answering(t, http((_, res) => { heard++; res.end() }))
  assert.equal((await caller(t, { up: false }).check({ address })).result, 'unreachable')
  assert.equal((await caller(t, { network: { allowed: () => false } }).check({ address })).result, 'unreachable')
  assert.equal(heard, 0)
})

test('whatever else answers on that port is a stranger, and a redirect is not followed', async t => {
  let followed = 0
  const target = await answering(t, http((_, res) => { followed++; res.end(JSON.stringify({ word: WORD })) }))
  const { check } = caller(t)
  const odd = [
    await says(t, 200, 'Hello'), await says(t, 200, JSON.stringify({ word: 'short' })), await says(t, 404, ''), await says(t, 403, JSON.stringify({ reason: 'grant_refused' })), await says(t, 503, '<h1>Busy</h1>'),
    await says(t, 302, '', { location: `http://${target}/check` }), await says(t, 200, JSON.stringify({ pad: ' '.repeat(600), word: WORD })),
    await answering(t, tcp(socket => socket.on('error', () => {}).end('SSH-2.0-OpenSSH_9.9\r\n'))),
  ]
  for (const address of odd) assert.deepEqual(await check({ address }), { check: 'con_1', result: 'stranger' })
  assert.equal(followed, 0)
})

test('a program that takes the connection and says nothing is unsure, never a stranger', async t => {
  const { check } = caller(t)
  for (const act of [() => {}, socket => socket.end()]) {
    const sockets = []
    const server = tcp(socket => { sockets.push(socket.on('error', () => {})); act(socket) })
    const address = await answering(t, server)
    assert.equal((await check({ address })).result, 'unsure')
    for (const socket of sockets) socket.destroy()
  }
})

test('a holder that stopped sharing is refused, and one that can’t ask Legan in time is unsure', POSIX, async t => {
  const { check } = caller(t)
  const off = await holder(t, { on: false })
  assert.equal((await check({ address: off.address })).result, 'refused')
  assert.deepEqual(off.asked, [])
  const slow = await holder(t, { vouchMs: 50, redeem: () => new Promise((_, no) => setTimeout(no, 300, new Unreachable('Silent.'))) })
  for (let i = 0; i < 12; i++) {
    assert.equal((await check({ address: slow.address })).result, 'unsure')
    await eventually(async () => (await ask(slow.address, {}, { path: '/' })).status === 404, 'the holder to answer')
  }
})

test('an answer of Legan that got lost is not asked for again, so the used ticket makes no stranger', POSIX, async t => {
  const { address, asked } = await holder(t, { redeem: async () => { throw new Unreachable('The answer was cut off.') } })
  assert.equal((await caller(t).check({ address })).result, 'unsure')
  assert.equal(asked.length, 1)
})

test('ten bad tickets close the door, a run’s grant and none at all count, and good ones do not', POSIX, async t => {
  let good = true
  const { address, asked, grants } = await holder(t, { redeem: async () => { if (good) return { word: WORD }; throw new Refused(403, 'grant_refused', 'No.') } })
  for (let i = 0; i < 12; i++) assert.equal((await ask(address, bearer(TICKET))).status, 200)
  assert.equal((await ask(address, { ...bearer(TICKET), origin: 'https://example.com' })).status, 404)
  assert.equal((await ask(address, bearer(TICKET), { method: 'POST' })).status, 404)
  for (const headers of [bearer(GRANT), {}, bearer('lgc_short')]) assert.equal((await ask(address, headers)).status, 401)
  assert.equal(asked.length, 12)
  good = false
  for (let i = 0; i < 7; i++) assert.deepEqual(await ask(address, bearer(TICKET)), { status: 403, body: JSON.stringify({ reason: 'grant_refused' }) })
  good = true
  assert.equal((await ask(address, bearer(TICKET))).status, 429)
  assert.deepEqual(grants, [])
})

test('a ticket opens no run', POSIX, async t => {
  const { address, asked, grants } = await holder(t)
  const { status, body } = await ask(address, { ...bearer(TICKET), connection: 'Upgrade', upgrade: 'legan-proxy', 'x-legan-proxy': '1' }, { path: '/run' })
  assert.deepEqual([status, JSON.parse(body).reason, asked, grants], [401, 'grant_refused', [], []])
})

async function hubs(t) {
  const own = caller(t)
  const provider = await standInProvider(t)
  const home = legan(join(folder(t), 'home'))
  const store = hubStore(home)
  const { key } = newKey()
  const port = Number((await answering(t, tcp())).split(':')[1]) + 1
  store.saveSettings({ on: true, port })
  store.saveAccounts([{ id: 'a1', kind: 'key', label: 'Work key', form: 'responses', address: provider.address, key: 'sk-planted-provider-key-0123456789', models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z' }])
  const accept = keys => store.saveCallers(keys.map(one => ({ id: 'c1', name: 'Laptop', hash: hashOf(one), device: { id: 'nLAPTOP', user: '7' }, addedAt: '2026-12-24T00:00:00.000Z' })))
  accept([key])
  const lines = []
  const door = createHub({ home, network: { ...own.network, held: () => true }, log: line => lines.push(line), lookMs: 30, seenMs: 20 })
  const { address } = await door.start()
  t.after(() => door.close({ waitMs: 0 }))
  assert.ok(address, lines.join('\n'))
  hubUse(own.home).save({ join: 'join_1', name: 'Desktop', address, device: { id: 'nLAPTOP', user: '7' }, key })
  const check = async (join = 'join_1') => {
    const { check: id, ...told } = await own.check({ way: 'hub', join })
    assert.equal(id, 'con_1')
    return told
  }
  return { ...own, check, accept, door, provider }
}

test('the real door of a hub answers this computer’s own key, and no provider hears of it', POSIX, async t => {
  const { check, provider, door } = await hubs(t)
  assert.deepEqual(await check(), { result: 'reachable' })
  assert.deepEqual(provider.requests, [])
  await door.close({ waitMs: 0 })
  assert.deepEqual(await check(), { result: 'refused' })
})

test('a key that was removed on the hub, or that this computer no longer has, says so', POSIX, async t => {
  const { check, accept, calls } = await hubs(t)
  accept([newKey().key])
  assert.deepEqual(await check(), { result: 'key' })
  const before = calls().length
  assert.deepEqual(await check('join_2'), { result: 'key' })
  assert.equal(calls().length, before)
})

test('a hub without an answer is blocked or unreachable, by the reply of Tailscale', POSIX, async t => {
  for (const [pong, result] of [[true, 'blocked'], [false, 'unreachable']]) {
    const own = caller(t, { pong, device: { ...LAPTOP, Addresses: ['192.0.2.1/32'] } })
    hubUse(own.home).save({ join: 'join_1', name: 'Desktop', address: '192.0.2.1:47820', device: { id: 'nLAPTOP', user: '7' }, key: newKey().key })
    assert.deepEqual(await own.check({ way: 'hub', join: 'join_1' }), { check: 'con_1', result })
  }
})

test('the key stays here when another device has the address, and another program there is a stranger', POSIX, async t => {
  const heard = []
  const address = await answering(t, http((req, res) => { heard.push(req.headers.authorization); res.writeHead(404).end('{"error":{"message":"Not found."}}') }))
  const save = ({ home }) => hubUse(home).save({ join: 'join_1', name: 'Desktop', address, device: { id: 'nLAPTOP', user: '7' }, key: newKey().key })
  const moved = caller(t, { device: PHONE })
  save(moved)
  assert.equal((await moved.check({ way: 'hub', join: 'join_1' })).result, 'stranger')
  assert.deepEqual(heard, [])
  const same = caller(t)
  save(same)
  assert.equal((await same.check({ way: 'hub', join: 'join_1' })).result, 'stranger')
  assert.equal(heard.length, 1)
})

test('a hub that is installed today is known by the words it says', POSIX, async t => {
  const own = caller(t)
  const address = await answering(t, http((req, res) => res.writeHead(404).end(JSON.stringify({ error: { message: HUBS_SAY } }))))
  hubUse(own.home).save({ join: 'join_1', name: 'Desktop', address, device: { id: 'nLAPTOP', user: '7' }, key: newKey().key })
  assert.equal((await own.check({ way: 'hub', join: 'join_1' })).result, 'reachable')
})

test('a check writes nothing into the home folder of the holder', POSIX, async t => {
  const { address, home } = await holder(t)
  writeFileSync(join(home.home, 'before'), '')
  await caller(t).check({ address })
  assert.equal(existsSync(join(home.home, 'proxy-sessions')), false)
})
