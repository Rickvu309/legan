import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect, createServer as tcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as run } from 'node:test'
import { legan } from '../home.mjs'
import { hubUse } from '../hub-join.mjs'
import { openNear } from '../hub-near.mjs'
import { createDoor } from '../hub.mjs'
import { within } from './clock.mjs'
import { HUBS_SAY, ask, begin, bytesOf, freePort, listen, standInProvider, waitEvent } from './hub-provider.mjs'
import { WIDE, eventually, sleep } from './harness.mjs'
import { createOldDoor, eitherDoor } from './old-hub.mjs'

const test = (name, body) => run(name, { timeout: 2 * WIDE }, body)
const HUB_KEY = `lgh_${'h'.repeat(43)}`
const PROVIDER_KEY = 'made-up-provider-key'
const MB = 1024 * 1024
const joined = (port, more = {}) => ({ join: 'join-1', name: 'Desktop', address: `127.0.0.1:${port}`, device: { id: 'nDESKTOP', user: '1' }, key: HUB_KEY, ...more })

const DESKTOP = { id: 'nDESKTOP', user: '1', tagged: false, routes: [], addresses: ['127.0.0.1'] }
const tailnet = more => ({ allowed: address => address === '127.0.0.1', address: async () => '127.0.0.2', whois: async () => DESKTOP, ...more })

async function near(t, port, { joinedBy = {}, ...options } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-near-'))
  const home = legan(join(dir, 'home'))
  const use = hubUse(home)
  use.save(joined(port, joinedBy))
  const door = await openNear({ home, join: joinedBy.join ?? 'join-1', kind: 'document', network: tailnet(), ...options })
  t.after(async () => {
    await door.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const facts = []
  door.ended.then(fact => facts.push(fact))
  return { dir, home, use, door, facts, port: Number(new URL(door.address).port), headers: { 'x-api-key': door.key } }
}

async function chain(t, { answer, accounts, old, ...options } = {}) {
  const provider = await standInProvider(t, answer)
  const hubSaw = []
  const paths = []
  const doors = {
    admit: async req => { hubSaw.push(req.headers); paths.push(`${req.method} ${req.url}`); return req.headers['x-api-key'] === HUB_KEY || req.headers.authorization === `Bearer ${HUB_KEY}` ? { caller: { id: 'c1', name: 'Laptop' }, done() {} } : { status: 401, reason: 'wrong_key' } },
    accounts: () => accounts ?? ['anthropic', 'responses'].map(form => ({ id: form, label: 'Work key', form, address: provider.address, key: PROVIDER_KEY, models: null, on: true })),
  }
  const hub = createDoor(doors)
  const at = await listen(old ? eitherDoor(t, old, createOldDoor(doors), hub) : hub.server)
  t.after(() => hub.close())
  return { provider, hub, hubSaw, paths, at, ...await near(t, at, options) }
}

async function standInHub(t, answer, options) {
  const server = createServer((req, res) => { req.resume().on('end', () => answer(req, res)) })
  const at = await listen(server)
  t.after(() => { server.close(); server.closeAllConnections() })
  return { server, ...await near(t, at, options) }
}

const said = ({ body }) => JSON.parse(body).error.message

for (const [form, path] of [['Anthropic', '/v1/messages?beta=true'], ['Responses', '/v1/responses']]) {
  test(`${form}: a piece passes both doors before the next one is sent, byte for byte`, async t => {
    const pieces = ['data: {"a":1}\n\n', 'data: chào\r\n\r\n', 'data: [DONE]\n\n']
    let next
    const { provider, port, headers } = await chain(t, {
      answer: async (_, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        for (const piece of pieces) { res.write(piece); await within(20_000, new Promise(ok => { next = ok }), 'the caller to read the streamed piece') }
        res.end()
      },
    })
    const body = '{"model":"m",  "text":"chào"}'
    const { req, answered } = begin(port, { path, headers })
    req.end(body)
    const reader = (await answered)[Symbol.asyncIterator]()
    for (const piece of pieces) {
      assert.equal(String((await within(15_000, reader.next(), 'the next streamed answer piece')).value), piece)
      next()
    }
    assert.equal((await within(15_000, reader.next(), 'the end of the streamed answer')).done, true)
    assert.equal(provider.requests[0].path, path)
    assert.equal(String(provider.requests[0].body), body)
  })
}

test('the hub gets its own key and the kind of work, and nothing of the program’s sign-in', async t => {
  const { provider, port, door, hubSaw } = await chain(t)
  const own = { authorization: `Bearer ${door.key}`, cookie: 'a=b', 'chatgpt-account-id': 'acc', 'x-legan-work': 'build', 'x-legan-caller': 'x', 'anthropic-version': '2023-06-01', 'x-app': 'cli' }
  assert.equal((await ask(port, { headers: own, body: '{}' })).status, 200)
  assert.equal((await ask(port, { path: '/v1/responses', headers: own, body: '{}' })).status, 200)
  for (const seen of hubSaw) {
    assert.equal(seen['x-legan-work'], 'document')
    assert.equal(seen.authorization, `Bearer ${HUB_KEY}`)
    assert.deepEqual([seen.cookie, seen['chatgpt-account-id'], seen['x-legan-caller'], seen['anthropic-version'], seen['x-app']], [undefined, undefined, undefined, '2023-06-01', 'cli'])
    assert.ok(!JSON.stringify(seen).includes(door.key))
  }
  for (const { headers } of provider.requests) assert.doesNotMatch(JSON.stringify(headers), /lgh_|lgj_|x-legan/)
})

test('a request without the key of this job is refused and goes no further', async t => {
  const first = await chain(t)
  const second = await near(t, first.at)
  const { port, headers, door, hubSaw, facts } = first
  const others = ['', door.key.slice(1), `${door.key.slice(0, -1)}é`, `${door.key.slice(0, -2)}é`]
  const wrong = [{}, ...others.flatMap(key => [{ 'x-api-key': key }, { authorization: `Bearer ${key}` }]), { 'x-api-key': second.door.key }, { 'x-api-key': HUB_KEY }, { 'x-api-key': `${door.key}x` }, { authorization: door.key }, { ...headers, host: `localhost:${port}` }, { ...headers, host: 'example.com' }]
  for (const one of wrong) {
    const answer = await ask(port, { headers: one, body: '{}' })
    assert.deepEqual([answer.status, answer.body.length, answer.headers.connection], [401, 0, 'close'])
  }
  assert.equal(hubSaw.length, 0)
  assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
  assert.deepEqual(facts, [])
})

test('it listens on this computer only, and a WebSocket and other paths are refused', async t => {
  const { door, port, headers, hubSaw } = await chain(t)
  assert.match(door.address, /^http:\/\/127\.0\.0\.1:\d+$/)
  for (const path of ['/v0/management/config', '/v1/chat/completions', '/v1//messages', '/']) {
    const { status, body } = await ask(port, { path, headers, body: '{}' })
    assert.deepEqual([status, JSON.parse(body).error.message], [404, HUBS_SAY])
  }
  const socket = connect(port, '127.0.0.1')
  socket.write(`GET /v1/responses HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\nx-api-key: ${door.key}\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n`)
  assert.match(String(await bytesOf(socket)), /^HTTP\/1\.1 426 /)
  assert.equal(hubSaw.length, 0)
})

test('a large prompt passes, and one above the cap is refused here', async t => {
  const { port, headers, provider, hubSaw } = await chain(t, { limits: { body: 8 * MB } })
  const body = Buffer.alloc(8 * MB, 'abcdefg')
  assert.equal((await ask(port, { headers, body })).status, 200)
  assert.ok(provider.requests[0].body.equals(body))
  assert.equal((await ask(port, { headers, body: Buffer.alloc(9 * MB) })).status, 413)
  assert.equal(hubSaw.length, 1)
})

test('the request at the provider ends when the program leaves, and when the job ends', async t => {
  const { port, headers, provider, door, facts } = await chain(t, { answer: (_, res) => res.write('one ') })
  for (const leave of [req => req.destroy(), () => door.close()]) {
    const { req, answered } = begin(port, { headers })
    req.end('{}')
    const res = await answered
    res.on('error', () => {})
    await waitEvent(res, 'data', 'the provider to begin answering before the job ends')
    leave(req)
    await eventually(() => provider.requests.at(-1).left)
  }
  assert.equal(await within(20_000, door.ended, 'the job door to close'), null)
  assert.equal(facts.length, 1)
  await assert.rejects(ask(port, { headers, body: '{}' }))
})

test('a join that is gone, or another one, ends the access of the job from the next request', async t => {
  for (const change of [use => use.clear(), use => use.save(joined(1, { join: 'join-2' }))]) {
    const { port, headers, use, door, hubSaw } = await chain(t)
    assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
    const saved = use.read()
    change(use)
    const refused = await ask(port, { headers, body: '{}' })
    assert.equal(refused.status, 402)
    const fact = await door.ended
    assert.deepEqual([fact.reason, fact.message], ['hub_left', said(refused)])
    use.save(saved)
    assert.equal((await ask(port, { headers, body: '{}' })).status, 402, 'the job stays without access')
    assert.equal(hubSaw.length, 1)
  }
})

test('a new address of the same join is used from the next request', async t => {
  const first = await chain(t)
  const second = await chain(t)
  first.use.save(joined(second.at))
  assert.equal((await ask(first.port, { headers: first.headers, body: '{}' })).status, 200)
  assert.deepEqual([first.hubSaw.length, second.hubSaw.length], [0, 1])
})

test('a hub that can’t be reached is off, once and for the whole job', async t => {
  const { port, headers, door } = await near(t, await freePort(), { limits: { connectMs: 1200 } })
  const asked = Date.now()
  const refused = await ask(port, { headers, body: '{}' })
  assert.ok(Date.now() - asked > 600, 'it tried again before it gave up')
  assert.match(said(refused), /Desktop/)
  assert.doesNotMatch(said(refused), /127\.0\.0\.1|lgh_/)
  assert.equal((await door.ended).reason, 'hub_off')
  const again = await ask(port, { headers, body: '{}' })
  assert.deepEqual([again.status, again.headers['x-should-retry']], [402, 'false'])
})

async function hubToCome(t, options) {
  const at = await freePort()
  const arrived = []
  const server = createServer(async (req, res) => {
    arrived.push(String(await bytesOf(req)))
    res.end('here')
  })
  const connected = []
  server.on('connection', socket => connected.push(socket))
  t.after(() => { server.close(); server.closeAllConnections() })
  return { arrived, connected, come: () => listen(server, at), ...await near(t, at, options) }
}

test('a prompt waits for a hub that starts again, and arrives once', async t => {
  const { port, headers, facts, arrived, connected, come } = await hubToCome(t)
  const answers = ['{"model":"one"}', '{"model":"two"}'].map(body => ask(port, { headers, body }))
  await sleep(700)
  await come()
  for (const { status, body } of await Promise.all(answers)) assert.deepEqual([status, String(body)], [200, 'here'])
  assert.deepEqual(arrived.toSorted(), ['{"model":"one"}', '{"model":"two"}'])
  assert.deepEqual([connected.length, facts], [2, []])
})

for (const [what, network, quick = true] of [
  ['another device', { whois: async () => ({ ...DESKTOP, id: 'nOTHER' }) }],
  ['a device of another user', { whois: async () => ({ ...DESKTOP, user: '2' }) }],
  ['a device that only routes to the address', { whois: async () => ({ ...DESKTOP, addresses: ['127.0.0.9'] }) }],
  ['an address outside the tailnet', { allowed: () => false }],
  ['an address Tailscale doesn’t know', { whois: async () => null }, false],
  ['a Tailscale that doesn’t answer', { whois: async () => { throw new Error('silent') } }, false],
  ['a Tailscale that is off', { address: async () => null }, false],
]) test(`nothing is sent to ${what}, and the job ends`, async t => {
  const { port, headers, door, arrived, connected, come } = await hubToCome(t, { network: tailnet(network), limits: { silentMs: 1200 } })
  await come()
  const asked = Date.now()
  const refused = await ask(port, { headers, body: '{}' })
  assert.equal(Date.now() - asked < 400, quick)
  const fact = await door.ended
  assert.deepEqual([refused.status, fact.reason, fact.message], [402, 'hub_off', said(refused)])
  assert.equal((await ask(port, { headers, body: '{}' })).status, 402)
  assert.deepEqual([arrived, connected.length], [[], 0])
})

test('the device is looked up again after 30 seconds, and a change between two requests ends the job', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  let who = DESKTOP
  let looked = 0
  const network = tailnet({ whois: async () => { looked++; return who } })
  const { port, headers, door, arrived, connected, come } = await hubToCome(t, { network })
  await come()
  const statuses = []
  for (const ms of [0, 29_999, 1]) {
    t.mock.timers.tick(ms)
    statuses.push([(await ask(port, { headers, body: '{}' })).status, looked])
  }
  who = { ...DESKTOP, id: 'nOTHER' }
  t.mock.timers.tick(30_000)
  statuses.push([(await ask(port, { headers, body: '{}' })).status, looked])
  assert.deepEqual(statuses, [[200, 1], [200, 1], [200, 2], [402, 3]])
  assert.deepEqual([(await door.ended).reason, arrived.length, connected.length], ['hub_off', 3, 3])
})

test('a new device in the saved join counts at once', async t => {
  const { port, headers, door, use, hubSaw, at } = await chain(t)
  assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
  use.save(joined(at, { device: { id: 'nOTHER', user: '1' } }))
  assert.equal((await ask(port, { headers, body: '{}' })).status, 402)
  assert.deepEqual([(await door.ended).reason, hubSaw.length], ['hub_off', 1])
})

test('a Tailscale that is silent for a moment ends nothing', async t => {
  let looked = 0
  const network = tailnet({ whois: async () => { if (++looked < 3) throw new Error('silent'); return DESKTOP } })
  const { port, headers, facts, hubSaw } = await chain(t, { network })
  assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
  assert.deepEqual([looked, facts, hubSaw.length], [3, [], 1])
})

test('a prompt that waits for its hub doesn’t go to a device that took the address', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  let who = DESKTOP
  const { port, headers, door, connected, come } = await hubToCome(t, { network: tailnet({ whois: async () => who }) })
  const refused = ask(port, { headers, body: '{}' })
  await sleep(200)
  who = { ...DESKTOP, id: 'nOTHER' }
  t.mock.timers.tick(30_000)
  await come()
  assert.equal((await refused).status, 402)
  assert.deepEqual([(await door.ended).reason, connected.length], ['hub_off', 0])
})

test('the look for the device ends when the program leaves, when the job ends, and when the join is gone', async t => {
  for (const [stop, facts] of [[({ req }) => req.destroy(), []], [({ door }) => door.close(), [null]], [({ use }) => use.clear(), ['hub_left']]]) {
    let looked = 0
    const c = await hubToCome(t, { network: tailnet({ whois: async () => { looked++; throw new Error('silent') } }) })
    await c.come()
    const { req, answered } = begin(c.port, { headers: c.headers })
    answered.catch(() => {})
    req.on('error', () => {}).end('{}')
    await eventually(() => looked === 1, 'the first look')
    await stop({ ...c, req })
    await sleep(1200)
    assert.deepEqual([looked, c.facts.map(fact => fact && fact.reason), c.connected.length], [1, facts, 0])
  }
})

test('after an answer that broke off, the door doesn’t look for the hub at another device', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  let who = DESKTOP
  let connections = 0
  const server = tcp(socket => {
    connections++
    socket.on('error', () => {}).once('data', () => {
      socket.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\none')
      who = { ...DESKTOP, id: 'nOTHER' }
      t.mock.timers.tick(30_000)
      setTimeout(() => socket.destroy(), 50)
    })
  })
  const at = await listen(server)
  t.after(() => server.close())
  const { port, headers, door } = await near(t, at, { network: tailnet({ whois: async () => who }) })
  await assert.rejects(ask(port, { headers, body: '{}' }))
  assert.deepEqual([(await door.ended).reason, connections], ['hub_off', 1])
})

test('a prompt that went out is never sent again', async t => {
  let prompts = 0
  const server = tcp(socket => {
    socket.on('error', () => {}).once('data', piece => {
      if (String(piece).includes(HUB_KEY)) prompts++
      socket.destroy()
    })
  })
  const { port, headers, door } = await near(t, await listen(server))
  t.after(() => server.close())
  const asked = Date.now()
  assert.equal((await ask(port, { headers, body: '{}' })).status, 402)
  assert.ok(Date.now() - asked < 400)
  assert.equal((await door.ended).reason, 'hub_off')
  await sleep(700)
  assert.equal(prompts, 1)
})

test('the waiting ends when the program leaves, when the job ends, and when the join is gone', async t => {
  for (const [stop, reason] of [[({ req }) => req.destroy(), undefined], [({ door }) => door.close(), null]]) {
    const { port, headers, door, facts, connected, come } = await hubToCome(t)
    const { req } = begin(port, { headers })
    req.end('{}')
    await sleep(200)
    assert.deepEqual([req.destroyed, facts], [false, []], 'it waits')
    await stop({ req, door })
    await come()
    await sleep(700)
    assert.deepEqual([connected.length, facts], [0, reason === undefined ? [] : [reason]])
  }
  const { port, headers, door, use, connected, come } = await hubToCome(t)
  const refused = ask(port, { headers, body: '{}' })
  await sleep(200)
  use.clear()
  await come()
  assert.equal((await refused).status, 402)
  assert.deepEqual([(await door.ended).reason, connected.length], ['hub_left', 0])
})

test('a hub that goes away in an answer is off, and a provider that breaks off is not', async t => {
  const { port, headers, provider, hub, door, facts } = await chain(t, { answer: async (_, res) => { res.write('one '); await sleep(30); res.destroy() } })
  await assert.rejects(ask(port, { headers, body: '{}' }))
  await sleep(200)
  assert.deepEqual(facts, [])
  provider.answer = (_, res) => res.write('one ')
  const { req, answered } = begin(port, { headers })
  req.end('{}')
  const res = await answered
  const broken = assert.rejects(bytesOf(res))
  await hub.close()
  await broken
  assert.equal((await door.ended).reason, 'hub_off')
  assert.equal(provider.requests.length, 2)
})

test('a hub that turns this computer away ends the job', async t => {
  const { port, headers, door, use } = await chain(t)
  use.save(joined(use.read().address.split(':')[1], { key: `lgh_${'x'.repeat(43)}` }))
  const refused = await ask(port, { headers, body: '{}' })
  assert.equal(refused.status, 402)
  assert.deepEqual([(await door.ended).reason, (await door.ended).message], ['hub_refused', said(refused)])
})

test('no account for a model is told, but does not end a job that can go on with another model', async t => {
  const { port, headers, door, facts, provider } = await chain(t, { accounts: [{ id: 'a', label: 'Work key', form: 'anthropic', address: 'http://127.0.0.1:9', key: PROVIDER_KEY, models: ['small'], on: true }] })
  const refused = await ask(port, { headers, body: '{"model":"large"}' })
  assert.equal(refused.status, 402, 'Claude Code asks again after a 403 when its key comes from a helper')
  await sleep(50)
  assert.deepEqual([facts, provider.requests.length], [[], 0])
  await door.close()
  assert.equal((await door.ended).reason, 'hub_no_account')
})

test('an account that its provider refused is told apart from no account', async t => {
  const { port, headers, door } = await chain(t, { answer: (_, res) => res.writeHead(401).end() })
  const refused = await ask(port, { headers, body: '{}' })
  assert.equal(refused.status, 402, 'Claude Code asks again after a 403 when its key comes from a helper')
  await door.close()
  assert.equal((await door.ended).reason, 'hub_account_refused')
})

test('when the hub waits to hear from Legan, the job ends as with a silent hub, and only the hub can say so', async t => {
  const waits = { 'x-legan-hub': 'not_heard' }
  let told = 0
  const hub = await standInHub(t, (_, res) => res.writeHead(503, waits).end('{}'), { onLimit: () => { told++ } })
  const refused = await ask(hub.port, { headers: hub.headers, body: '{}' })
  assert.deepEqual([refused.status, refused.headers['x-should-retry'], (await within(5000, hub.door.ended, 'the end of the job')).reason, told], [402, 'false', 'hub_off', 1])

  const session = await standInHub(t, (_, res) => res.writeHead(503, waits).end('{}'), { session: true })
  assert.equal((await ask(session.port, { headers: session.headers, body: '{}' })).status, 503)
  assert.deepEqual(session.facts, [])

  const forged = await chain(t, { answer: (_, res) => res.writeHead(503, waits).end('{"error":"busy"}') })
  const passed = await ask(forged.port, { headers: forged.headers, body: '{}' })
  assert.deepEqual([passed.status, passed.headers['x-legan-hub'], forged.facts], [503, undefined, []])
})

test('when every account rests, the job ends with the time, and only the hub can say so', async t => {
  const until = new Date()
  until.setHours(until.getHours() + 1, 5, 0, 0)
  const rest = { 'x-legan-hub': 'all_rest', 'x-legan-until': until.toISOString(), 'x-legan-account': encodeURIComponent('Gói của tôi') }
  const limited = await standInHub(t, (_, res) => res.writeHead(429, rest).end('{}'))
  const refused = await ask(limited.port, { headers: limited.headers, body: '{}' })
  const fact = await limited.door.ended
  assert.deepEqual({ ...fact, message: null }, { reason: 'plan_limit', message: null, until: until.toISOString(), account: 'Gói của tôi' })
  assert.match(fact.message, /^Every account on the hub that you may use rests until (.+ )?\d\d:05\.$/)
  assert.deepEqual([refused.status, said(refused)], [402, fact.message])

  const forged = await chain(t, { answer: (_, res) => res.writeHead(429, { ...rest, 'retry-after': '1' }).end('{"error":"slow down"}') })
  const passed = await ask(forged.port, { headers: forged.headers, body: '{}' })
  assert.deepEqual([passed.status, passed.headers['retry-after'], String(passed.body), passed.headers['x-legan-hub']], [429, '1', '{"error":"slow down"}', undefined])
  assert.deepEqual(forged.facts, [])
})

test('at the limit of this person the job ends with the time, and only the hub can say so', async t => {
  const until = new Date()
  until.setDate(until.getDate() + 1)
  until.setHours(0, 5, 0, 0)
  const rest = { 'x-legan-hub': 'person_limit', 'x-legan-until': until.toISOString() }
  const limited = await standInHub(t, (_, res) => res.writeHead(429, rest).end('{}'))
  const refused = await ask(limited.port, { headers: limited.headers, body: '{}' })
  const fact = await limited.door.ended
  assert.deepEqual({ ...fact, message: null }, { reason: 'plan_limit', message: null, until: until.toISOString(), account: null })
  assert.match(fact.message, /^You have used the tokens that the owner of the hub .+ allows you, until .+ 00:05\. If you need more, ask them\.$/)
  assert.deepEqual([refused.status, refused.headers['x-should-retry'], said(refused)], [402, 'false', fact.message])

  const forged = await chain(t, { answer: (_, res) => res.writeHead(429, rest).end('{"error":"slow down"}') })
  const passed = await ask(forged.port, { headers: forged.headers, body: '{}' })
  assert.deepEqual([passed.status, passed.headers['x-legan-hub'], forged.facts], [429, undefined, []])
})

test('the end of a job waits until the reached limit is passed on, and no longer than a while', async t => {
  const rest = { 'x-legan-hub': 'person_limit', 'x-legan-until': '2026-12-25T00:00:00.000Z' }
  const refuse = (_, res) => res.writeHead(429, rest).end('{}')
  const { promise: passed, resolve } = Promise.withResolvers()
  let calls = 0
  const first = await standInHub(t, refuse, { onLimit: () => { calls++; return passed } })
  for (let i = 0; i < 2; i++) assert.equal((await ask(first.port, { headers: first.headers, body: '{}' })).status, 402)
  let closed = false
  const closing = (async () => {
    await first.door.close()
    closed = true
  })()
  await sleep(50)
  assert.deepEqual([calls, first.facts, closed], [1, [], false])
  resolve()
  await closing
  assert.equal((await first.door.ended).reason, 'plan_limit')

  for (const onLimit of [() => new Promise(() => {}), () => { throw new Error('no') }, async () => { throw new Error('no') }]) {
    const lines = []
    const each = await standInHub(t, refuse, { onLimit, limits: { tellMs: 40 }, log: line => lines.push(line) })
    assert.equal((await ask(each.port, { headers: each.headers, body: '{}' })).status, 402)
    assert.equal((await each.door.ended).reason, 'plan_limit')
  }

  let others = 0
  const resting = await standInHub(t, (_, res) => res.writeHead(429, { 'x-legan-hub': 'all_rest' }).end('{}'), { onLimit: () => { others++ } })
  await ask(resting.port, { headers: resting.headers, body: '{}' })
  assert.equal((await resting.door.ended).reason, 'plan_limit')
  assert.equal(others, 0)
})

test('too many requests of this person at once pass to the program, and the job goes on', async t => {
  let first = true
  const { port, headers, facts } = await standInHub(t, (_, res) => {
    if (!first) return res.end('{}')
    first = false
    return res.writeHead(429, { 'x-legan-hub': 'person_busy', 'retry-after': '2' }).end('{}')
  })
  const refused = await ask(port, { headers, body: '{}' })
  assert.deepEqual([refused.status, refused.headers['retry-after']], [429, '2'])
  assert.deepEqual([(await ask(port, { headers, body: '{}' })).status, facts ?? []], [200, []])
})

test('a time that can’t be read is no time', async t => {
  const { port, headers, door } = await standInHub(t, (_, res) => res.writeHead(429, { 'x-legan-hub': 'all_rest', 'x-legan-until': 'soon', 'x-legan-account': '%E0%A4%A' }).end())
  await ask(port, { headers, body: '{}' })
  assert.deepEqual(await door.ended, { reason: 'plan_limit', message: 'Every account on the hub that you may use rests.', until: null, account: null })
})

test('the hub key is in nothing the job can see', async t => {
  const { port, headers, door, dir, provider } = await chain(t, { answer: (_, res) => res.writeHead(400, { 'x-echo': HUB_KEY }).end(`no ${HUB_KEY}`) })
  const answers = [await ask(port, { headers, body: '{}' })]
  provider.answer = (_, res) => res.writeHead(401).end(HUB_KEY)
  answers.push(await ask(port, { headers, body: '{}' }), await ask(port, { body: '{}' }))
  await door.close()
  const seen = JSON.stringify([answers.map(({ status, headers: got, body }) => [status, got, String(body)]), await door.ended, door, process.env, process.argv])
  assert.ok(!seen.includes(HUB_KEY.slice(4)))
  const holds = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(file => file.isFile() && readFileSync(join(file.parentPath, file.name), 'utf8').includes(HUB_KEY))
  assert.deepEqual(holds.map(({ name }) => name), ['hub-use.json'])
})

const session = { session: true, kind: null, limits: { connectMs: 300, silentMs: 300 } }

test('a session: a hub that is off is said for each request, and the next one is answered when it is back', async t => {
  const provider = await standInProvider(t)
  const server = createServer((_, res) => res.end('{}'))
  const at = await listen(server, await freePort())
  const { port, headers, facts } = await near(t, at, session)
  assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
  server.closeAllConnections()
  await new Promise(ok => server.close(ok))
  for (let turn = 0; turn < 2; turn++) {
    const off = await ask(port, { headers, body: '{}' })
    assert.deepEqual([off.status, off.headers['x-should-retry'], said(off)], [503, 'false', 'The hub on Desktop doesn’t answer.'])
  }
  const back = createServer((_, res) => res.end('{"back":1}'))
  await listen(back, at)
  t.after(() => back.close())
  assert.equal(String((await ask(port, { headers, body: '{}' })).body), '{"back":1}')
  assert.deepEqual([facts, provider.requests.length], [[], 0])
})

test('a session: Tailscale that doesn’t know the hub for a while ends nothing', async t => {
  let known = false
  const { port, headers, facts, hubSaw } = await chain(t, { ...session, network: tailnet({ whois: async () => (known ? DESKTOP : null) }) })
  assert.deepEqual([(await ask(port, { headers, body: '{}' })).status, hubSaw.length], [503, 0])
  known = true
  assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
  assert.deepEqual(facts, [])
})

test('a session: the limit of this person is said once per request, and it works again after it', async t => {
  let over = true
  const { port, headers, facts } = await standInHub(t, (_, res) => over ? res.writeHead(429, { 'x-legan-hub': 'person_limit' }).end('{}') : res.end('{}'), session)
  for (let turn = 0; turn < 2; turn++) {
    const refused = await ask(port, { headers, body: '{}' })
    assert.deepEqual([refused.status, refused.headers['x-should-retry']], [503, 'false'])
    assert.match(said(refused), /^You have used the tokens that the owner of the hub on Desktop allows you\. If you need more, ask them\.$/)
  }
  over = false
  assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
  assert.deepEqual(facts, [])
})

test('a session: accounts that rest are said once per request, and work again after it', async t => {
  let rests = true
  const { port, headers, facts } = await standInHub(t, (_, res) => rests ? res.writeHead(429, { 'x-legan-hub': 'all_rest' }).end('{}') : res.end('{}'), session)
  const rest = await ask(port, { headers, body: '{}' })
  assert.deepEqual([rest.status, said(rest)], [503, 'Every account on the hub that you may use rests.'])
  rests = false
  assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
  assert.deepEqual(facts, [])
})

test('a session: a request that no account fits is told, and the next one that an account fits is answered', async t => {
  const provider = await standInProvider(t)
  const { port, headers, facts } = await chain(t, { ...session, accounts: [{ id: 'a', label: 'Work key', form: 'anthropic', address: provider.address, key: PROVIDER_KEY, models: ['small'], on: true }] })
  const refused = await ask(port, { headers, body: '{"model":"large"}' })
  assert.deepEqual([refused.status, refused.headers['x-should-retry'], said(refused)], [402, 'false', 'No account on the hub on Desktop answers this kind of request or this model.'])
  assert.equal((await ask(port, { headers, body: '{"model":"small"}' })).status, 200)
  assert.deepEqual([facts, provider.requests.length], [[], 1])
})

test('a session: an answer that is cut ends nothing', async t => {
  let cut = true
  const { port, headers, facts } = await standInHub(t, (_, res) => { if (!cut) return res.end('{}'); res.write('one '); setTimeout(() => res.destroy(), 20) }, session)
  await assert.rejects(ask(port, { headers, body: '{}' }))
  cut = false
  assert.equal((await ask(port, { headers, body: '{}' })).status, 200)
  assert.deepEqual(facts, [])
})

test('a session ends when the hub turns this computer away, or this computer uses it no more', async t => {
  const away = await standInHub(t, (_, res) => res.writeHead(401).end(), session)
  const left = await standInHub(t, (_, res) => res.end('{}'), session)
  left.use.clear()
  for (const [{ port, headers, door }, reason] of [[away, 'hub_refused'], [left, 'hub_left']]) {
    assert.equal((await ask(port, { headers, body: '{}' })).status, 402)
    assert.equal((await door.ended).reason, reason)
    assert.equal((await ask(port, { headers, body: '{}' })).status, 402)
  }
})

test('the name of an account from the hub is hidden', async t => {
  const stored = 'QZ'.repeat(12)
  await Promise.all(Array.from({ length: stored.length + 1 }, async (_, at) => {
    const label = `${'x'.repeat(99 - at)} ${stored} and more`
    const { home, port, headers, door } = await standInHub(t, (_, res) => res.writeHead(429, { 'x-legan-hub': 'all_rest', 'x-legan-account': encodeURIComponent(label) }).end('{}'))
    home.writeConfig({ token: stored })
    await ask(port, { headers, body: '{}' })
    const { account } = await door.ended
    assert.match(account, /^x{70}/)
    assert.doesNotMatch(account, /[QZ]/)
  }))
})

const model = async (door, signal = new AbortController().signal) => (await door.asks(signal))?.model ?? null

test('the hub is asked with its own key which model a job uses that names none, and the provider hears nothing', async t => {
  const { door, provider, hubSaw, facts } = await chain(t, { accounts: [{ id: 'a', label: 'Home', form: 'anthropic', address: 'http://127.0.0.1:1', key: null, models: ['org/qwen3:30b', 'b'], on: true }] })
  assert.equal(await model(door), 'org/qwen3:30b')
  assert.deepEqual([hubSaw.length, hubSaw[0]['x-api-key'], provider.requests.length, facts], [1, HUB_KEY, 0, []])
})

for (const [what, accounts] of Object.entries({
  'takes every model': [{ form: 'anthropic', models: null, on: true }], 'is off': [{ form: 'anthropic', models: ['a'], on: false }], 'speaks the other form': [{ form: 'responses', models: ['a'], on: true }], 'comes after one that takes every model': [{ form: 'anthropic', models: null, on: true }, { form: 'anthropic', models: ['a'], on: true }],
})) test(`an account that ${what} names no model for a job`, async t => {
  assert.equal(await model((await chain(t, { accounts })).door), null)
})

for (const [what, answer] of Object.entries({
  'an older hub': (_, res) => res.writeHead(404).end('{"type":"error"}'), 'no JSON': (_, res) => res.end('sonnet'), 'null': (_, res) => res.end('null'), 'a number': (_, res) => res.end('{"model":7}'),
  'two words': (_, res) => res.end('{"model":"two words"}'), 'an option': (_, res) => res.end('{"model":"--verbose"}'), 'more than a name': (_, res) => res.end(JSON.stringify({ model: 'a'.repeat(101) })), 'far too much': (_, res) => res.end(JSON.stringify({ model: 'a', more: 'x'.repeat(5000) })), 'an answer that breaks off': (_, res) => { res.writeHead(200, { 'content-length': 50 }); res.write('{"mo'); setTimeout(() => res.destroy(), 20) },
})) test(`${what} names no model, and the door stays open`, async t => {
  const { door, facts } = await standInHub(t, answer)
  assert.equal(await model(door), null)
  assert.deepEqual(facts, [])
})

test('a hub that says nothing, one that is away and a stopped job hold the start up no longer than the limit', async t => {
  const limits = { modelMs: 300 }
  const quick = async (door, signal = new AbortController().signal, ms = 1500) => {
    const from = performance.now()
    assert.equal(await model(door, signal), null)
    assert.ok(performance.now() - from < ms)
  }
  const silent = await standInHub(t, () => {}, { limits })
  await quick(silent.door)
  await quick(silent.door, AbortSignal.abort(), 200)
  const slow = await standInHub(t, (_, res) => { res.writeHead(200); res.write('{') }, { limits })
  await quick(slow.door)
  await quick((await near(t, await freePort(), { limits })).door)
  await quick((await near(t, await freePort(), { limits, network: tailnet({ whois: () => new Promise(() => {}) }) })).door)
  assert.deepEqual([silent.facts, slow.facts], [[], []])
})

test('a hub that starts again a moment later still names its model', async t => {
  const port = await freePort()
  const { door } = await near(t, port)
  const asked = model(door)
  await new Promise(ok => setTimeout(ok, 400))
  const server = createServer((_, res) => res.end('{"model":"qwen3:30b"}'))
  await listen(server, port)
  t.after(() => { server.close(); server.closeAllConnections() })
  assert.equal(await asked, 'qwen3:30b')
})

test('a hub that can’t answer now is asked again for its model, up to the limit', async t => {
  let asked = 0
  const busy = await standInHub(t, (_, res) => ++asked < 3 ? res.writeHead(503).end() : res.end('{"model":"qwen3:30b"}'))
  assert.deepEqual([await model(busy.door), asked], ['qwen3:30b', 3])
  const always = await standInHub(t, (_, res) => res.writeHead(503).end(), { limits: { modelMs: 600 } })
  const from = performance.now()
  assert.equal(await model(always.door), null)
  assert.ok(performance.now() - from < 2000)
  assert.deepEqual([busy.facts, always.facts], [[], []])
})

test('a model is asked for by the form of the request, and an older hub is told from one that names none', async t => {
  const names = async body => {
    const { door } = await standInHub(t, (_, res) => res.end(JSON.stringify(body)))
    return Promise.all(['anthropic', 'responses'].map(async form => (await door.asks(new AbortController().signal, form)).model))
  }
  assert.deepEqual(await names({ model: 'one', responses: 'two' }), ['one', 'two'])
  assert.deepEqual(await names({ model: 'one' }), ['one', undefined])
  assert.deepEqual(await names({ model: 'one', responses: null }), ['one', null])
})

test('another device at the hub’s address is not asked for a model, and neither is a hub this computer left', async t => {
  let asked = 0
  const other = await standInHub(t, (_, res) => { asked++; res.end('{"model":"m"}') }, { network: tailnet({ whois: async () => ({ ...DESKTOP, id: 'nOTHER' }) }) })
  assert.equal(await model(other.door), null)
  const left = await standInHub(t, (_, res) => { asked++; res.end('{"model":"m"}') })
  left.use.clear()
  assert.equal(await model(left.door), null)
  assert.equal(asked, 0)
})

const WATCH = { askMs: 60, signMs: 40, lostMs: 240 }
const LOST = 'The hub on Desktop doesn’t answer.'

async function quietHub(t, { life = null, serve = () => {}, ...options } = {}) {
  const asks = []
  const hub = { life, asks }
  const made = await standInHub(t, (req, res) => {
    if (req.url !== '/legan/model') return serve(req, res)
    asks.push(req.headers)
    if (hub.life) res.writeHead(hub.life).end()
  }, { limits: WATCH, ...options })
  return Object.assign(hub, made)
}

const start = ({ port, headers }) => {
  const { req, answered } = begin(port, { headers })
  req.end('{}')
  return answered
}

async function untilLost({ facts }, from) {
  await eventually(() => facts.length, 'the hub to count as lost')
  assert.deepEqual([facts[0]?.reason, facts[0]?.message], ['hub_off', LOST])
  return performance.now() - from
}

test('a hub that takes a request and falls silent ends the job after the limit, also before the first byte', async t => {
  for (const serve of [() => {}, (_, res) => { res.writeHead(200); res.write('one ') }]) {
    const hub = await quietHub(t, { serve })
    const from = performance.now()
    const cut = assert.rejects(start(hub).then(bytesOf))
    assert.ok(await untilLost(hub, from) >= WATCH.lostMs)
    await cut
    assert.ok(hub.asks.length >= 2)
    assert.ok(hub.asks.every(headers => headers['x-api-key'] === HUB_KEY))
  }
})

test('a hub that only takes connections is lost', async t => {
  const server = tcp(socket => socket.on('error', () => {}).resume())
  const sockets = new Set()
  server.on('connection', socket => sockets.add(socket))
  const at = await listen(server)
  t.after(() => { server.close(); for (const socket of sockets) socket.destroy() })
  const hub = await near(t, at, { limits: WATCH })
  const from = performance.now()
  await assert.rejects(start(hub))
  await untilLost(hub, from)
})

for (const life of [200, 401, 404, 503]) test(`a slow answer from a hub that says ${life} when it is asked outlasts the limit`, async t => {
  const hub = await quietHub(t, { life, serve: async (_, res) => { await sleep(3 * WATCH.lostMs); res.end('late') } })
  assert.equal(String(await bytesOf(await start(hub))), 'late')
  assert.ok(hub.asks.length >= 4)
  assert.deepEqual(hub.facts, [])
})

test('each piece of an answer starts the limit again', async t => {
  const hub = await quietHub(t, { serve: async (_, res) => { for (let i = 0; i < 6; i++) { res.write('x'); await sleep(WATCH.lostMs / 2) } } })
  const from = performance.now()
  await assert.rejects(start(hub).then(bytesOf))
  assert.ok(await untilLost(hub, from) >= 2.5 * WATCH.lostMs + WATCH.lostMs)
})

test('the limit of this person is no lost hub: an open answer goes on, and the job’s reason stays the limit', async t => {
  let first
  const until = '2026-12-25T00:00:00.000Z'
  const serve = (_, res) => {
    if (first) return res.writeHead(429, { 'x-legan-hub': 'person_limit', 'x-legan-until': until }).end('{}')
    first = res
    res.write('one ')
  }
  const hub = await quietHub(t, { life: 200, serve })
  const open = start(hub).then(bytesOf)
  await eventually(() => first, 'the first request')
  assert.equal((await start(hub)).statusCode, 402)
  assert.deepEqual([(await hub.door.ended).reason, hub.facts[0].until], ['plan_limit', until])
  await sleep(3 * WATCH.lostMs)
  first.end('two')
  assert.equal(String(await open), 'one two')
  assert.deepEqual(hub.facts.map(({ reason }) => reason), ['plan_limit'])

  first = null
  const lost = await quietHub(t, { life: 200, serve })
  const cut = assert.rejects(start(lost).then(bytesOf))
  await eventually(() => first, 'the request that stays open')
  assert.equal((await start(lost)).statusCode, 402)
  lost.life = null
  await cut
  assert.deepEqual(lost.facts.map(({ reason }) => reason), ['plan_limit'])
})

test('a sign of life starts the limit again', async t => {
  const hub = await quietHub(t, { life: 404 })
  const cut = assert.rejects(start(hub))
  await sleep(2 * WATCH.lostMs)
  assert.deepEqual(hub.facts, [])
  hub.life = null
  const from = performance.now()
  assert.ok(await untilLost(hub, from) >= WATCH.lostMs - WATCH.askMs - WATCH.signMs)
  await cut
})

test('one watch looks after every open request, and a hub that is lost cuts them all', async t => {
  let first
  const hub = await quietHub(t, { serve: (_, res) => { first ??= res; if (first !== res) res.write('two ') } })
  const both = [start(hub), start(hub)].map(one => assert.rejects(one.then(bytesOf)))
  await eventually(() => first, 'the first request')
  for (let i = 0; i < 4; i++) { await sleep(WATCH.lostMs / 2); assert.deepEqual(hub.facts, []); first.write('x') }
  const from = performance.now()
  await untilLost(hub, from)
  await Promise.all(both)
  assert.ok(hub.asks.length <= 1 + (2 * WATCH.lostMs + performance.now() - from) / WATCH.askMs)
})

test('the watch ends with the last request and with the job', async t => {
  const answered = await quietHub(t, { life: 404, serve: (_, res) => res.end('{}') })
  await bytesOf(await start(answered))
  const closed = await quietHub(t)
  const cut = assert.rejects(start(closed))
  await eventually(() => closed.asks.length, 'the first question')
  await closed.door.close()
  await cut
  const before = [answered.asks.length, closed.asks.length]
  await sleep(2 * WATCH.lostMs)
  assert.deepEqual([answered.asks.length, closed.asks.length], before)
  assert.deepEqual([answered.facts, closed.facts], [[], [null]])
})

test('a computer that slept itself asks again before it gives the hub up', async t => {
  const hub = await quietHub(t)
  const cut = assert.rejects(start(hub))
  await eventually(() => hub.asks.length, 'the first question')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2 * WATCH.lostMs)
  const awake = performance.now()
  assert.ok(await untilLost(hub, awake) >= WATCH.lostMs)
  await cut
})

test('another device at the hub’s address is no sign of life, and it is asked nothing', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  let id = 'nDESKTOP'
  const hub = await quietHub(t, { life: 200, serve: () => { id = 'nOTHER'; t.mock.timers.tick(30_000) }, network: tailnet({ whois: async () => ({ ...DESKTOP, id }) }) })
  await assert.rejects(start(hub))
  assert.deepEqual([hub.facts[0]?.reason, hub.asks.length], ['hub_off', 0])
})

test('the hub of another person is watched the same way, by the person and the tag its device had at the join', async t => {
  const joinedBy = { join: 'guest_1', by: 'code', name: 'Mira', device: { id: 'nDESKTOP', user: '1', tag: true } }
  const device = { ...DESKTOP, tagged: true }
  const words = ['hub_off', 'Mira’s hub doesn’t answer.']
  const silent = await quietHub(t, { joinedBy, network: tailnet({ whois: async () => device }) })
  await assert.rejects(start(silent))
  assert.deepEqual([silent.facts[0]?.reason, silent.facts[0]?.message], words)
  assert.ok(silent.asks.length >= 2)

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const changed = await quietHub(t, { life: 200, joinedBy, serve: () => { device.tagged = false; t.mock.timers.tick(30_000) }, network: tailnet({ whois: async () => ({ ...device }) }) })
  await assert.rejects(start(changed))
  assert.deepEqual([changed.facts[0]?.reason, changed.facts[0]?.message, changed.asks.length], [...words, 0])
})

test('a session: a hub that falls silent is not asked and ends nothing', async t => {
  const hub = await quietHub(t, { session: true, serve: async (_, res) => { await sleep(2 * WATCH.lostMs); res.end('late') } })
  assert.equal(String(await bytesOf(await start(hub))), 'late')
  assert.deepEqual([hub.asks.length, hub.facts], [0, []])
})

const TWO = address => [
  { id: 'first', label: 'First key', form: 'anthropic', address, key: 'made-up-first-key', models: ['model-1'], on: true },
  { id: 'second', label: 'Second key', form: 'anthropic', address, key: 'made-up-second-key', models: null, on: true },
  { id: 'third', label: 'Third key', form: 'anthropic', address, key: 'made-up-third-key', models: ['model-3'], on: false },
]

test('a job that names an account of the hub is answered by that one, and one that names none by the first, with no word of it to the hub', async t => {
  const accounts = []
  const provider = await standInProvider(t)
  accounts.push(...TWO(provider.address))
  accounts[2].on = true
  const sent = { body: '{"model":"model-1"}' }
  for (const [chosen, key, model] of [[null, 'made-up-first-key', 'model-1'], ['second', 'made-up-second-key', null], ['third', null, 'model-3']]) {
    const { port, headers, paths, door } = await chain(t, { accounts, chosen })
    assert.equal((await door.asks(new AbortController().signal)).model, model)
    const before = provider.requests.length
    const { status } = await ask(port, { path: '/v1/messages?beta=true', headers, ...sent })
    assert.deepEqual([status, provider.requests[before]?.headers['x-api-key'] ?? null], [key ? 200 : 402, key], `${chosen}`)
    const to = chosen ? `/legan/use/${chosen}` : ''
    assert.deepEqual(paths, [`GET ${chosen ? to : '/legan'}/model`, `POST ${to}/v1/messages?beta=true`])
    for (const { path } of provider.requests) assert.equal(path, '/v1/messages?beta=true', 'the provider hears nothing of the choice')
  }
})

test('work in OpenAI’s form for a chosen account hears that account’s model and is answered by it alone', async t => {
  const provider = await standInProvider(t)
  const accounts = [['first', 'model-1'], ['second', 'model-2']].map(([id, name]) => ({ id, label: `${id} key`, form: 'responses', address: provider.address, key: `made-up-${id}-key`, models: [name], on: true }))
  const { door, port, headers, paths } = await chain(t, { accounts: [...accounts, TWO(provider.address)[0]], chosen: 'second' })
  const told = form => door.asks(new AbortController().signal, form)
  assert.deepEqual([await told('responses'), await told('anthropic')], [{ model: 'model-2', older: null }, { model: null, older: null }])
  for (const path of ['/v1/responses', '/v1/responses/compact']) assert.equal((await ask(port, { path, headers: { authorization: `Bearer ${headers['x-api-key']}` }, body: '{"model":"model-2"}' })).status, 200, path)
  assert.deepEqual(paths.slice(2), ['POST /legan/use/second/v1/responses', 'POST /legan/use/second/v1/responses/compact'])
  assert.deepEqual(provider.requests.map(({ path, headers: { authorization } }) => [path, authorization]), [['/v1/responses', 'Bearer made-up-second-key'], ['/v1/responses/compact', 'Bearer made-up-second-key']])
})

test('an account that is off or gone is never replaced by another one of the hub', async t => {
  for (const chosen of ['third', 'gone']) {
    const provider = await standInProvider(t)
    const { port, headers, door } = await chain(t, { accounts: TWO(provider.address), chosen })
    const refused = await ask(port, { headers, body: '{"model":"model-1"}' })
    await door.close()
    assert.deepEqual([refused.status, provider.requests.length, (await door.ended).reason], [402, 0, 'hub_no_account'], chosen)
    assert.match(said(refused), /^The account on the hub on Desktop that this work was sent to is gone or off/)
  }
})


const OLD_HUB = 'The hub on Desktop runs an older Legan that can’t take work for a chosen account yet. It updates itself when no answer is open there.'
const PAID = address => [{ ...TWO(address)[0], key: 'made-up-paid-key', models: null }, { ...TWO(address)[1], kind: 'local', key: null }]
const asks = door => door.asks(new AbortController().signal)

for (const [what, body] of [['a prompt', '{}'], ['a large prompt', JSON.stringify({ text: 'x'.repeat(20 * MB) })]]) test(`a hub with older code refuses ${what} for a chosen account, so the paid key it would use costs nothing`, async t => {
  const provider = await standInProvider(t)
  const { door, port, headers, facts } = await chain(t, { accounts: PAID(provider.address), chosen: 'second', old: () => true })
  const { model: named, older } = await asks(door)
  assert.deepEqual([named, older.reason, older.message, facts], [null, 'hub_outdated', OLD_HUB, []])
  const refused = await ask(port, { headers, body })
  assert.deepEqual([refused.status, said(refused), provider.requests.length], [402, OLD_HUB, 0])
  assert.equal((await door.ended).reason, 'hub_outdated')
})

test('work without a chosen account goes on at a hub with older code as before', async t => {
  const { door, port, headers, provider } = await chain(t, { old: () => true })
  assert.deepEqual(await asks(door), { model: null, older: null })
  assert.deepEqual([(await ask(port, { headers, body: '{}' })).status, provider.requests.length], [200, 1])
})

test('a hub that goes back to older code, or is at a new address with older code, gets no key to spend', async t => {
  const provider = await standInProvider(t)
  let old = false
  const accounts = PAID(provider.address)
  const again = await chain(t, { accounts, chosen: 'second', old: () => old })
  assert.equal((await ask(again.port, { headers: again.headers, body: '{}' })).status, 200)
  old = true
  assert.equal((await ask(again.port, { headers: again.headers, body: '{}' })).status, 402)
  const moved = await chain(t, { accounts, chosen: 'second' })
  assert.equal((await ask(moved.port, { headers: moved.headers, body: '{}' })).status, 200)
  moved.use.save(joined(again.at))
  assert.equal((await ask(moved.port, { headers: moved.headers, body: '{}' })).status, 402)
  assert.deepEqual([provider.requests.map(({ headers }) => headers['x-api-key'] ?? null), (await again.door.ended).reason, (await moved.door.ended).reason], [[null, null], 'hub_outdated', 'hub_outdated'])
})

test('a hub that is off when a job for a chosen account begins is off, and not an older one', async t => {
  const { door, port, headers } = await near(t, await freePort(), { chosen: 'second', limits: { modelMs: 300, connectMs: 300 } })
  assert.equal(await asks(door), null)
  assert.equal((await ask(port, { headers, body: '{}' })).status, 402)
  assert.equal((await door.ended).reason, 'hub_off')
})

test('a provider that answers 404 is heard as the provider, also when it claims to be the hub, and ends nothing', async t => {
  const { door, port, headers, facts, provider } = await chain(t, { chosen: 'anthropic', answer: (_, res) => res.writeHead(404, { 'x-legan-named': '1', 'x-legan-hub': 'not_heard' }).end('{"error":"no such model"}') })
  assert.equal((await asks(door)).older, null)
  const { status, body, headers: got } = await ask(port, { headers, body: '{}' })
  assert.deepEqual([status, String(body), got?.['x-legan-named'], provider.requests.length, facts], [404, '{"error":"no such model"}', undefined, 1, []])
})
