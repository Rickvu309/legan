import assert from 'node:assert/strict'
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { createServer as tcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { legan } from '../home.mjs'
import { createAdmission, createHubCheck, hashOf, newKey } from '../hub-callers.mjs'
import { hubUse } from '../hub-join.mjs'
import { createHub } from '../hub-listen.mjs'
import { openNear } from '../hub-near.mjs'
import { recordOf } from '../hub-service.mjs'
import { hubStore } from '../hub-store.mjs'
import { readTotals } from '../hub-usage.mjs'
import { tailnetOf } from '../tailscale.mjs'
import { eventually, sleep } from './harness.mjs'
import { HOURS, twoClocks } from './clock.mjs'
import { bytesOf, freePort, standInProvider } from './hub-provider.mjs'

const POSIX = { skip: process.platform === 'win32' }
const LINUX = { skip: process.platform !== 'linux' }
const HERE = '127.0.0.1'
const THERE = '127.0.0.2'
const ME = 4100000000000001
const LAPTOP = { StableID: 'nLAPTOP', User: ME, Addresses: ['127.0.0.1/32', 'fd7a:115c:a1e0::1/128'], AllowedIPs: ['127.0.0.1/32', 'fd7a:115c:a1e0::1/128'] }
const MINI = { StableID: 'nMINI', User: ME, Addresses: ['127.0.0.2/32'], AllowedIPs: ['127.0.0.2/32'] }
const WRONG = `lgh_${'w'.repeat(43)}`

const TAILSCALE = `#!/bin/sh
cd "$(dirname "$0")" || exit 1
echo "$*" >> calls
if [ -e down ]; then echo 'failed to connect to local tailscaled' >&2; exit 1; fi
if [ "$1" = status ]; then exec cat status.json; fi
for address; do :; done
if [ -e "$address.json" ]; then exec cat "$address.json"; fi
echo 'peer not found' >&2
exit 1
`

function standInTailscale(dir) {
  const command = join(dir, 'tailscale')
  const put = (name, value) => value ? writeFileSync(join(dir, name), JSON.stringify(value)) : rmSync(join(dir, name), { force: true })
  mkdirSync(dir)
  writeFileSync(command, TAILSCALE, { mode: 0o755 })
  return {
    command,
    calls: () => existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : [],
    status: value => put('status.json', value),
    down: value => put('down', value),
    device: (address, node) => put(`${address}.json`, node && { Node: node, UserProfile: { ID: node.User } }),
  }
}

const caller = (id, name, node, key) => ({ id, name, hash: hashOf(key), device: { id: node.StableID, user: String(node.User) }, addedAt: '2026-12-24T00:00:00.000Z' })
const account = (address, more = {}) => ({ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', address, key: 'made-up-provider-key', models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z', ...more })

function send(address, { key, headers = {}, method = 'POST', path = '/v1/messages', body = '{"model":"m"}', from = HERE } = {}) {
  const [host, port] = address.split(':')
  const req = request({ host, port, method, path, localAddress: from, agent: false, headers: { ...(key && { 'x-api-key': key }), ...headers } })
  const answered = new Promise((ok, no) => {
    req.once('response', ok)
    req.once('upgrade', () => no(new Error('The hub took an upgrade.')))
    req.on('error', no)
  })
  answered.catch(() => {})
  req.end(body)
  return { req, answered }
}

async function ask(address, options) {
  const res = await send(address, options).answered
  return { status: res.statusCode, headers: res.headers, body: String(await bytesOf(res)) }
}

async function setup(t, { answer, start = true, network: change = {}, ...options } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-test-'))
  const provider = await standInProvider(t, answer)
  const tailscale = standInTailscale(join(dir, 'tailscale'))
  tailscale.status({ BackendState: 'Running', Self: { ID: 'nLAPTOP', UserID: ME, DNSName: 'laptop.example.ts.net.', TailscaleIPs: [HERE] } })
  tailscale.device(HERE, LAPTOP)
  tailscale.device(THERE, MINI)
  const home = legan(join(dir, 'home'))
  const store = hubStore(home)
  const keys = { laptop: newKey().key, mini: newKey().key }
  store.saveSettings({ on: true, port: await freePort() })
  store.saveAccounts([account(provider.address)])
  store.saveCallers([caller('c1', 'Laptop', LAPTOP, keys.laptop), caller('c2', 'Mini', MINI, keys.mini)])
  const lines = []
  const network = { ...tailnetOf('http://127.0.0.1:1', tailscale.command), ...change }
  const open = more => createHub({ home, network, log: line => lines.push(line), lookMs: 30, seenMs: 20, ...options, ...more })
  const hub = open()
  t.after(async () => {
    await hub.close({ waitMs: 0 })
    rmSync(dir, { recursive: true, force: true })
  })
  const started = start ? await hub.start() : null
  return { dir, home, store, hub, open, provider, keys, lines, tailscale, started, network }
}

const holding = () => {
  const held = []
  return { held, answer: (_, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: 1\n\n'); held.push(res) } }
}

test('a program with the key of its own device is answered, and the hub remembers when', POSIX, async t => {
  const { hub, keys, provider, store } = await setup(t)
  for (const headers of [{ 'x-api-key': keys.laptop }, { authorization: `Bearer ${keys.laptop}` }, { 'x-api-key': 'something-else', authorization: `Bearer ${keys.laptop}` }]) {
    assert.equal((await ask(hub.address(), { headers })).status, 200)
  }
  assert.equal(provider.requests.length, 3)
  await eventually(() => store.seen().c1?.at, 'the time of the request')
  assert.equal(store.seen().c1.refused, null)
})

const REFUSED = {
  'no key': [{ key: null }],
  'a wrong key': [{ key: WRONG }],
  'a key with something added': [keys => ({ key: `${keys.laptop}a` })],
  'two keys': [keys => ({ headers: { 'x-api-key': keys.laptop, authorization: `Bearer ${WRONG}` } })],
  'the key of another device': [keys => ({ key: keys.mini }), LAPTOP, 'other_device', 'c2'],
  'a device Tailscale doesn’t know': [{}, null, 'unknown_device', 'c1', 503],
  'a caller behind a subnet router': [{}, { ...LAPTOP, Addresses: ['100.64.0.9/32'], AllowedIPs: ['100.64.0.9/32', '127.0.0.0/24'], PrimaryRoutes: ['127.0.0.0/24'] }, 'subnet_router'],
  'the subnet router itself': [{}, { ...LAPTOP, AllowedIPs: [...LAPTOP.AllowedIPs, '192.168.7.0/24'] }, 'subnet_router'],
  'an address the device doesn’t hold': [{}, { ...LAPTOP, Addresses: ['100.64.0.9/32'], AllowedIPs: ['100.64.0.9/32'] }, 'not_its_address'],
  'a tagged device': [{}, { ...LAPTOP, Tags: ['tag:server'] }, 'tagged'],
  'a device of another Tailscale user': [{}, { ...LAPTOP, User: ME + 1 }, 'other_user'],
  'Funnel’s header': [{ headers: { 'tailscale-funnel-request': '?1' } }, LAPTOP, 'forwarded'],
  'a header of Tailscale serve': [{ headers: { 'tailscale-user-login': 'me@example.com' } }, LAPTOP, 'forwarded'],
  'a web page': [{ headers: { origin: 'http://example.com' } }, LAPTOP, 'browser'],
}

for (const [what, [how, device = LAPTOP, reason, id = 'c1', status = 401]] of Object.entries(REFUSED)) {
  test(`${what} is refused, and the caller learns nothing`, POSIX, async t => {
    const { hub, keys, provider, tailscale, store, lines } = await setup(t)
    tailscale.device(HERE, device)
    const answer = await ask(hub.address(), { key: keys.laptop, ...(typeof how === 'function' ? how(keys) : how) })
    const { date: _, ...headers } = answer.headers
    assert.deepEqual({ status: answer.status, body: answer.body, headers }, { status, body: '', headers: { connection: 'close', 'content-length': '0' } })
    assert.equal(provider.requests.length, 0)
    const named = lines.filter(line => /refused (Laptop|Mini): /.test(line))
    if (!reason) {
      await sleep(60)
      assert.deepEqual([store.seen(), named], [{}, []])
      return
    }
    await eventually(() => store.seen()[id]?.refused, 'the reason to be kept')
    assert.equal(store.seen()[id].refused.reason, reason)
    assert.equal(store.seen()[id].at, null)
    assert.equal(named.length, 1)
  })
}

test('what a computer used is in the totals of the hub when it has stopped', POSIX, async t => {
  const { hub, keys, home } = await setup(t, { answer: (_, res) => res.end('{"model":"m-1","usage":{"input_tokens":3,"output_tokens":4}}') })
  for (const key of [keys.laptop, keys.laptop, WRONG]) await ask(hub.address(), { key, headers: { 'x-legan-work': 'build' } })
  await hub.close()
  const { days } = await readTotals(home)
  assert.deepEqual(Object.values(days).flat(), [{ caller: 'c1', account: 'a1', model: 'm-1', kind: 'build', fresh: 6, cached: 0, written: 0, output: 8, requests: 2, notCounted: 0 }])
})

test('a hub says that it is gone only after its last count is saved', POSIX, async t => {
  const { hub, keys, store } = await setup(t, { answer: (_, res) => res.end('{"model":"m-1","usage":{"input_tokens":3,"output_tokens":4}}') })
  await ask(hub.address(), { key: keys.laptop })
  const days = join(store.folder, 'usage', 'days')
  const requests = []
  const remove = fs.rmSync
  t.mock.method(fs, 'rmSync', (path, options) => {
    if (path === join(store.folder, 'live.json')) requests.push(existsSync(days) ? readdirSync(days).flatMap(name => JSON.parse(readFileSync(join(days, name), 'utf8')).totals.map(total => total.requests)) : [])
    return remove(path, options)
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  await hub.close()
  assert.equal(store.live(), null)
  assert.deepEqual(requests, [[1]])
})

test('an exit node may call', POSIX, async t => {
  const { hub, keys, tailscale } = await setup(t)
  tailscale.device(HERE, { ...LAPTOP, AllowedIPs: [...LAPTOP.AllowedIPs, '0.0.0.0/0', '::/0'] })
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
})

test('a header that names a caller changes nothing', POSIX, async t => {
  const { hub, keys, store, provider } = await setup(t)
  const claims = { 'x-forwarded-for': THERE, forwarded: `for=${THERE}`, 'x-real-ip': THERE, 'x-legan-caller': 'c2' }
  assert.equal((await ask(hub.address(), { key: keys.mini, headers: claims })).status, 401)
  assert.equal((await ask(hub.address(), { headers: claims })).status, 401)
  assert.equal(provider.requests.length, 0)
  assert.equal((await ask(hub.address(), { key: keys.laptop, headers: claims })).status, 200)
  await eventually(() => store.seen().c1?.at, 'Laptop to be the one who called')
  assert.equal(store.seen().c2.at, null)
})

test('a WebSocket is refused, with a key and without', POSIX, async t => {
  const { hub, keys, provider } = await setup(t)
  const upgrade = { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'AAAAAAAAAAAAAAAAAAAAAA==' }
  for (const key of [keys.laptop, undefined]) {
    const status = await ask(hub.address(), { key, headers: upgrade, method: 'GET', path: '/v1/responses', body: undefined }).then(({ status }) => status, ({ code }) => code)
    assert.ok(status >= 400 || status === 'ECONNRESET', String(status))
  }
  assert.equal(provider.requests.length, 0)
})

test('an address outside Tailscale is cut off before it is read', POSIX, async t => {
  const { hub, keys, tailscale } = await setup(t, { network: { allowed: tailnetOf('https://legan.example').allowed } })
  await assert.rejects(ask(hub.address(), { key: keys.laptop }), { code: 'ECONNRESET' })
  assert.deepEqual(tailscale.calls().filter(line => line.startsWith('whois')), [])
})

test('a caller at its cap is refused with a reason and holds back no other', LINUX, async t => {
  const { held, answer } = holding()
  const { hub, keys, store } = await setup(t, { answer, limits: { each: 2 } })
  const open = [send(hub.address(), { key: keys.laptop }), send(hub.address(), { key: keys.laptop })]
  await Promise.all(open.map(({ answered }) => answered))
  const third = await ask(hub.address(), { key: keys.laptop })
  assert.equal(third.status, 429)
  await eventually(() => store.seen().c1?.refused?.reason === 'busy', 'the reason to be kept')
  assert.equal((await send(hub.address(), { key: keys.mini, from: THERE }).answered).statusCode, 200)
  held[0].end()
  await eventually(async () => (await send(hub.address(), { key: keys.laptop }).answered).statusCode === 200, 'a place to be free')
})

test('a request over the size is refused, and the next one is answered', POSIX, async t => {
  const { hub, keys, provider } = await setup(t, { limits: { body: 1000 } })
  assert.equal((await ask(hub.address(), { key: keys.laptop, body: 'x'.repeat(1001) })).status, 413)
  assert.equal(provider.requests.length, 0)
  assert.equal((await ask(hub.address(), { key: keys.laptop, body: '{"model":"m"}' })).status, 200)
})

test('too many wrong tries hold back what would be refused anyway, never the key of the device itself', POSIX, async t => {
  const { hub, keys, tailscale, provider } = await setup(t, { wrong: { max: 3, ms: 60_000 }, fresh: { askMs: 1, keepMs: 1 } })
  for (let i = 0; i < 3; i++) assert.equal((await ask(hub.address())).status, 401)
  const asked = tailscale.calls().length
  for (const key of [undefined, WRONG]) {
    const { status, body } = await ask(hub.address(), { key })
    assert.deepEqual([status, body], [429, ''])
  }
  assert.equal(tailscale.calls().length, asked)
  const stolen = await ask(hub.address(), { key: keys.mini })
  assert.deepEqual([stolen.status, stolen.body], [429, ''])
  assert.equal(provider.requests.length, 0)
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
})

test('wrong tries are forgotten after a while', POSIX, async t => {
  const { hub } = await setup(t, { wrong: { max: 1, ms: 1 } })
  assert.equal((await ask(hub.address(), { key: WRONG })).status, 401)
  await sleep(10)
  assert.equal((await ask(hub.address(), { key: WRONG })).status, 401)
})

test('when Tailscale stops answering, an open answer goes on and a known device is served', POSIX, async t => {
  const { held, answer } = holding()
  const { hub, keys, tailscale } = await setup(t, { answer, fresh: { askMs: 0, keepMs: 60_000 } })
  const first = await send(hub.address(), { key: keys.laptop }).answered
  tailscale.down(true)
  for (let i = 0; i < 3; i++) assert.equal((await send(hub.address(), { key: keys.laptop }).answered).statusCode, 200)
  held[0].end('data: 2\n\n')
  assert.equal(String(await bytesOf(first)), 'data: 1\n\ndata: 2\n\n')
})

test('an old answer of Tailscale lets nobody in while it is silent, and cuts nobody off', POSIX, async t => {
  const { held, answer } = holding()
  const { hub, keys, tailscale, provider } = await setup(t, { answer, fresh: { askMs: 1, keepMs: 1 } })
  const first = await send(hub.address(), { key: keys.laptop }).answered
  tailscale.down(true)
  await sleep(10)
  const late = await ask(hub.address(), { key: keys.laptop })
  assert.deepEqual([late.status, late.body], [503, ''])
  assert.equal(provider.requests.length, 1)
  held[0].end('data: 2\n\n')
  assert.equal(String(await bytesOf(first)), 'data: 1\n\ndata: 2\n\n')
  tailscale.down(false)
  assert.equal((await send(hub.address(), { key: keys.laptop }).answered).statusCode, 200)
})

test('while Tailscale is silent, a good key and a wrong one get the same answer', POSIX, async t => {
  const { hub, keys, tailscale, provider } = await setup(t)
  tailscale.down(true)
  for (const key of [keys.laptop, keys.mini, WRONG, undefined]) {
    const { status, body } = await ask(hub.address(), { key })
    assert.deepEqual([status, body], [503, ''])
  }
  assert.equal(provider.requests.length, 0)
})

test('a busy device is asked about again before its answer is old', POSIX, async t => {
  const { hub, keys, tailscale } = await setup(t, { fresh: { askMs: 0, keepMs: 60_000 } })
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
  tailscale.device(HERE, { ...LAPTOP, Tags: ['tag:server'] })
  await eventually(async () => (await ask(hub.address(), { key: keys.laptop })).status === 401, 'the new tag to count')
})

const asksOf = tailscale => tailscale.calls().filter(line => line.startsWith('whois')).length

test('a device Tailscale doesn’t know is asked about once for a while', POSIX, async t => {
  const { hub, keys, tailscale } = await setup(t, { fresh: { askMs: 60_000, keepMs: 60_000 } })
  tailscale.device(HERE, null)
  for (const [key, status] of [[keys.laptop, 503], [WRONG, 401], [undefined, 401], [keys.laptop, 503]]) assert.equal((await ask(hub.address(), { key })).status, status)
  assert.equal(asksOf(tailscale), 1)
})

test('a device that Tailscale comes to know is let in after that while', POSIX, async t => {
  const { hub, keys, tailscale } = await setup(t, { fresh: { askMs: 50, keepMs: 60_000 } })
  tailscale.device(HERE, null)
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 503)
  tailscale.device(HERE, LAPTOP)
  await eventually(async () => (await ask(hub.address(), { key: keys.laptop })).status === 200, 'the device to be known')
})

test('while Tailscale is down, a known device is not asked about for every request', POSIX, async t => {
  const askMs = 300
  const { hub, keys, tailscale } = await setup(t, { fresh: { askMs, keepMs: 60_000 } })
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
  tailscale.down(true)
  await sleep(askMs + 20)
  const before = asksOf(tailscale)
  const began = performance.now()
  for (let i = 0; i < 15; i++) {
    assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
    await sleep(10)
  }
  const asked = asksOf(tailscale) - before
  const most = 1 + Math.ceil((performance.now() - began) / askMs)
  assert.ok(asked >= 1 && asked <= most, `${asked} questions, at most ${most} expected`)
})

test('what came through Funnel, serve or a web page is refused without a question to Tailscale', POSIX, async t => {
  const { hub, keys, tailscale } = await setup(t)
  for (const headers of [{ 'tailscale-funnel-request': '?1' }, { 'tailscale-user-login': 'me@example.com' }, { origin: 'http://example.com' }]) {
    assert.equal((await ask(hub.address(), { key: keys.laptop, headers })).status, 401)
  }
  assert.equal(asksOf(tailscale), 0)
})

test('an account whose models are not all texts is not used', POSIX, async t => {
  const { hub, keys, store, provider } = await setup(t)
  store.saveAccounts([account(provider.address, { models: ['m', 7] })])
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 403)
  store.saveAccounts([account(provider.address, { models: ['m'] })])
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
})

test('one failed answer of Tailscale leaves the door open, and an address that leaves the computer closes it until it is back', POSIX, async t => {
  let here = true
  let looks = 0
  const { hub, keys, store, tailscale } = await setup(t, { network: { held: () => { looks++; return here } } })
  const address = hub.address()
  assert.deepEqual(store.live(), { ...await recordOf(process.pid), address })
  tailscale.down(true)
  await eventually(() => looks > 3 || !hub.address(), 'the hub to look at its address a few times')
  assert.equal(hub.address(), address)
  here = false
  await eventually(() => hub.address() === null, 'the door to close')
  await assert.rejects(ask(address, { key: keys.laptop }), { code: 'ECONNREFUSED' })
  assert.deepEqual(store.live(), { ...await recordOf(process.pid), address: null })
  here = true
  tailscale.down(false)
  await eventually(() => hub.address() === address, 'the door to open')
  assert.equal((await ask(address, { key: keys.laptop })).status, 200)
})

test('the address stays the same after a restart', POSIX, async t => {
  const { hub, open, keys, started, store } = await setup(t)
  const address = hub.address()
  assert.deepEqual(started, { address })
  await hub.close()
  assert.deepEqual([hub.address(), store.live()], [null, null])
  const again = open()
  t.after(() => again.close({ waitMs: 0 }))
  assert.deepEqual(await again.start(), { address })
  assert.equal((await ask(address, { key: keys.laptop })).status, 200)
})

test('a taken port is said once and tried again, never changed', POSIX, async t => {
  const { hub, store, lines, keys } = await setup(t, { start: false })
  const { port } = store.settings()
  const other = tcp()
  await new Promise(ok => other.listen(port, HERE, ok))
  assert.deepEqual(await hub.start(), { waiting: 'port' })
  await sleep(150)
  assert.equal(hub.address(), null)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /port/)
  await new Promise(ok => other.close(ok))
  await eventually(() => hub.address() === `${HERE}:${port}`, 'the same port')
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
})

test('it waits for Tailscale and for a port to be chosen', POSIX, async t => {
  const { hub, tailscale, store } = await setup(t, { start: false })
  const { port } = store.settings()
  store.saveSettings({ on: true })
  assert.deepEqual(await hub.start(), { waiting: 'settings' })
  tailscale.down(true)
  store.saveSettings({ on: true, port })
  await sleep(150)
  assert.equal(hub.address(), null)
  tailscale.down(false)
  await eventually(() => hub.address() === `${HERE}:${port}`, 'the hub to listen')
})

test('it listens on the one address only', LINUX, async t => {
  const { store } = await setup(t)
  const port = store.settings().port.toString(16).toUpperCase().padStart(4, '0')
  const listening = ['tcp', 'tcp6'].flatMap(table => readFileSync(`/proc/net/${table}`, 'utf8').split('\n').map(line => line.trim().split(/\s+/)).filter(([, local, , state]) => local?.endsWith(`:${port}`) && state === '0A').map(([, local]) => `${table} ${local}`))
  assert.deepEqual(listening, [`tcp 0100007F:${port}`])
})

test('no key of a caller is in a file or a log line, and the files are the owner’s only', POSIX, async t => {
  const { hub, keys, store, lines, home } = await setup(t)
  chmodSync(store.folder, 0o755)
  store.saveCallers(store.callers())
  await ask(hub.address(), { key: keys.laptop })
  await ask(hub.address(), { key: keys.mini, path: `/v1/messages?key=${keys.mini}` })
  await ask(hub.address(), { key: WRONG })
  await eventually(() => store.seen().c1?.at && store.seen().c2?.refused, 'both callers to be seen')
  const names = readdirSync(store.folder).filter(name => name !== 'usage')
  assert.deepEqual(names.map(name => name.replace(/^(lists\.lock)\.\d+$/, '$1')).sort(), ['accounts.json', 'callers.json', 'hub.json', 'lists.lock', 'live.json', 'seen.json'])
  const text = [...names.map(name => readFileSync(join(store.folder, name), 'utf8')), ...lines].join('\n')
  assert.ok(text.includes(hashOf(keys.laptop)))
  for (const key of [keys.laptop, keys.mini, WRONG]) assert.ok(!text.includes(key.slice(4)))
  assert.equal(statSync(store.folder).mode & 0o777, 0o700)
  for (const name of names) assert.equal(statSync(join(store.folder, name)).mode & 0o777, 0o600, name)
  assert.equal(home.home, join(store.folder, '..'))
})

test('a removed caller and a switched-off account count from the next request, and an open answer is finished', POSIX, async t => {
  const { held, answer } = holding()
  const { hub, keys, store, provider } = await setup(t, { answer })
  const [laptop] = store.callers()
  const first = await send(hub.address(), { key: keys.laptop }).answered
  store.saveAccounts([account(provider.address, { on: false })])
  assert.ok((await ask(hub.address(), { key: keys.laptop })).status >= 400)
  store.saveAccounts([account(provider.address)])
  store.saveCallers([])
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 401)
  assert.equal(provider.requests.length, 1)
  held[0].end('data: 2\n\n')
  assert.equal(String(await bytesOf(first)), 'data: 1\n\ndata: 2\n\n')
  store.saveCallers([laptop])
  assert.equal((await send(hub.address(), { key: keys.laptop }).answered).statusCode, 200)
})

test('a broken file keeps the last good list and is said once', POSIX, async t => {
  const { hub, keys, store, lines } = await setup(t)
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
  for (const [name, text] of [['callers.json', '{"callers": ['], ['accounts.json', '{"accounts": 7}']]) {
    writeFileSync(join(store.folder, name), text)
    for (let i = 0; i < 2; i++) assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 200)
    await sleep(60)
    assert.equal(lines.filter(line => line.includes(name)).length, 1)
  }
  await eventually(() => store.seen().c1?.at, 'the time of the request')
  assert.throws(() => store.callers(), /callers\.json/)
  assert.throws(() => store.accounts(), /accounts\.json/)
})

test('a list that is broken at the start lets nobody in', POSIX, async t => {
  const { hub, keys, store } = await setup(t, { start: false })
  writeFileSync(join(store.folder, 'callers.json'), 'no')
  await hub.start()
  assert.equal((await ask(hub.address(), { key: keys.laptop })).status, 401)
})

test('a hub that ends leaves the file of the hub that took over', POSIX, async t => {
  const { hub, store } = await setup(t)
  const next = { pid: 2 ** 22 + 1, address: '127.0.0.1:1' }
  store.setLive(next)
  await hub.close()
  assert.deepEqual(store.live(), next)
})

test('the devices of the tailnet are listed', POSIX, async t => {
  const { tailscale, network } = await setup(t, { start: false })
  tailscale.status({
    BackendState: 'Running',
    Self: { ID: 'n1', UserID: ME, DNSName: 'desktop.example.ts.net.', HostName: 'Desktop', TailscaleIPs: ['100.64.0.1'] },
    Peer: { k: { ID: 'n2', UserID: 7, DNSName: '', HostName: 'server', TailscaleIPs: ['100.64.0.2'], Tags: ['tag:server'] } },
  })
  assert.deepEqual(await network.devices(), [
    { id: 'n1', user: String(ME), name: 'desktop', dns: 'desktop.example.ts.net', addresses: ['100.64.0.1'], tagged: false, self: true },
    { id: 'n2', user: '7', name: 'server', dns: '', addresses: ['100.64.0.2'], tagged: true, self: false },
  ])
  tailscale.status({ BackendState: 'Stopped' })
  await assert.rejects(network.devices())
  tailscale.down(true)
  await assert.rejects(network.devices())
})

test('a user id larger than a number holds stays exact, and an answer without a device is no answer', POSIX, async t => {
  const { dir, network } = await setup(t, { start: false })
  writeFileSync(join(dir, 'tailscale', `${HERE}.json`), '{"Node":{"StableID":"n1","User":9007199254740993,"Addresses":["127.0.0.1/32"]}}')
  assert.deepEqual(await network.whois(HERE), { id: 'n1', user: '9007199254740993', tagged: false, routes: [], addresses: [HERE] })
  writeFileSync(join(dir, 'tailscale', `${HERE}.json`), '{}')
  await assert.rejects(network.whois(HERE))
})

for (const [name, change] of [
  ['steady', clock => clock.pass(61)],
  ['ahead', clock => { clock.set(HOURS); clock.pass(61) }],
  ['back', clock => { clock.set(-HOURS); clock.pass(61) }],
  ['ahead and back again', async (clock, look) => { clock.set(HOURS); clock.pass(61); await look(); clock.set(0); clock.pass(61) }],
  ['an hour later', clock => { clock.turn(-3590); clock.pass(3600) }],
  ['after a sleep', clock => clock.sleep(HOURS)],
]) {
  test(`the hub asks Tailscale again in time, whatever the clock does (${name})`, async t => {
    const clock = twoClocks(t)
    const { key, hash } = newKey()
    let known = true
    let looks = 0
    const who = { id: 'n1', user: '1', addresses: [THERE], routes: [], tagged: false }
    const network = { allowed: () => true, address: async () => HERE, whois: async () => { looks++; return known ? who : null } }
    const device = { id: 'n1', user: '1' }
    const admit = createAdmission({ callers: () => [{ id: 'c1', name: 'Laptop', hash, device }], network, limits: { each: 9 }, log() {}, seen: { used() {}, refused() {} } })
    const answer = async (given = key) => {
      const said = await admit({ headers: { 'x-api-key': given }, socket: { remoteAddress: THERE } })
      said.done?.()
      return said.reason ?? 'welcome'
    }
    assert.equal(await answer(), 'welcome')
    clock.pass(29)
    assert.deepEqual([await answer(), looks], ['welcome', 1])
    await change(clock, async () => assert.equal(await answer(), 'welcome'))
    known = false
    assert.equal(await answer(), 'unknown_device')

    known = true
    const isHub = createHubCheck(network, { silentMs: 0 })
    assert.equal(await isHub(THERE, device), true)
    await change(clock, async () => assert.equal(await isHub(THERE, device), true))
    known = false
    assert.equal(await isHub(THERE, device), false)
  })
}

test('an answer of Tailscale is as old as its question', async t => {
  const clock = twoClocks(t)
  const { key, hash } = newKey()
  const device = { id: 'n1', user: '1' }
  let looks = 0
  const network = {
    allowed: () => true,
    address: async () => HERE,
    whois: async () => {
      if (++looks % 2 === 0) return null
      clock.sleep(HOURS)
      return { ...device, addresses: [THERE], routes: [], tagged: false }
    },
  }
  const admit = createAdmission({ callers: () => [{ id: 'c1', name: 'Laptop', hash, device }], network, limits: { each: 9 }, log() {}, seen: { used() {}, refused() {} } })
  const answer = async () => (await admit({ headers: { 'x-api-key': key }, socket: { remoteAddress: THERE } })).reason ?? 'welcome'
  assert.deepEqual([await answer(), await answer()], ['welcome', 'unknown_device'])
  const isHub = createHubCheck(network, { silentMs: 0 })
  assert.deepEqual([await isHub(THERE, device), await isHub(THERE, device)], [true, false])
})

test('wrong keys are counted for a minute, whatever the clock does', async t => {
  const clock = twoClocks(t)
  const { key, hash } = newKey()
  const who = { id: 'n1', user: '1', addresses: [THERE], routes: [], tagged: false }
  const admit = createAdmission({ callers: () => [{ id: 'c1', name: 'Laptop', hash, device: { id: 'n1', user: '1' } }], network: { whois: async () => who }, limits: { each: 9 }, log() {}, seen: { used() {}, refused() {} } })
  const answer = async given => (await admit({ headers: { 'x-api-key': given }, socket: { remoteAddress: THERE } })).reason ?? 'welcome'
  for (const seconds of [HOURS, -HOURS, 0]) {
    clock.set(seconds)
    for (let i = 0; i < 10; i++) assert.equal(await answer(newKey().key), 'wrong_key')
    clock.set(0)
    assert.equal(await answer(newKey().key), 'too_many_tries')
    assert.equal(await answer(key), 'welcome')
    clock.pass(61)
    assert.equal(await answer(newKey().key), 'wrong_key')
    clock.pass(61)
  }
})

test('the model of the hub is told to a computer that may use it, to nobody else, and counts as no request', POSIX, async t => {
  const { hub, home, store, provider, keys } = await setup(t)
  store.saveAccounts([account(provider.address, { models: ['qwen3:30b'] })])
  const its = { method: 'GET', path: '/legan/model', body: '' }
  const told = await ask(hub.address(), { ...its, key: keys.laptop })
  assert.deepEqual([told.status, JSON.parse(told.body)], [200, { model: 'qwen3:30b', responses: null }])
  for (const [what, more] of Object.entries({ 'no key': {}, 'a wrong key': { key: newKey().key }, 'the key of another device': { key: keys.mini }, 'a web page': { key: keys.laptop, headers: { origin: 'https://example.com' } } })) {
    const { status, body } = await ask(hub.address(), { ...its, ...more })
    assert.deepEqual([status, body.includes('qwen3')], [401, false], what)
  }
  store.saveAccounts([account(provider.address, { models: ['qwen3:30b'] }), account(provider.address, { id: 'a2', form: 'responses', models: ['gpt-made-up'] })])
  assert.deepEqual(JSON.parse((await ask(hub.address(), { ...its, key: keys.laptop })).body), { model: 'qwen3:30b', responses: 'gpt-made-up' })
  store.saveAccounts([account(provider.address, { also: ['responses'], models: ['speaks-both'] }), account(provider.address, { id: 'a2', form: 'responses', models: ['gpt-made-up'] })])
  assert.deepEqual(JSON.parse((await ask(hub.address(), { ...its, key: keys.laptop })).body), { model: 'speaks-both', responses: 'speaks-both' }, 'an account that speaks both forms')
  assert.equal(provider.requests.length, 0)
  await hub.close({ waitMs: 0 })
  assert.equal(await readTotals(home), null)
})

test('the hub’s own computer sends its work through its own hub', POSIX, async t => {
  const { hub, home, keys, network, provider } = await setup(t)
  hubUse(home).save({ join: 'join-own', name: 'Laptop', address: hub.address(), device: { id: LAPTOP.StableID, user: String(ME) }, key: keys.laptop })
  const door = await openNear({ home, join: 'join-own', kind: 'chat', chosen: 'a1', network })
  t.after(() => door.close())
  const answer = await ask(new URL(door.address).host, { key: door.key })
  assert.deepEqual([answer.status, provider.requests.length], [200, 1])
})
