import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as run } from 'node:test'
import { createApi } from '../api.mjs'
import { startOfLiving } from '../family.mjs'
import { legan } from '../home.mjs'
import { newKey } from '../hub-callers.mjs'
import { hubCommand, hubService } from '../hub-command.mjs'
import { JOIN } from '../hub-invite.mjs'
import { createHubJoin, hubUse } from '../hub-join.mjs'
import { createHub } from '../hub-listen.mjs'
import { moment } from '../hub-limits.mjs'
import { openNear } from '../hub-near.mjs'
import { hubStore } from '../hub-store.mjs'
import { createWait } from '../hub-wait.mjs'
import { createDoor } from '../hub.mjs'
import { within } from './clock.mjs'
import { fakeBackend } from './fake-backend.mjs'
import { WIDE, eventually, sleep } from './harness.mjs'
import { ask, freePort, listen, standInProvider } from './hub-provider.mjs'

const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }
const test = (name, body) => run(name, { ...POSIX, timeout: 2 * WIDE }, body)
const HERE = '127.0.0.1'
const DEVICE = { id: 'nDESK', user: '7', tagged: false, routes: [], addresses: [HERE] }
const network = { allowed: () => true, held: () => true, address: async () => HERE, whois: async () => DEVICE }
const WEEK_MS = 7 * 24 * 60 * 60_000

function alone({ hearMs = 60_000, holdMs = 60_000, ...options } = {}) {
  let waiting = null
  let confirmed = null
  let now = 0
  const lines = []
  const marks = []
  const store = { saveWait: mark => { waiting = mark; marks.push(mark) }, clearWait: () => { waiting = null }, confirmed: () => confirmed }
  const wait = createWait({ store, log: line => lines.push(line), hearMs, holdMs, clocks: () => [now, 0, now], ...options })
  return { wait, lines, marks, waiting: () => waiting, confirm: (mark = waiting) => { confirmed = mark }, pass: ms => { now += ms } }
}

test('a hub waits from its start until its runner confirms the mark of this wait', async t => {
  const one = alone()
  t.after(() => one.wait.close())
  one.confirm('a mark from before')
  one.wait.start()
  assert.equal(one.wait.isOver(), false)
  one.confirm()
  assert.equal(one.wait.isOver(), true)
  assert.equal(one.waiting(), null)
})

test('a hub waits again after its computer slept, also for a week, and an earlier word of the runner doesn’t count', async t => {
  const one = alone()
  t.after(() => one.wait.close())
  one.wait.start()
  one.confirm()
  assert.equal(one.wait.isOver(), true)
  one.pass(20_000)
  assert.equal(one.wait.isOver(), true)
  one.pass(WEEK_MS)
  assert.equal(one.wait.isOver(), false)
  assert.equal(new Set(one.marks).size, 2)
  one.confirm()
  assert.equal(one.wait.isOver(), true)
})

test('any one clock that jumps ahead counts as sleep, and one that goes back does not', async t => {
  for (const clock of [0, 1, 2]) {
    const now = [WEEK_MS, WEEK_MS, WEEK_MS]
    const one = alone({ clocks: () => [...now] })
    t.after(() => one.wait.close())
    one.wait.start()
    one.confirm()
    assert.equal(one.wait.isOver(), true)
    now[clock] -= 60_000
    assert.equal(one.wait.isOver(), true)
    now[clock] += 40_000
    assert.equal(one.wait.isOver(), false)
  }
})

test('the wait ends by itself, and a sleep in it starts it again', async t => {
  const one = alone({ hearMs: 300 })
  t.after(() => one.wait.close())
  one.wait.start()
  await sleep(200)
  one.pass(WEEK_MS)
  assert.equal(one.wait.isOver(), false)
  await sleep(200)
  assert.equal(one.wait.isOver(), false)
  await eventually(() => one.wait.isOver(), 'the wait to end by itself')
  assert.match(one.lines.at(-1), /without it/)
})

async function desk(t, { wait = {}, answer = (_, res) => res.end('{"done":true}'), hub: start = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-wait-'))
  const provider = await standInProvider(t, answer)
  const home = legan(join(dir, 'home'))
  const store = hubStore(home)
  const lines = []
  const port = await freePort()
  store.saveSettings({ on: true, port })
  store.saveAccounts([{ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', address: provider.address, key: 'made-up-provider-key', models: ['m1'], on: true }])
  const { key, hash } = newKey()
  const mine = { id: 'join-1', name: 'Laptop', hash, device: { id: DEVICE.id, user: DEVICE.user }, addedAt: '' }
  let hub = null
  const open = async more => {
    hub = createHub({ home, network, log: line => lines.push(line), lookMs: 30, seenMs: 20, wait: createWait({ store, log: line => lines.push(line), ...wait, ...more }) })
    await hub.start()
    assert.ok(hub.address(), lines.join('\n'))
    return hub
  }
  t.after(async () => {
    await hub?.close({ waitMs: 0 })
    await sleep(20)
    rmSync(dir, { recursive: true, force: true })
  })
  const by = async ({ callers = [mine], guests = [] } = {}) => {
    store.saveJoined(callers)
    if (guests.length) store.saveGuests(guests)
  }
  await by()
  if (start) await open()
  const send = (options = {}) => ask(port, { path: '/v1/messages', headers: { 'x-api-key': options.key ?? key }, body: '{"model":"m1"}', ...options })
  return { dir, home, store, lines, provider, port, key, mine, by, open, send, hub: () => hub }
}

test('a request at the start is held and answered as soon as Legan is heard, and the provider gets it once', async t => {
  const w = await desk(t)
  const answered = w.send()
  await sleep(300)
  assert.equal(w.provider.requests.length, 0)
  w.store.confirm(w.store.waiting())
  assert.equal((await within(5000, answered, 'the held request')).status, 200)
  assert.equal(w.provider.requests.length, 1)
  assert.equal(w.store.waiting(), null)
})

test('a request that is held too long is refused with its reason, for every kind of key, and nothing goes to the provider', async t => {
  const w = await desk(t, { wait: { holdMs: 150 } })
  const [hand, guest] = [newKey(), newKey()]
  w.store.saveCallers([{ id: 'c1', name: 'By hand', hash: hand.hash, device: w.mine.device, addedAt: '' }])
  w.store.saveGuests([{ id: 'guest_1', name: 'Mira', hash: guest.hash, device: w.mine.device, addedAt: '', invite: 'inv_1' }])
  w.store.saveHeard(moment())
  for (const key of [w.key, hand.key, guest.key]) {
    const { status, headers, body } = await w.send({ key })
    assert.deepEqual([status, headers['x-legan-hub']], [503, 'waits'])
    assert.match(String(body), /waits to hear from Legan/)
  }
  assert.equal((await ask(w.port, { method: 'POST', path: JOIN, headers: {}, body: '{}' })).status, 503)
  assert.equal(w.provider.requests.length, 0)
  w.store.confirm(w.store.waiting())
  for (const key of [w.key, hand.key, guest.key]) assert.equal((await w.send({ key })).status, 200)
})

test('a wrong key is refused at once and never held', async t => {
  const w = await desk(t)
  assert.equal((await within(2000, w.send({ key: newKey().key }), 'the refusal of a wrong key')).status, 401)
})

test('a question for the model gets its refusal at once, so a job can tell that the hub is there', async t => {
  const w = await desk(t)
  for (const path of ['/legan/model', '/legan/use/a1/model']) {
    const answer = await within(2000, w.send({ method: 'GET', path, body: '' }), 'the word of the hub')
    assert.deepEqual([answer.status, answer.headers['x-legan-hub']], [503, 'waits'], path)
  }
})

test('when Legan can’t be reached, the hub serves its owner’s computers after the wait, and no teammate', async t => {
  const w = await desk(t, { wait: { hearMs: 300 } })
  const guest = newKey()
  w.store.saveGuests([{ id: 'guest_1', name: 'Mira', hash: guest.hash, device: w.mine.device, addedAt: '', invite: 'inv_1' }])
  assert.equal((await w.send()).status, 200)
  const refused = await w.send({ key: guest.key })
  assert.deepEqual([refused.status, refused.headers['x-legan-hub']], [503, 'not_heard'])
  w.store.saveHeard(moment())
  assert.equal((await w.send({ key: guest.key })).status, 200)
})

test('a computer whose access ended while its request was held gets no answer', async t => {
  const w = await desk(t)
  const answered = w.send()
  await sleep(200)
  await w.by({ callers: [] })
  w.store.confirm(w.store.waiting())
  assert.equal((await within(5000, answered, 'the held request')).status, 401)
  assert.equal(w.provider.requests.length, 0)
})

function halfOf(w, key) {
  const req = request({ host: HERE, port: w.port, method: 'POST', path: '/v1/messages', agent: false, headers: { 'x-api-key': key, 'content-length': 14 } })
  const answered = new Promise((ok, no) => req.on('error', no).on('response', res => ok(res.resume().statusCode)))
  req.write('{"mode')
  return { answered, finish: () => req.end('l":"m1"}') }
}

for (const sleeps of [true, false]) test(`a request whose body arrives late gets no answer when its key was taken back meanwhile, for every kind of key (${sleeps ? 'the computer slept' : 'without a sleep'})`, async t => {
  const now = { ms: 0 }
  const w = await desk(t, { wait: { clocks: () => [now.ms] } })
  const [hand, guest] = [newKey(), newKey()]
  w.store.saveCallers([{ id: 'c1', name: 'By hand', hash: hand.hash, device: w.mine.device, addedAt: '' }])
  w.store.saveGuests([{ id: 'guest_1', name: 'Mira', hash: guest.hash, device: w.mine.device, addedAt: '', invite: 'inv_1' }])
  w.store.saveHeard(moment())
  w.store.confirm(w.store.waiting())
  await eventually(() => !w.store.waiting(), 'the first wait to end')
  const late = [w.key, hand.key, guest.key].map(key => halfOf(w, key))
  await eventually(() => w.hub().open() === late.length, 'the requests to be let in')
  if (sleeps) {
    now.ms += WEEK_MS
    await eventually(() => w.store.waiting(), 'the hub to wait')
  }
  w.store.saveCallers([])
  w.store.saveGuests([])
  await w.by({ callers: [] })
  for (const one of late) one.finish()
  if (sleeps) {
    await sleep(300)
    assert.equal(w.provider.requests.length, 0)
    w.store.confirm(w.store.waiting())
  }
  assert.deepEqual(await within(5000, Promise.all(late.map(({ answered }) => answered)), 'the answers'), [401, 401, 401])
  assert.equal(w.provider.requests.length, 0)
})

test('a request whose body arrives after a sleep is held until Legan is heard, and then answered', async t => {
  const now = { ms: 0 }
  const w = await desk(t, { wait: { clocks: () => [now.ms] } })
  w.store.confirm(w.store.waiting())
  await eventually(() => !w.store.waiting(), 'the first wait to end')
  const late = halfOf(w, w.key)
  await eventually(() => w.hub().open() === 1, 'the request to be let in')
  now.ms += WEEK_MS
  await eventually(() => w.store.waiting(), 'the hub to wait')
  late.finish()
  await sleep(300)
  assert.equal(w.provider.requests.length, 0)
  w.store.confirm(w.store.waiting())
  assert.equal(await within(5000, late.answered, 'the answer'), 200)
  assert.equal(w.provider.requests.length, 1)
})

test('held requests count towards what one computer may have open, and one that left counts no more', async t => {
  const w = await desk(t)
  const gone = Array.from({ length: 32 }, () => {
    const req = request({ host: HERE, port: w.port, method: 'POST', path: '/v1/messages', agent: false, headers: { 'x-api-key': w.key } })
    req.on('error', () => {})
    req.end('{"model":"m1"}')
    return req
  })
  await eventually(async () => (await w.send({ method: 'GET', path: '/legan/model', body: '' })).status === 429, 'the requests to be held')
  for (const req of gone) req.destroy()
  await eventually(async () => (await w.send({ method: 'GET', path: '/legan/model', body: '' })).status === 503, 'the requests to be gone')
})

test('a hub that is turned off while it waits says so to a held request, and leaves no mark', async t => {
  const w = await desk(t)
  const answered = w.send()
  await sleep(200)
  await w.hub().close({ waitMs: 5000 })
  const { status, headers } = await answered
  assert.deepEqual([status, headers['x-legan-hub']], [503, 'waits'])
  assert.equal(w.store.waiting(), null)
})

test('a hub that stops still gives its word to a request that is at the door', async () => {
  const admit = async () => {
    await sleep(300)
    return { status: 503, reason: 'waits', headers: { 'x-legan-hub': 'waits' } }
  }
  const door = createDoor({ admit, accounts: () => [] })
  const answered = ask(await listen(door.server), { path: '/v1/messages', headers: {}, body: '{}' })
  await sleep(100)
  await door.close({ waitMs: 5000 })
  assert.equal((await answered).status, 503)
})

async function job(t, w, limits, chosen = null) {
  const home = legan(join(w.dir, 'laptop'))
  hubUse(home).save({ join: 'join-1', name: 'Desktop', address: `${HERE}:${w.port}`, device: { id: DEVICE.id, user: DEVICE.user }, key: w.key })
  const door = await openNear({ home, join: 'join-1', kind: 'build', chosen, network, limits })
  t.after(() => door.close())
  const facts = []
  door.ended.then(fact => facts.push(fact))
  return { door, facts, send: () => ask(Number(new URL(door.address).port), { path: '/v1/messages', headers: { 'x-api-key': door.key }, body: '{"model":"m1"}' }) }
}

test('a running job lives through the wait, also when the hub refuses it and starts again in between', async t => {
  const w = await desk(t, { wait: { holdMs: 100 } })
  const at = await job(t, w)
  const answered = at.send()
  await eventually(() => w.lines.some(line => /refused Laptop.*waits to hear/.test(line)), 'the hub to refuse the job for now')
  await w.hub().close({ waitMs: 1000 })
  await sleep(300)
  await w.open()
  await sleep(500)
  assert.deepEqual(at.facts, [])
  w.store.confirm(w.store.waiting())
  assert.equal((await within(10_000, answered, 'the answer for the job')).status, 200)
  assert.equal(w.provider.requests.length, 1)
  assert.deepEqual(at.facts, [])
})

for (const chosen of [null, 'a1']) test(`a job that names no model waits with its start until the hub may name one (${chosen ? 'a chosen account' : 'any account'})`, async t => {
  const w = await desk(t)
  const at = await job(t, w, { modelMs: 300 }, chosen)
  const told = at.door.asks(new AbortController().signal)
  await sleep(900)
  w.store.confirm(w.store.waiting())
  assert.deepEqual(await within(5000, told, 'the model of the hub'), { model: 'm1', older: null })
})

test('a job doesn’t wait for ever for a hub that only waits', async t => {
  const w = await desk(t, { wait: { holdMs: 50 } })
  const at = await job(t, w, { lostMs: 700 })
  assert.equal((await within(10_000, at.send(), 'the refusal')).status, 402)
  assert.equal((await within(5000, at.door.ended, 'the end of the job')).reason, 'hub_off')
})

async function connected(t, options) {
  const w = await desk(t, { hub: false, ...options })
  const backend = await fakeBackend({ holdMs: 100 })
  t.after(() => backend.close())
  const { token, machineId } = await createApi({ server: backend.url }).pair({ code: backend.pairingCode(), name: 'Desktop', os: 'Linux' })
  const api = createApi({ server: backend.url, token })
  let down = false
  let asked = 0
  let changes = answer => answer
  const wanted = async () => {
    asked++
    if (down) throw new Error('Legan can’t be reached.')
    return changes(await api.hub.wanted())
  }
  const runner = more => {
    const joins = createHubJoin({ home: w.home, api: { ...api, hub: { ...api.hub, wanted } }, network, version: '0.2.40', log: line => w.lines.push(line), retryMs: [50], ...more })
    t.after(() => joins.close())
    return joins.start()
  }
  return { ...w, backend, machine: backend.machines.get(machineId), runner, asked: () => asked, says: change => { changes = change }, down: value => { down = value } }
}

test('the runner sees that its hub waits, asks Legan, and the hub answers', async t => {
  const w = await connected(t)
  w.store.saveCallers([{ ...w.mine, id: 'c1' }])
  await w.runner({ lookMs: 20 })
  await w.open()
  assert.equal((await within(5000, w.send(), 'the first request')).status, 200)
  const asked = w.asked()
  await sleep(300)
  assert.equal(w.asked(), asked)
  await w.hub().close({ waitMs: 0 })
  await w.open()
  assert.equal((await within(5000, w.send(), 'the request after a restart')).status, 200)
})

test('a hub that comes back takes what Legan says before it answers: a computer that no longer uses it gets nothing', async t => {
  const w = await connected(t)
  await w.open()
  const answered = w.send()
  await w.runner({ lookMs: 20 })
  assert.equal((await within(5000, answered, 'the refusal')).status, 401)
  assert.deepEqual(w.store.joined(), [])
  assert.equal(w.provider.requests.length, 0)
})

test('a wait that begins while Legan is being asked is confirmed only by the next answer', async t => {
  const w = await connected(t)
  const { promise: second, resolve: letThrough } = Promise.withResolvers()
  t.after(letThrough)
  w.says(async answer => {
    if (w.asked() === 1) w.store.saveWait('later')
    else await second
    return answer
  })
  w.store.saveWait('first')
  await w.runner({ lookMs: 20 })
  await eventually(() => w.asked() === 2, 'the runner to ask again')
  assert.equal(w.store.confirmed(), 'first')
  letThrough()
  await eventually(() => w.store.confirmed() === 'later', 'the later wait to be confirmed')
})

test('the runner confirms nothing while it can’t cut the list of computers', async t => {
  const w = await connected(t)
  const file = join(w.home.home, 'hub', 'joined.json')
  rmSync(file)
  mkdirSync(file)
  w.store.saveWait('first')
  await w.runner({ lookMs: 20 })
  await eventually(() => w.asked() > 2, 'the runner to try again')
  assert.equal(w.store.confirmed(), null)
  rmSync(file, { recursive: true })
  await eventually(() => w.store.confirmed() === 'first', 'the wait to be confirmed')
  assert.deepEqual(w.store.joined(), [])
})

for (const [what, wanted] of Object.entries({
  'end a teammate': { removed: ['guest_1'] },
  'set a limit': { limits: [{ guest: 'guest_1', change: 'ch_1', limit: { tokens: null, requests: 1 }, was: [null] }] },
})) test(`the runner confirms nothing while it can’t ${what}`, async t => {
  const w = await connected(t)
  const guest = newKey()
  w.store.saveGuests([{ id: 'guest_1', name: 'Mira', hash: guest.hash, device: w.mine.device, addedAt: '', invite: 'inv_1' }])
  w.store.saveHeard(moment())
  const lock = join(w.home.home, 'hub', 'lists.lock.900')
  writeFileSync(lock, JSON.stringify({ pid: process.pid, start: startOfLiving(process.pid) ?? null, started: Math.round(performance.timeOrigin) }))
  w.says(answer => ({ ...answer, ...wanted }))
  w.store.saveWait('first')
  await w.runner({ lookMs: 20 })
  await eventually(() => w.asked() > 2, 'the runner to try again')
  assert.equal(w.store.confirmed(), null)
  writeFileSync(lock, '')
  await eventually(() => w.store.confirmed() === 'first', 'the wait to be confirmed')
  assert.deepEqual([w.store.forgotten().includes('guest_1'), w.store.limits().length], wanted.removed ? [true, 0] : [false, 1])
})

test('while Legan is away the runner confirms nothing, and it does when Legan is back', async t => {
  const w = await connected(t)
  w.store.saveCallers([{ ...w.mine, id: 'c1' }])
  w.down(true)
  await w.runner({ lookMs: 20 })
  await w.open()
  const answered = w.send()
  await eventually(() => w.asked() > 2, 'the runner to try again')
  assert.equal(w.provider.requests.length, 0)
  w.down(false)
  assert.equal((await within(5000, answered, 'the answer')).status, 200)
})

test('a hub that starts to wait while its runner is between two tries is asked for at once', async t => {
  const w = await connected(t)
  w.store.saveCallers([{ ...w.mine, id: 'c1' }])
  w.down(true)
  await w.runner({ lookMs: 20, retryMs: [60_000] })
  await w.open()
  await eventually(() => w.asked() === 1, 'the first try')
  await w.hub().close({ waitMs: 0 })
  w.down(false)
  await w.open()
  assert.equal((await within(5000, w.send(), 'the answer')).status, 200)
})

test('the status says that the hub waits, and no longer when it answers', async t => {
  const w = await desk(t)
  const status = async () => {
    const said = []
    await hubCommand(w.home, ['status'], line => said.push(line), { platform: 'linux', network, service: { lasts: async () => '' } })
    return said.join('\n')
  }
  assert.match(await status(), /is on.*\n.*waits up to 2 minutes to hear from Legan/)
  w.store.confirm(w.store.waiting())
  await eventually(() => !w.store.waiting(), 'the wait to end')
  assert.doesNotMatch(await status(), /waits/)
})

test('the hub that the background service starts waits', async t => {
  const w = await desk(t, { hub: false })
  const lines = []
  const ended = hubService({ home: w.home, store: w.store, network, log: line => lines.push(line), lookMs: 10, wait: { holdMs: 100 } })
  await eventually(() => w.store.live()?.address, 'the hub')
  assert.equal((await w.send()).status, 503)
  w.store.confirm(w.store.waiting())
  assert.equal((await w.send()).status, 200)
  w.store.saveSettings({ on: false, port: w.port })
  assert.equal(await ended, 0)
})
