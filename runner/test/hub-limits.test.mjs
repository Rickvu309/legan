import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { legan } from '../home.mjs'
import { newKey } from '../hub-callers.mjs'
import { hubCommand } from '../hub-command.mjs'
import { newInvitation, readCode } from '../hub-invite.mjs'
import { createHubJoin } from '../hub-join.mjs'
import { moment, readLimit, windowOf } from '../hub-limits.mjs'
import { createHub } from '../hub-listen.mjs'
import { removeHub } from '../hub-service.mjs'
import { hubStore } from '../hub-store.mjs'
import { readTotals, usedOf } from '../hub-usage.mjs'
import { eventually, sleep } from './harness.mjs'
import { bytesOf, standInProvider } from './hub-provider.mjs'

const LINUX = { skip: process.platform !== 'linux' && 'only Linux has more than one loopback address' }
const [HUB, AN, BO, OWN, AN_2] = ['127.0.0.1', '127.0.0.2', '127.0.0.3', '127.0.0.4', '127.0.0.5']
const WEDNESDAY = new Date(2026, 11, 23, 10, 30)
const TOKENS = 100
const answered = (_, res) => res.end(JSON.stringify({ type: 'message', model: 'made-up', stop_reason: 'end_turn', usage: { input_tokens: 40, cache_read_input_tokens: 30, cache_creation_input_tokens: 20, output_tokens: 10 } }))
const perDay = max => ({ tokens: { max, per: 'day' }, requests: null })
const perWeek = max => ({ tokens: { max, per: 'week' }, requests: null })
const atOnce = requests => ({ tokens: null, requests })
const record = (caller, output, more = {}) => ({ caller, account: 'a1', model: 'm', kind: null, fresh: 0, cached: 0, written: 0, output, counted: true, result: 'done', ...more })

async function world(t, { answer = answered, records = {}, limits = {}, before = () => {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-limits-'))
  const home = legan(join(dir, 'desk'))
  home.writeConfig({ server: 'http://127.0.0.1:1', machineId: 'mach_desk', name: 'desk', token: 'made-up-token' })
  const store = hubStore(home)
  const provider = await standInProvider(t, answer)
  const devices = Object.fromEntries([[HUB, 'nHUB', '7'], [AN, 'nAN', '8'], [BO, 'nBO', '9'], [OWN, 'nOWN', '7'], [AN_2, 'nAN2', '8']]
    .map(([address, id, user]) => [address, { name: id.toLowerCase(), id, user, tagged: false, routes: [], addresses: [address] }]))
  const network = {
    allowed: address => address.startsWith('127.'), held: address => address === HUB, address: async () => HUB, whois: async address => devices[address] ?? null,
    devices: async () => Object.values(devices).map(one => ({ ...one, self: one.id === 'nHUB' })),
  }
  const clock = { now: WEDNESDAY }
  const lines = []
  const [an, bo, own, tool] = [newKey(), newKey(), newKey(), newKey()]
  const person = (id, name, key, device, user) => ({ id, name, computer: device.toLowerCase(), hash: key.hash, device: { id: device, user }, invite: `invite_${id}`, addedAt: WEDNESDAY.toISOString() })
  store.saveGuests([person('guest_an', 'An', an, 'nAN', '8'), person('guest_bo', 'Bo', bo, 'nBO', '9')])
  store.saveHeard(moment())
  store.saveCallers([{ id: 'c1', name: 'nown', hash: own.hash, device: { id: 'nOWN', user: '7' } }])
  store.saveAccounts([{ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', also: ['chat', 'responses'], address: provider.address, key: 'made-up-provider-key', models: null, on: true }])
  const folder = join(store.folder, 'usage', 'records')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(store.folder, 'usage', 'ledger.json'), '{"ledger":"made-up-ledger"}')
  const write = (day, rows) => appendFileSync(join(folder, `${day}.jsonl`), rows.map(row => `${JSON.stringify(row)}\n`).join(''))
  for (const [day, rows] of Object.entries(records)) write(day, rows)
  for (const [guest, limit] of Object.entries(limits)) store.saveLimit(guest, limit)
  before({ store, folder })

  let hub = null
  let port
  async function start() {
    hub = createHub({ home, network, log: line => lines.push(line), lookMs: 30, seenMs: 20, fresh: { askMs: 0, keepMs: 0 }, now: () => clock.now })
    for (let tries = 0; tries < 50 && !hub.address(); tries++) {
      if (tries % 10 === 0) {
        port = 24_000 + Math.floor(Math.random() * 8000)
        store.saveSettings({ on: true, port, owner: 'Mira' })
      }
      if (!tries) await hub.start()
      else await sleep(30)
    }
    assert.ok(hub.address(), 'the hub found a free port')
  }
  const stop = () => hub.close({ waitMs: 0 })
  await start()
  t.after(async () => {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  })

  function call(key, from, { method = 'POST', path = '/v1/messages', body = '{"model":"m"}', headers = {}, leave = false, held = null } = {}) {
    return new Promise((ok, no) => {
      const req = request({ host: HUB, port, method, path, localAddress: from, agent: false, headers: { ...(key && { authorization: `Bearer ${key.key}` }), 'anthropic-version': '2023-06-01', ...headers } })
      req.on('error', no)
      req.once('response', async res => leave ? res.once('error', () => {}).once('data', () => ok(req.destroy())) : ok({ status: res.statusCode, headers: res.headers, text: String(await bytesOf(res).catch(no)) }))
      if (held) {
        req.write(body.slice(0, 1))
        held.push(() => req.end(body.slice(1)))
      } else req.end(method === 'POST' ? body : undefined)
    })
  }
  const run = async (...words) => {
    const said = []
    const code = await hubCommand(home, words, line => said.push(line), { network, platform: 'linux', now: () => clock.now })
    return { code, said: said.join('\n') }
  }
  async function enter(name, from) {
    const { code, invitation } = newInvitation({ name, address: `${HUB}:${port}` })
    store.addInvitation(invitation)
    store.saveHeard(moment())
    const key = newKey()
    const answer = await call(null, from, { path: '/hub/join', body: JSON.stringify({ secret: readCode(code).secret, hash: key.hash }) })
    assert.equal(answer.status, 200, answer.text)
    return { mark: JSON.parse(answer.text).mark, ask: options => call(key, from, options) }
  }
  return {
    home, store, network, provider, clock, lines, folder, write, start, stop, run, join: enter, tool,
    an: options => call(an, AN, options), bo: options => call(bo, BO, options), own: options => call(own, OWN, options),
    as: (key, from, options) => call(key, from, options),
    used: (guest = 'guest_an') => usedOf(home, store.limits().find(one => one.guest === guest), { now: clock.now }),
  }
}

const message = ({ text }) => JSON.parse(text).error.message
const statuses = async (...asks) => {
  const all = []
  for (const ask of asks) all.push((await ask()).status)
  return all
}

test('a day is the hub’s day, and a week starts on Monday like the Tokens table', () => {
  const shown = (per, ...at) => {
    const { from, to, until } = windowOf(per, new Date(...at))
    return [from, to, until.toString()]
  }
  assert.deepEqual(shown('day', 2026, 11, 23, 0, 0), ['2026-12-23', '2026-12-23', new Date(2026, 11, 24).toString()])
  assert.deepEqual(shown('day', 2026, 11, 31, 23, 59), ['2026-12-31', '2026-12-31', new Date(2027, 0, 1).toString()])
  for (const day of [21, 23, 27]) assert.deepEqual(shown('week', 2026, 11, day, 23, 59), ['2026-12-21', '2026-12-27', new Date(2026, 11, 28).toString()])
  assert.deepEqual(shown('week', 2026, 11, 28, 0, 0), ['2026-12-28', '2027-01-03', new Date(2027, 0, 4).toString()])
})

test('the words of the command are read as a person types them', () => {
  assert.deepEqual(readLimit(['An', 'Nguyễn']), { name: 'An Nguyễn' })
  assert.deepEqual(readLimit(['An', '--tokens', '500', '--per', 'week', '--requests', '2']), { name: 'An', set: { tokens: { max: 500, per: 'week' }, requests: 2 } })
  assert.deepEqual(readLimit(['An', '--none']), { name: 'An', none: true })
  for (const words of [[], ['--none'], ['An', '--none', '--requests', '2'], ['An', '--most', '2'], ['An', '--requests', '2', '--requests', '3'], ['An', '--requests', '2', 'more']]) assert.equal(readLimit(words), null, words.join(' '))
  for (const value of ['0', '-1', '1.5', '1,000', '1e6', '', undefined, '9'.repeat(16)]) assert.throws(() => readLimit(['An', '--requests', value]), /whole number above 0/, String(value))
  for (const words of [['--tokens', '5'], ['--per', 'day'], ['--tokens', '5', '--per', 'month']]) assert.throws(() => readLimit(['An', ...words]), /needs both/)
})

test('at the limit the new requests of that person stop, and nobody else’s do', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(2 * TOKENS) } })
  assert.deepEqual(await statuses(w.an, w.an, w.an), [200, 200, 429])
  assert.equal(w.provider.requests.length, 2)
  const count = { path: '/v1/messages/count_tokens' }
  assert.deepEqual([(await w.an(count)).status, (await w.an({ method: 'GET', path: '/v1/models' })).status], [429, 200])
  assert.deepEqual(await statuses(w.bo, w.own), [200, 200])
})

test('the answer at the limit says whose limit it is, until when and whom to ask, in the form of the request', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(TOKENS) }, records: { '2026-12-23': [record('guest_an', TOKENS), record('guest_bo', 77_777)] } })
  const refused = await w.an()
  assert.deepEqual([refused.status, refused.headers['x-legan-hub'], refused.headers['x-legan-until'], refused.headers['x-should-retry'], refused.headers['retry-after']],
    [429, 'person_limit', new Date(2026, 11, 24).toISOString(), 'false', undefined])
  assert.deepEqual([JSON.parse(refused.text).type, JSON.parse(refused.text).error.type], ['error', 'rate_limit_error'])
  assert.equal(message(refused), 'You have used the tokens that the hub’s owner allows you for today. New requests work again at 00:00 on Thursday 24 December, on the clock of the hub’s computer. If you need more, ask the hub’s owner.')
  const chat = await w.an({ path: '/v1/chat/completions' })
  assert.deepEqual([chat.status, JSON.parse(chat.text).error.type, message(chat)], [429, 'invalid_request_error', message(refused)])
  assert.doesNotMatch(JSON.stringify([refused, chat]), /Bo|77|Work key|guest_/)
})

test('all four kinds of tokens count, also what went into the shared row', LINUX, async t => {
  const names = Array.from({ length: 600 }, (_, n) => record('guest_bo', 1, { model: `made-up-${n}` }))
  const own = [record('guest_an', 10, { model: 'late' }), record('guest_an', 0, { fresh: 40, cached: 30, written: 20 }), record('guest_an', 0, { counted: false })]
  const w = await world(t, { limits: { guest_an: perDay(101), guest_bo: perDay(601) }, records: { '2026-12-23': [...names, ...own] } })
  assert.deepEqual([(await w.used()).tokens, (await w.used('guest_bo')).tokens], [100, 600])
  assert.deepEqual(await statuses(w.an, w.an), [200, 429])
  assert.deepEqual(await statuses(w.bo, w.bo), [200, 429])
})

const TALK = JSON.stringify({ model: 'mmmm', messages: [{ role: 'user', content: 'x'.repeat(392) }] })
const events = (...all) => all.map(one => `data: ${JSON.stringify(one)}\n\n`).join('')
const PIECE = events({ choices: [{ delta: { content: 'x'.repeat(200) } }] })
const CLAUDE_BEGINS = events({ type: 'message_start', message: { usage: { input_tokens: 40, cache_read_input_tokens: 30, cache_creation_input_tokens: 20, output_tokens: 1 } } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: 'x'.repeat(200) } })
const CHAT = { path: '/v1/chat/completions', body: TALK }

test('a chat that streams without a count reaches the limit too, by an estimate that a restart and another program read the same', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(300) }, answer: (_, res) => res.end(`${PIECE}data: [DONE]\n\n`) })
  assert.deepEqual(await statuses(() => w.an(CHAT), () => w.an(CHAT), () => w.an(CHAT)), [200, 200, 429])
  await w.stop()
  assert.deepEqual(await w.used(), { tokens: 300, until: new Date(2026, 11, 24).toISOString(), reached: true })
  assert.deepEqual((await readTotals(w.home)).days['2026-12-23'].map(({ requests, notCounted, ...row }) => [requests, notCounted, row.fresh + row.cached + row.written + row.output, 'guess' in row]), [[2, 2, 0, false]])
  await w.start()
  assert.equal((await w.an(CHAT)).status, 429)
  w.store.saveLimit('guest_an', perDay(301))
  assert.deepEqual(await statuses(() => w.an(CHAT), () => w.an(CHAT)), [200, 429])
})

test('whoever hangs up in the middle has used what was asked and answered until then, without the picture', LINUX, async t => {
  const picture = { model: 'mmmm', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${'QUJD'.repeat(500_000)}` } }] }] }
  for (const [options, begins, used] of [[{}, CLAUDE_BEGINS, 140], [CHAT, PIECE, 150], [{ ...CHAT, body: JSON.stringify(picture) }, PIECE, 55]]) {
    const w = await world(t, { limits: { guest_an: perDay(used) }, answer: (_, res) => res.write(begins) })
    await w.an({ ...options, leave: true })
    await eventually(() => w.lines.some(line => line.endsWith('left')))
    assert.equal((await w.an(options)).status, 429)
    await w.stop()
    assert.equal((await w.used()).tokens, used)
    await w.start()
  }
})

test('an error of the provider adds nothing', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(1) }, answer: (_, res) => res.writeHead(500).end(PIECE) })
  assert.deepEqual(await statuses(() => w.an(CHAT), () => w.an(CHAT)), [500, 500])
  await w.stop()
  assert.equal((await w.used()).tokens, 0)
  await w.start()
})

test('with a limit of tokens, a question that can’t be counted is refused with the reason, and nobody else’s is', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(1e9), guest_bo: atOnce(5) } })
  const long = 'x '.repeat(800_000)
  const path = '/v1/responses'
  for (const more of [{ background: true }, { previous_response_id: 'resp_1' }, { conversation: { id: 'conv_1' } }]) {
    const body = JSON.stringify({ model: 'm', input: long, ...more })
    const refused = await w.an({ path, body })
    assert.deepEqual([refused.status, JSON.parse(refused.text).error.type, message(refused)], [400, 'invalid_request_error', 'This hub counts your tokens, and it can’t count this kind of request. Send it without “background”, “previous_response_id” and “conversation”.'])
    assert.equal(w.provider.requests.length, 0)
    assert.deepEqual(await statuses(() => w.bo({ path, body }), () => w.own({ path, body })), [200, 200])
    w.provider.requests.length = 0
  }
  const packed = { path, body: gzipSync('{"model":"m"}'), headers: { 'content-encoding': 'gzip' } }
  const refused = await w.an(packed)
  assert.deepEqual([refused.status, message(refused), w.provider.requests.length], [415, 'This hub counts your tokens, and it can’t count a packed request. Send it without “content-encoding”.', 0])
  assert.deepEqual(await statuses(() => w.bo(packed), () => w.own(packed), () => w.an({ path, headers: { 'content-encoding': 'identity' } })), [200, 200, 200])
  assert.deepEqual(await statuses(() => w.an({ path, body: '{"background":false,"previous_response_id":null,"input":[{"background":true}]}' })), [200])
})

test('a request counts from when its question has arrived', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(TOKENS), guest_bo: perDay(TOKENS) } })
  const held = []
  const late = [w.an({ held }), w.an({ held }), w.bo({ held })]
  await eventually(() => held.length === 3)
  await sleep(100)
  assert.equal((await w.an()).status, 200)
  held[0]()
  const refused = await late[0]
  assert.deepEqual([refused.status, refused.headers['x-legan-hub']], [429, 'person_limit'])
  w.clock.now = new Date(2026, 11, 24, 9)
  held[1]()
  held[2]()
  assert.deepEqual((await Promise.all(late.slice(1))).map(({ status }) => status), [200, 200])
  assert.deepEqual(await statuses(w.an, w.bo), [429, 429])
})

test('with a limit of tokens at most 8 requests run at once, or as many as the owner says', LINUX, async t => {
  for (const [requests, most] of [[null, 8], [10, 10]]) {
    const waiting = []
    const w = await world(t, { limits: { guest_an: { ...perDay(1e9), requests } }, answer: (req, res) => waiting.push(() => answered(req, res)) })
    const running = Array.from({ length: most }, () => w.an())
    await eventually(() => waiting.length === most)
    const refused = await w.an()
    assert.deepEqual([refused.status, refused.headers['x-legan-hub'], message(refused)], [429, 'person_busy', `The hub answers at most ${most} of your requests at once. Try again when one has finished.`])
    for (const end of waiting) end()
    assert.deepEqual(new Set((await Promise.all(running)).map(({ status }) => status)), new Set([200]))
  }
})

test('a new day and a new week start the count again, and a week holds all seven days', LINUX, async t => {
  const records = { '2026-12-20': [record('guest_an', 5000)], '2026-12-21': [record('guest_an', 60)], '2026-12-22': [record('guest_an', 40), record('guest_bo', 100)] }
  const w = await world(t, { records, limits: { guest_an: perWeek(TOKENS), guest_bo: perDay(TOKENS) } })
  const { headers } = await w.an()
  assert.deepEqual([headers['x-legan-hub'], headers['x-legan-until']], ['person_limit', new Date(2026, 11, 28).toISOString()])
  assert.deepEqual(await statuses(w.bo, w.bo), [200, 429])
  w.clock.now = new Date(2026, 11, 24, 0, 0)
  assert.deepEqual(await statuses(w.bo, w.an), [200, 429])
  w.clock.now = new Date(2026, 11, 27, 23, 59)
  assert.deepEqual([(await w.an()).status, (await w.used()).tokens], [429, 100])
  w.clock.now = new Date(2026, 11, 28, 0, 0)
  assert.deepEqual([(await w.an()).status, (await w.used()).tokens < TOKENS], [200, true])
})

test('what runs when the limit is reached is finished', LINUX, async t => {
  const waiting = []
  const w = await world(t, { limits: { guest_an: perDay(TOKENS) }, answer: (req, res) => waiting.push(() => answered(req, res)) })
  const running = [w.an(), w.an()]
  await eventually(() => waiting.length === 2)
  waiting[0]()
  await eventually(async () => (await w.used()).tokens === TOKENS)
  assert.equal((await w.an()).status, 429)
  waiting[1]()
  assert.deepEqual((await Promise.all(running)).map(({ status }) => status), [200, 200])
  await eventually(async () => (await w.used()).tokens === 2 * TOKENS)
})

test('over the requests at once a program is told to try again soon, and a place that is free again is free', LINUX, async t => {
  const waiting = []
  const w = await world(t, { limits: { guest_an: atOnce(2) }, answer: (req, res) => waiting.push(() => answered(req, res)) })
  const running = [w.an(), w.an()]
  await eventually(() => waiting.length === 2)
  const refused = await w.an()
  assert.deepEqual([refused.status, refused.headers['x-legan-hub'], refused.headers['retry-after'], refused.headers['x-should-retry']], [429, 'person_busy', '2', undefined])
  assert.equal(message(refused), 'The hub answers at most 2 of your requests at once. Try again when one has finished.')
  const others = [w.bo(), w.bo(), w.bo()]
  await eventually(() => waiting.length === 5)
  for (const end of waiting.splice(0)) end()
  await Promise.all([...running, ...others])
  const next = [w.an(), w.an(), w.an()]
  await eventually(() => waiting.length === 2)
  for (const end of waiting.splice(0)) end()
  assert.deepEqual((await Promise.all(next)).map(({ status }) => status).sort(), [200, 200, 429])
})

test('a limit of requests above the hub’s own number does not raise it', LINUX, async t => {
  const waiting = []
  const w = await world(t, { limits: { guest_an: atOnce(1000) }, answer: (req, res) => waiting.push(() => answered(req, res)) })
  const all = Array.from({ length: 32 }, () => w.an())
  await eventually(() => waiting.length === 32)
  const refused = await w.an()
  assert.deepEqual([refused.status, refused.headers['x-legan-hub']], [429, undefined])
  for (const end of waiting) end()
  await Promise.all(all)
  assert.match((await w.run('limit', 'An', '--requests', '1000')).said, /The hub itself answers at most 32 requests of one computer at once/)
})

test('while the count can’t be kept, only a person with a limit of tokens is refused, and told why', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(1e9), guest_bo: atOnce(5) }, before: ({ folder }) => mkdirSync(join(folder, '2026-12-23.jsonl')) })
  const refused = await w.an()
  assert.deepEqual([refused.status, refused.headers['x-legan-hub'], refused.headers['x-should-retry']], [503, 'person_unknown', 'false'])
  assert.equal(message(refused), 'The hub can’t check your limit now, so it takes no new requests from you. Ask the hub’s owner to look at it.')
  assert.deepEqual([(await w.an({ method: 'GET', path: '/v1/models' })).status, await w.used()], [200, null])
  assert.deepEqual(await statuses(w.bo, w.own), [200, 200])
  assert.match((await w.run('list')).said, /The count of tokens can’t be saved or read, so the hub answers no new requests of this person/)
})

test('a count that can’t be saved any more is told to the owner, and off and on starts it again', { skip: LINUX.skip || (process.getuid?.() === 0 && 'root may write everywhere') }, async t => {
  const w = await world(t, { limits: { guest_an: perDay(1e9) } })
  assert.equal((await w.an()).status, 200)
  await eventually(async () => (await w.used())?.tokens === TOKENS)
  const days = join(w.folder, '..', 'days')
  chmodSync(days, 0o500)
  assert.equal((await w.an()).status, 200)
  await eventually(async () => (await w.used()) === null)
  chmodSync(days, 0o700)
  assert.deepEqual([(await w.an()).headers['x-legan-hub'], await w.used()], ['person_unknown', null])
  for (const words of [['list'], ['limit', 'An']]) assert.match((await w.run(...words)).said, /The count of tokens can’t be saved or read, so the hub answers no new requests of this person\. Make sure that this computer’s disk has room, then type “legan hub off” and after it “legan hub on”\./)
  await w.stop()
  await w.start()
  assert.equal((await w.an()).status, 200)
  await eventually(async () => (await w.used())?.tokens >= 2 * TOKENS)
})

test('removing a hub takes the limits and the mark of a count that couldn’t be saved', { skip: LINUX.skip || (process.getuid?.() === 0 && 'root may write everywhere') }, async t => {
  const w = await world(t)
  assert.equal((await w.run('limit', 'An', '--tokens', '1000000', '--per', 'day')).code, 0)
  assert.equal((await w.an()).status, 200)
  await eventually(async () => (await w.used())?.tokens === TOKENS)
  const { folder } = w.store
  const days = join(folder, 'usage', 'days')
  chmodSync(days, 0o500)
  assert.equal((await w.an()).status, 200)
  await eventually(() => existsSync(join(folder, 'usage', 'stopped')))
  chmodSync(days, 0o700)
  await w.stop()
  assert.ok(existsSync(join(folder, 'limits.json')))
  assert.equal(await removeHub(w.home, { platform: 'linux', userHome: join(folder, '..', 'person'), run: async () => ({ failed: true, stdout: '' }), tryMs: 1, env: {} }), true)
  assert.deepEqual(readdirSync(w.home.home), ['runner.json'])
})

test('while the limits can’t be read, the owner’s computers are served and no other person is', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(1e9) } })
  const file = join(w.store.folder, 'limits.json')
  const good = readFileSync(file)
  for (const bad of ['{', '{"limits":[{"guest":"guest_an","limit":{"tokens":{"max":0,"per":"day"},"requests":null},"change":null}]}']) {
    writeFileSync(file, bad)
    assert.deepEqual(await statuses(w.an, w.bo, w.own), [503, 503, 200])
    const { code, said } = await w.run('limit', 'An', '--requests', '1')
    assert.deepEqual([code, readFileSync(file, 'utf8')], [1, bad], said)
    assert.match(said, /limits\.json .*can’t be read\. It says how much each teammate may use, so don’t move it away\. Fix it\./)
    assert.match((await w.run('list')).said, /The limits can’t be read/)
  }
  writeFileSync(file, good)
  assert.deepEqual(await statuses(w.an, w.bo), [200, 200])
})

test('a hub still says that it is there, and which model it has, to somebody at their limit', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: { tokens: { max: 1, per: 'day' }, requests: 1 } } })
  assert.deepEqual(await statuses(w.an, w.an), [200, 429])
  const asked = await w.an({ method: 'GET', path: '/legan/model' })
  assert.deepEqual([asked.status, JSON.parse(asked.text)], [200, { model: null, responses: null }])
})

test('a limit and what was used of it are the same after a restart, and after off and on', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perWeek(2 * TOKENS) } })
  assert.equal((await w.an()).status, 200)
  await w.stop()
  const service = { canTurnOff() {}, remove() {} }
  assert.equal(await hubCommand(w.home, ['off'], () => {}, { network: w.network, service, finishMs: 0 }), 0)
  await w.start()
  assert.equal((await w.used()).tokens, TOKENS)
  assert.deepEqual(await statuses(w.an, w.an), [200, 429])
})

test('a person who leaves and joins again keeps the limit and what was used of it', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(TOKENS) } })
  w.store.saveLimit('guest_an', perDay(TOKENS), 'change_1')
  assert.deepEqual(await statuses(w.an, w.an), [200, 429])
  assert.equal((await w.an({ method: 'DELETE', path: '/hub/me' })).status, 200)
  await sleep(100)
  const other = await w.join('An again', AN_2)
  assert.deepEqual(w.store.limits().map(({ guest, limit, change }) => [guest, limit, change]), [[other.mark, perDay(TOKENS), 'change_1']])
  assert.equal((await other.ask()).status, 429)
  const same = await w.join('An once more', AN_2)
  assert.deepEqual([(await same.ask()).status, w.store.limits().map(({ guest }) => guest)], [429, [same.mark]])
  assert.equal((await w.run('limit', 'An once more', '--none')).code, 0)
  assert.equal((await same.ask()).status, 200)
})

test('forget ends the limit, also of a person who had left', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(TOKENS), guest_bo: perDay(TOKENS) } })
  assert.equal((await w.an()).status, 200)
  assert.equal((await w.run('forget', 'An')).code, 0)
  assert.equal((await w.bo({ method: 'DELETE', path: '/hub/me' })).status, 200)
  await sleep(100)
  const { code, said } = await w.run('forget', 'Bo')
  assert.deepEqual([code, said], [0, 'The limit that Bo had is gone.'])
  assert.deepEqual(w.store.limits(), [])
  const again = await w.join('An', AN)
  assert.deepEqual(await statuses(again.ask, again.ask), [200, 200])
})

test('a person who joins again is told to Legan with their last five marks, and with none that was ended', LINUX, async t => {
  const w = await world(t)
  const { joins, guest } = await telling(t, w)
  const marks = ['guest_an']
  for (let time = 0; time < 7; time++) {
    const { mark } = await w.join('An again', AN)
    await eventually(() => guest(mark), 'the new mark')
    assert.deepEqual(guest(mark).before, marks.toReversed().slice(0, 5))
    assert.equal(marks.some(old => guest(old)), false)
    marks.push(mark)
  }
  assert.equal('before' in guest('guest_bo'), false)
  assert.equal((await w.run('forget', 'An again')).code, 0)
  const { mark } = await w.join('An', AN)
  await eventually(() => guest(mark), 'the person as a new one')
  assert.equal('before' in guest(mark), false)
  assert.equal(joins.facts().state.guests.length, 2)
})

for (const way of ['forget', 'removal in Legan']) test(`a fresh invitation starts a new list after ${way}`, LINUX, async t => {
  const w = await world(t)
  const first = await w.join('An', AN)
  const second = await w.join('An', AN)
  const entry = mark => w.store.guests().find(one => one.id === mark)
  assert.equal(entry(second.mark).before[0], first.mark)
  if (way === 'forget') assert.equal((await w.run('forget', 'An')).code, 0)
  else {
    const api = { hub: { wanted: async () => ({ rev: 'r1', callers: [], join: null, removed: [second.mark] }) } }
    const joins = createHubJoin({ home: w.home, api, network: w.network, log() {} })
    t.after(() => joins.close())
    joins.heard('r1')
    await eventually(() => w.store.forgotten().includes(second.mark))
  }
  const next = await w.join('An', AN)
  assert.ok(entry(first.mark).left)
  assert.equal(entry(next.mark).before, undefined)
})

test('a teammate on two devices keeps the other device’s limit and each hub keeps its own list', LINUX, async t => {
  const w = await world(t)
  const other = hubStore(legan(join(w.home.home, 'other')))
  other.saveGuests(w.store.guests())
  const desk = await w.join('Desk', AN_2)
  w.store.saveLimit(desk.mark, perDay(TOKENS))
  assert.equal((await desk.ask()).status, 200)
  const old = await w.join('Bo', BO)
  const current = await w.join('Bo', BO)
  assert.equal((await w.run('forget', 'An')).code, 0)
  assert.equal((await current.ask()).status, 200)
  assert.equal((await desk.ask()).status, 429)
  assert.equal(w.store.forgotten().includes(old.mark), false)
  assert.equal(w.store.forgotten().includes(desk.mark), false)
  assert.equal(other.forgotten().includes('guest_an'), false)
  assert.deepEqual(other.guests().map(one => one.id), ['guest_an', 'guest_bo'])
})

test('the end of a person’s access covers the entries they had left, and another tagged device keeps its own', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-entries-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = hubStore(legan(dir))
  const entry = (id, device) => ({ id, device, name: 'An', invite: `invite_${id}`, hash: newKey().hash })
  const left = (id, device) => ({ ...entry(id, device), left: WEDNESDAY.toISOString() })
  store.saveGuests([
    left('guest_phone', { id: 'phone', user: '8' }),
    left('guest_tagged', { id: 'shared', user: '8', tag: true }),
    left('guest_previous', { id: 'old', user: '8', tag: true }),
    left('guest_desk', { id: 'desk', user: '8', tag: true }),
    { ...entry('guest_latest', { id: 'desk', user: '8' }), before: ['guest_previous'] },
  ])
  store.mark(['guest_latest'])
  assert.deepEqual(store.forgotten().sort(), ['guest_desk', 'guest_latest', 'guest_phone', 'guest_previous'])
})

test('a command entry and a later invitation each have their own start', LINUX, async t => {
  const w = await world(t)
  const first = await w.join('An', AN)
  assert.equal((await first.ask({ method: 'DELETE', path: '/hub/me' })).status, 200)
  const command = (name, id) => ({ id: randomUUID(), name, computer: id.toLowerCase(), by: 'command', hash: newKey().hash, device: { id, user: '8' }, addedAt: new Date().toISOString() })
  const desk = command('Desk', 'nAN')
  const laptop = command('Laptop', 'nAN2')
  w.store.changeGuests(entries => [...entries, desk, laptop])
  assert.equal((await w.run('forget', 'Desk')).code, 0)
  assert.equal(w.store.forgotten().includes(desk.id), true)
  assert.equal(w.store.forgotten().includes(laptop.id), false)
  const next = await w.join('An', AN)
  assert.ok(w.store.guests().find(one => one.id === first.mark).left)
  assert.equal(w.store.guests().find(one => one.id === next.mark).before, undefined)
})

test('the end of an access is recorded also while the guest list can’t be read', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-marks-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = hubStore(legan(dir))
  store.saveGuests([])
  writeFileSync(join(store.folder, 'guests.json'), '{')
  store.mark(['guest_an'])
  assert.deepEqual(store.forgotten(), ['guest_an'])
})

test('a removal in Legan ends the limit with the access', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(TOKENS), guest_bo: perDay(TOKENS) } })
  const api = { hub: { wanted: async () => ({ rev: 'r1', callers: [], join: null, removed: ['guest_an'] }) } }
  const joins = createHubJoin({ home: w.home, api, network: w.network, log() {} })
  t.after(() => joins.close())
  joins.heard('r1')
  await eventually(() => w.store.limits().length === 1)
  assert.deepEqual(w.store.limits().map(({ guest }) => guest), ['guest_bo'])
  assert.equal((await w.an()).status, 401)
})

test('a person asks about their own limit and learns only the time', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(TOKENS) } })
  const limited = async ask => JSON.parse((await ask({ method: 'GET', path: '/hub/me' })).text).limited
  assert.equal(await limited(w.an), null)
  await w.an()
  assert.deepEqual([await limited(w.an), await limited(w.bo)], [{ until: new Date(2026, 11, 24).toISOString() }, null])
})

test('limit sets, shows, changes and ends a limit, and list shows it', LINUX, async t => {
  const w = await world(t, { records: { '2026-12-23': [record('guest_an', 5)] } })
  assert.match((await w.run('limit', 'An')).said, /^An has no limit\. Set one with: .+ hub limit "An" --tokens <n> --per day\|week$/)
  const set = await w.run('limit', 'an', '--tokens', '1000000', '--per', 'week')
  assert.equal(set.code, 0)
  assert.match(set.said, /^An may use at most 1,000,000 tokens a week\.\nUsed this week: [\d,]+ tokens?\. The count starts again at 00:00 on Monday 28 December\./)
  assert.match(set.said, /A request that is already running is finished, so An can go a little over it\./)
  assert.match(set.said, /An answer that comes without a token count is estimated from its length\./)
  assert.match(set.said, /While a limit of tokens is set, at most 8 requests run at once\./)
  assert.match((await w.run('limit', 'nan', '--requests', '1')).said, /^An may use at most 1,000,000 tokens a week and 1 request at once\.(?!.*at most 8)/s)
  assert.deepEqual(w.store.limits(), [{ guest: 'guest_an', limit: { tokens: { max: 1_000_000, per: 'week' }, requests: 1 }, change: null }])
  assert.match((await w.run('list')).said, /An, on nan .*\n    Limit: 1,000,000 tokens a week and 1 request at once\. Used this week/)
  assert.deepEqual([await w.run('limit', 'An', '--none'), w.store.limits()], [{ code: 0, said: 'An has no limit any more.' }, []])
})

test('limit says why it can’t set one', LINUX, async t => {
  const w = await world(t)
  w.store.saveInvitations([newInvitation({ name: 'Chi', address: `${HUB}:1` }).invitation])
  for (const [name, words] of [['nown', /is your own computer/], ['Chi', /hasn’t joined yet/], ['Dung', /Nobody named “Dung” uses this hub\. These people do: An, Bo\./]]) {
    const { code, said } = await w.run('limit', name, '--requests', '2')
    assert.equal(code, 1)
    assert.match(said, words)
  }
  assert.equal((await w.run('limit', 'An', '--requests', 'many')).code, 1)
  assert.equal((await w.run('limit', 'An', '--much', '1')).code, 64)
  assert.deepEqual(w.store.limits(), [])
})

test('a person allowed with --for has a limit too, and forget ends it', LINUX, async t => {
  const w = await world(t)
  w.store.changeGuests(guests => [...guests, { id: 'c2', name: 'Chi', computer: 'nan2', by: 'command', hash: w.tool.hash, device: { id: 'nAN2', user: '8' } }])
  assert.equal((await w.run('limit', 'Chi', '--tokens', '100', '--per', 'day')).code, 0)
  const ask = () => w.as(w.tool, AN_2)
  assert.deepEqual(await statuses(ask, ask), [200, 429])
  assert.equal((await w.run('forget', 'Chi')).code, 0)
  assert.deepEqual(w.store.limits(), [])
})

test('a person allowed with --for keeps their access and their limit, whatever else changes the lists of computers', LINUX, async t => {
  const w = await world(t)
  assert.equal((await w.run('allow', 'nan2', '--for', 'Chi')).code, 0)
  const { id } = w.store.guests().find(({ name }) => name === 'Chi')
  w.store.changeGuests(guests => guests.map(one => one.id === id ? { ...one, hash: w.tool.hash } : one))
  assert.equal((await w.run('limit', 'Chi', '--tokens', '100', '--per', 'day')).code, 0)
  const ask = () => w.as(w.tool, AN_2)
  assert.equal((await w.run('allow', 'nan2', '--for', 'Dora')).code, 1)
  w.store.saveCallers(JSON.parse(readFileSync(join(w.store.folder, 'callers.json'), 'utf8')).callers)
  assert.deepEqual(await statuses(ask, ask, w.own), [200, 429, 200])
  const limits = [{ guest: id, limit: perDay(100), change: null }]
  assert.deepEqual(w.store.limits(), limits)
  const joined = await w.join('Eve', AN_2)
  assert.deepEqual([(await joined.ask()).status, (await ask()).status], [200, 429])
  assert.deepEqual(w.store.limits(), limits)
})

const hubFiles = folder => ({
  read: name => readFileSync(join(folder, name), 'utf8'),
  there: name => existsSync(join(folder, name)),
})
const LISTS = ['guests.json', 'limits.json']

for (const [what, change] of [
  ['the list of ended access is missing', file => rmSync(file)],
  ['the list of ended access is another one', file => writeFileSync(file, '{"joins":["join_1"]}')],
]) test(`when ${what}, a hub starts without the limits of its old teammates and keeps them aside`, LINUX, async t => {
  const w = await world(t, { limits: { guest_an: atOnce(1) } })
  const { read, there } = hubFiles(w.store.folder)
  const [guests, limits] = LISTS.map(read)
  change(join(w.store.folder, 'forgotten.json'))
  assert.deepEqual(w.store.limits(), [])
  assert.deepEqual(await statuses(w.an, w.own), [401, 200])
  assert.deepEqual(LISTS.map(read), [guests, limits])
  const lines = []
  const again = hubStore(w.home, line => lines.push(line))
  again.mark(['join_2'])
  assert.deepEqual(lines, ['hub: this hub starts without the teammates and codes of the hub that was here before: guests.json was moved to guests.ended.json, limits.json was moved to limits.ended.json.'])
  assert.deepEqual([read('guests.ended.json'), read('limits.ended.json'), ...LISTS.map(there)], [guests, limits, false, false])
  assert.deepEqual(await statuses(w.an, w.own), [401, 200])

  const { mark, ask } = await w.join('An', AN)
  assert.deepEqual([(await ask()).status, w.store.limits()], [200, []])
  w.store.saveLimit(mark, atOnce(2))
  const later = LISTS.map(read)
  change(join(w.store.folder, 'forgotten.json'))
  again.mark(['join_3'])
  assert.deepEqual([read('guests.ended.json'), read('limits.ended.json')], later)
  assert.deepEqual([(await ask()).status, w.store.limits()], [401, []])
})

test('while the list of ended access can’t be read, or a limit can’t be moved aside, the limits stay as they are', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: atOnce(1) } })
  const { read, there } = hubFiles(w.store.folder)
  const [guests, limits] = LISTS.map(read)
  const file = join(w.store.folder, 'forgotten.json')
  writeFileSync(file, '{')
  assert.throws(() => w.store.mark(['join_2']), /forgotten\.json can’t be read/)
  assert.deepEqual([...LISTS.map(read), there('guests.ended.json'), there('limits.ended.json')], [guests, limits, false, false])
  assert.deepEqual(await statuses(w.an, w.own), [503, 200])

  rmSync(file)
  mkdirSync(join(w.store.folder, 'limits.ended.json'))
  assert.throws(() => w.store.mark(['join_2']), /limits\.json is from a hub that was here before and couldn’t be moved to limits\.ended\.json/)
  assert.deepEqual([read('limits.json'), read('guests.ended.json'), there('forgotten.json')], [limits, guests, false])
  assert.deepEqual(await statuses(w.an, w.own), [401, 200])
  rmdirSync(join(w.store.folder, 'limits.ended.json'))
  w.store.mark(['join_2'])
  assert.deepEqual([read('guests.ended.json'), read('limits.ended.json'), ...LISTS.map(there)], [guests, limits, false, false])
  assert.deepEqual(await statuses(w.an, w.own), [401, 200])
})

test('a change from Legan is saved with its limit, and a later command keeps its name', LINUX, async t => {
  const w = await world(t)
  w.store.saveLimit('guest_an', atOnce(3), 'change_1')
  await w.run('limit', 'An', '--requests', '5')
  assert.deepEqual(w.store.limits(), [{ guest: 'guest_an', limit: atOnce(5), change: 'change_1' }])
  await w.run('limit', 'An', '--none')
  assert.deepEqual(w.store.limits(), [{ guest: 'guest_an', limit: null, change: 'change_1' }])
})

test('another program reads what is used, also while a line is being written', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perWeek(1000) }, records: { '2026-12-22': [record('guest_an', 7)] } })
  const file = join(w.folder, '2026-12-23.jsonl')
  const line = JSON.stringify(record('guest_an', 100))
  appendFileSync(file, `${line}\n${line.slice(0, 40)}`)
  assert.equal((await w.used()).tokens, 107)
  appendFileSync(file, `${line.slice(40)}\nnot a record\n`)
  assert.deepEqual((await Promise.all([w.used(), w.used(), w.used()])).map(({ tokens }) => tokens), [207, 207, 207])
  writeFileSync(file, `${line}\n`)
  assert.deepEqual(await w.used(), { tokens: 107, until: new Date(2026, 11, 28).toISOString(), reached: false })
})

async function telling(t, w, wants = []) {
  let wanted = { rev: 'r1', callers: [], join: null, limits: wants }
  const lines = []
  const api = { hub: { wanted: async () => wanted, answer: async () => {} } }
  const joins = createHubJoin({ home: w.home, api, network: w.network, log: line => lines.push(line), lookMs: 20, retryMs: [20], now: () => w.clock.now.getTime() })
  t.after(() => joins.close())
  await joins.start()
  joins.heard('r1')
  const guest = (id = 'guest_an') => joins.facts().state?.guests?.find(one => one.id === id)
  const says = async (check, label) => {
    await eventually(() => guest() && check(guest()), label)
    return guest()
  }
  const want = (rev, limits) => {
    wanted = { ...wanted, rev, limits }
    joins.heard(rev)
  }
  return { lines, joins, guest, says, want }
}

test('the hub tells its owner’s account each limit and what is used of it', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(1000) } })
  const until = new Date(2026, 11, 24).toISOString()
  const { guest, says, joins } = await telling(t, w)
  const { lastUsedAt: _, ...first } = await says(one => one.used, 'the first report')
  assert.deepEqual(first, { id: 'guest_an', by: 'code', name: 'An', computer: 'nan', limit: perDay(1000), used: { tokens: 0, until }, reached: false, change: null })
  const { limit, used, reached, change } = guest('guest_bo')
  assert.deepEqual([limit, used, reached, change], [null, null, false, null])
  await w.run('allow', 'nan2', '--for', 'Dora')
  await eventually(() => joins.facts().state.guests.length === 3, 'the computer that was let in with a command')
  assert.deepEqual(joins.facts().state.guests.map(({ name, by }) => [name, by]).sort(), [['An', 'code'], ['Bo', 'code'], ['Dora', 'command']])
  assert.deepEqual(joins.facts().state.allowed, [{ id: 'c1', name: 'nown' }])
  const told = JSON.stringify(joins.facts())
  for (const kept of ['nOWN', w.store.callers()[0].hash]) assert.equal(told.includes(kept), false)

  w.write('2026-12-23', [record('guest_an', 300)])
  await sleep(150)
  assert.equal(guest().used.tokens, 0)
  w.clock.now = new Date(2026, 11, 23, 10, 46)
  assert.deepEqual((await says(one => one.used.tokens > 0, 'the next step')).used, { tokens: 300, until })
  w.write('2026-12-23', [record('guest_an', 800)])
  const full = await says(one => one.reached, 'the limit to be reached')
  assert.deepEqual(full.used, { tokens: 1100, until })
  w.clock.now = new Date(2026, 11, 24, 0, 1)
  assert.deepEqual((await says(one => !one.reached, 'the next day')).used, { tokens: 0, until: new Date(2026, 11, 25).toISOString() })
})

test('a limit from Legan is written once, and a later one on the hub stays', LINUX, async t => {
  const w = await world(t)
  const { joins, says, want, lines, guest } = await telling(t, w, [{ guest: 'guest_an', change: 'c-1', limit: perDay(50), was: [null] }, { guest: 'guest_nobody', change: 'c-2', limit: perDay(50), was: [null] }, { guest: 'guest_bo', change: 'c-3', limit: 'odd', was: [null] }])
  const heard = await says(one => one.change === 'c-1', 'the change')
  assert.deepEqual([heard.limit, guest('guest_bo').limit], [perDay(50), null])
  assert.deepEqual(w.store.limits().map(one => one.guest), ['guest_an'])
  assert.deepEqual(lines, ['hub: the limit of An was set in Legan.'])
  assert.equal((await w.an()).status, 200)
  assert.equal((await w.an()).status, 429)

  await w.run('limit', 'An', '--requests', '3')
  want('r2', [{ guest: 'guest_an', change: 'c-1', limit: perDay(50), was: [null] }])
  const own = await says(one => one.limit.requests === 3, 'the limit of the hub itself')
  assert.equal(own.change, 'c-1')
  await eventually(() => joins.facts().rev === 'r2', 'the round')
  await sleep(60)
  assert.equal(guest().limit.requests, 3)
  want('r3', [{ guest: 'guest_an', change: 'c-4', limit: null, was: [{ ...perDay(50), requests: 3 }] }])
  assert.equal((await says(one => one.change === 'c-4', 'the end of the limit')).limit, null)
  assert.equal((await w.an()).status, 200)
})

test('a hub that can’t read its limits or its count says so, and keeps its teammates in the list', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(1000) } })
  const { says } = await telling(t, w)
  await says(one => one.used, 'the first report')
  writeFileSync(join(w.store.folder, 'limits.json'), '{')
  const { lastUsedAt: _, ...without } = await says(one => !('limit' in one), 'the hub to say that it can’t tell')
  assert.deepEqual(without, { id: 'guest_an', by: 'code', name: 'An', computer: 'nan' })
  writeFileSync(join(w.store.folder, 'limits.json'), JSON.stringify({ limits: [{ guest: 'guest_an', limit: perDay(1000), change: null }] }))
  await says(one => one.used, 'the limit again')
  mkdirSync(join(w.folder, '2026-12-23.jsonl'))
  assert.deepEqual((await says(one => one.used === null, 'the count to be unreadable')).limit, perDay(1000))
})

test('a change in Legan holds only for the limit that its owner saw there', LINUX, async t => {
  const w = await world(t, { limits: { guest_an: perDay(50) } })
  const { says, want, lines } = await telling(t, w)
  want('r2', [{ guest: 'guest_an', change: 'c-1', limit: perDay(1_000_000), was: [null] }])
  assert.deepEqual((await says(one => one.change === 'c-1', 'the first change to be heard')).limit, perDay(50))
  assert.match(lines.at(-1), /^hub: the limit of An stays as it was set on this computer\./)
  want('r3', [{ guest: 'guest_an', change: 'c-2', limit: perWeek(500), was: [null, perDay(50)] }])
  assert.deepEqual((await says(one => one.change === 'c-2', 'the second change')).limit, perWeek(500))
  await w.run('limit', 'An', '--none')
  want('r4', [{ guest: 'guest_an', change: 'c-3', limit: perDay(9), was: [perWeek(500)] }])
  assert.equal((await says(one => one.change === 'c-3', 'the third change to be heard')).limit, null)
  assert.equal((await w.an()).status, 200)
})

function another(t, w, script, ...args) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { writeFileSync } from 'node:fs'
    import { legan } from ${JSON.stringify(new URL('../home.mjs', import.meta.url).href)}
    import { withLists } from ${JSON.stringify(new URL('../hub-lock.mjs', import.meta.url).href)}
    import { hubStore } from ${JSON.stringify(new URL('../hub-store.mjs', import.meta.url).href)}
    const [folder, ...args] = process.argv.slice(1)
    const store = hubStore(legan(folder))
    ${script}
  `, join(w.store.folder, '..'), ...args], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  return { child, ended: new Promise(ok => child.once('exit', ok)) }
}

for (const [platform, answer, times] of [['win32', '', []], ['darwin', '', [0, 60_000, 120_000]], ['darwin', 'made-up-start', [0]]]) test(`on ${platform} ${answer ? 'a start that is known is asked for once' : times.length ? 'a start that can’t be read is asked for once a minute at most' : 'no program is started to learn when the computer started'}`, () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', `import programs from 'node:child_process'
    import os from 'node:os'
    import { syncBuiltinESMExports } from 'node:module'
    let now = 0
    const asked = []
    Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} })
    performance.now = () => now
    programs.spawnSync = () => { asked.push(now); return { stdout: ${JSON.stringify(answer)} } }
    os.uptime = () => { throw new Error('not allowed') }
    syncBuiltinESMExports()
    const { isHeard, isMoment, moment } = await import(${JSON.stringify(new URL('../hub-limits.mjs', import.meta.url).href)})
    let at
    for (now of [0, 1, 59_999, 60_000, 60_001, 119_999, 120_000]) at = moment()
    console.log(JSON.stringify({ asked, up: at.up, boot: at.boot, heard: [isMoment(at), isHeard(at), isHeard({ ...at, up: 0, boot: 'made-up-start' })] }))`], { encoding: 'utf8' })
  assert.equal(status, 0, stderr)
  assert.deepEqual(JSON.parse(stdout), { asked: times, up: null, boot: answer || null, heard: [false, false, false] })
})

test('limits that several processes save at the same moment are all kept', LINUX, async t => {
  const w = await world(t)
  const names = ['a', 'b', 'c', 'd']
  const script = 'for (let n = 1; n <= 12; n++) store.saveLimit(args[0] + n, { tokens: null, requests: n })'
  assert.deepEqual(await Promise.all(names.map(who => another(t, w, script, who).ended)), [0, 0, 0, 0])
  assert.deepEqual(w.store.limits().map(({ guest, limit }) => `${guest} ${limit.requests}`).sort(), names.flatMap(who => Array.from({ length: 12 }, (_, n) => `${who}${n + 1} ${n + 1}`)).sort())
})

test('a change in Legan is held against the limit that is there when it is saved', LINUX, async t => {
  const w = await world(t)
  const { says, want } = await telling(t, w)
  const { child, ended } = another(t, w, `withLists(store.folder, () => {
    process.stdout.write('held')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120)
    writeFileSync(store.folder + '/limits.json', JSON.stringify({ limits: [{ guest: 'guest_an', limit: ${JSON.stringify(perDay(50))}, change: null }] }))
  })`)
  await Promise.race([new Promise(ok => child.stdout.once('data', ok)), ended.then(code => assert.fail(`the holder ended with ${code}`))])
  want('r2', [{ guest: 'guest_an', change: 'c-1', limit: perDay(1_000_000), was: [null] }])
  assert.deepEqual((await says(one => one.change === 'c-1', 'the change to be heard')).limit, perDay(50))
  assert.equal(await ended, 0)
})

test('ending the access of a computer holds while another process lets one in, and both are saved', LINUX, async t => {
  const w = await world(t)
  const { child, ended } = another(t, w, `store.changeCallers(callers => {
    process.stdout.write('held')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400)
    return [...callers, { ...callers[0], id: 'c2', name: 'second' }]
  })`)
  await Promise.race([new Promise(ok => child.stdout.once('data', ok)), ended.then(code => assert.fail(`the holder ended with ${code}`))])
  w.store.end({ marks: ['guest_an'], allowed: ['c1'] })
  assert.equal(await ended, 0)
  assert.deepEqual([w.store.callers().map(({ id }) => id), w.store.forgotten()], [['c2'], ['guest_an']])
})
