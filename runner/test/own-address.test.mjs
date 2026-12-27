import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createApi, Refused, Revoked, Unreachable } from '../api.mjs'
import { proxiedAgent } from '../proxy.mjs'
import { keepAsking } from '../proxy-grant.mjs'
import { TIMES } from '../proxy-wire.mjs'
import { addressFor } from '../where.mjs'
import { eventually, setup, sleep, types } from './harness.mjs'

const PAIRED = 'https://legan.test'
const OWN = 'https://runner.legan.test'
const HOUR = 60 * 60 * 1000
const WAIT = 2 * 60 * 1000
const json = (status, code) => new Response(JSON.stringify({ error: { code, message: 'Said so.' } }), { status, headers: { 'content-type': 'application/json', 'x-legan-answer': '1' } })
const DOORS = {
  shut: () => json(404, 'not_found'),
  gone: () => json(401, 'device_unauthorized'),
  large: () => json(413, 'too_large'),
  long: () => json(413, 'events_too_large'),
  limited: () => json(429, 'too_many_tries'),
  busy: () => new Response('<title>Error 1027</title>', { status: 429, headers: { 'content-type': 'text/html' } }),
  page: () => new Response('<title>Not here</title>', { status: 404, headers: { 'content-type': 'text/html' } }),
  broken: () => new Response('', { status: 530 }),
  hollow: () => new Response('{}', { headers: { 'content-type': 'application/json' } }),
  usurped: () => new Response(JSON.stringify({ error: { code: 'lease_lost', message: 'Said so.' } }), { status: 409, headers: { 'content-type': 'application/json' } }),
  moved: () => new Response(null, { status: 307, headers: { location: 'https://evil.example/' } }),
  down: () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }) },
}

async function torn(res, how, signal) {
  const bytes = new Uint8Array(await res.arrayBuffer())
  let begun = false
  const body = new ReadableStream({
    pull(out) {
      if (!begun) {
        begun = true
        return out.enqueue(bytes.subarray(0, 1))
      }
      if (how === 'cut') return out.error(new TypeError('terminated', { cause: { code: 'UND_ERR_SOCKET' } }))
      return new Promise(ok => signal.addEventListener('abort', () => { out.error(signal.reason); ok() }, { once: true }))
    },
  }, { highWaterMark: 0 })
  return new Response(body, { status: res.status, headers: { 'content-type': res.headers.get('content-type'), 'x-legan-answer': '1' } })
}

async function net(t, options = {}) {
  const ctx = await setup(t, { ...options, backend: { runnerAddress: OWN, ...options.backend } })
  ctx.backend.grants.answer = () => ({ ok: true, proof: 'p', agent: 'claude', computer: 'Mac mini' })
  const real = globalThis.fetch
  const door = { [PAIRED]: 'open', [OWN]: 'open' }
  const seen = []
  const lose = []
  const silent = []
  const files = { how: 'whole' }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { origin, pathname } = new URL(url)
    if (!(origin in door)) {
      seen.push({ at: origin, path: pathname, refused: true })
      throw new TypeError('fetch failed')
    }
    seen.push({ at: origin, path: `${init.method} ${pathname}`, token: init.headers.authorization, redirect: init.redirect })
    if (origin === OWN && silent.some(path => path.test(pathname))) {
      return new Promise((_, no) => init.signal.addEventListener('abort', () => no(init.signal.reason), { once: true }))
    }
    if (door[origin] !== 'open') return DOORS[door[origin]]()
    const res = await real(ctx.backend.url + pathname, init)
    if (origin === OWN && files.how !== 'whole' && pathname.includes('/inputs/')) return torn(res, files.how, init.signal)
    const i = lose.findIndex(path => path.test(pathname))
    if (i < 0) return res
    lose.splice(i, 1)
    await res.body?.cancel()
    throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })
  })
  const lines = []
  let clock = 0
  const api = createApi({ ...ctx.config, server: PAIRED, log: line => lines.push(line), now: () => clock })
  const poll = () => api.poll({ agents: [], running: [] })
  const asked = path => seen.filter(one => one.path?.includes(path)).map(one => one.at)
  const went = (path, address) => seen.some(one => one.path?.includes(path) && one.at === address)
  return { ...ctx, api, poll, door, seen, lines, lose, silent, files, asked, went, pass: ms => { clock += ms }, start: (more = {}) => ctx.start({ api, ...more }) }
}

function requests({ api, dir }) {
  const file = join(dir, 'report.md')
  writeFileSync(file, 'numbers')
  return {
    poll: () => api.poll({ agents: [], running: [] }),
    me: () => api.me(),
    checked: () => api.checked({ check: 'c', result: 'ok' }),
    accounts: () => api.accounts(),
    disconnectAccount: () => api.disconnectAccount('claude'),
    events: () => api.events('run_1', 'lease', [{ seq: 1, type: 'text', text: 'hi' }]),
    names: () => api.names('run_1', 'lease'),
    input: () => api.input('run_1', 'fil_1'),
    artifact: () => api.artifact('run_1', 'lease', 'report.md', file, null),
    ...Object.fromEntries(Object.entries(api.grants).map(([step, ask]) => [`grants.${step}`, () => ask({ session: 's' })])),
    ...Object.fromEntries(Object.entries(api.connections).map(([step, ask]) => [`connections.${step}`, () => ask({})])),
    ...Object.fromEntries(Object.entries(api.hub).map(([step, ask]) => [`hub.${step}`, () => ask({})])),
  }
}

const ASKED_BEFORE_ANY_POLL = ['pair', 'forget']
const NO_REQUESTS = ['at']
const methods = (api, before = '') => Object.entries(api).flatMap(([name, one]) => typeof one === 'function' ? [before + name] : typeof one === 'object' ? methods(one, `${before}${name}.`) : [])

test('these tests ask every request of the api at both addresses, but for pairing and removal, which come from a command that never polls', async t => {
  const ctx = await net(t)
  assert.deepEqual([...Object.keys(requests(ctx)), ...ASKED_BEFORE_ANY_POLL, ...NO_REQUESTS].toSorted(), methods(ctx.api).toSorted())
})

const outcome = ask => ask().then(() => 'yes', error => error)

test('only an https address under the paired one is believed, and the token goes nowhere else', async t => {
  assert.equal(addressFor(OWN, PAIRED), OWN)
  const refused = ['http://runner.legan.test', 'https://runner.legan.test/', 'https://runner.legan.test/x', 'https://runner.legan.test:444', 'https://a@runner.legan.test', 'https://Runner.legan.test', PAIRED, 'https://evil-legan.test', 'https://legan.test.evil.example', 'https://runner.legan.test.', 'https://evil.example', 'https://evil.example/.legan.test', 'https://evil.example#.legan.test', 'runner.legan.test', 'wss://runner.legan.test', '', null, 7, { toString: () => OWN }]
  for (const given of refused) assert.equal(addressFor(given, PAIRED), null, String(given))
  for (const given of refused.filter(one => typeof one === 'string' && one)) {
    const { poll, backend, api, seen, config } = await net(t)
    backend.behave({ runnerAddress: given })
    await poll()
    await poll()
    assert.equal(api.at(), PAIRED)
    assert.ok(seen.every(one => one.at === PAIRED && one.token === `Bearer ${config.token}`), given)
    t.mock.restoreAll()
  }
})

test('once told, every request goes to the own address, and an address named there changes nothing', async t => {
  const ctx = await net(t)
  const { api, poll, backend, seen, lines } = ctx
  await poll()
  assert.equal(api.at(), OWN)
  assert.equal(api.origin, PAIRED)
  assert.match(lines.join('\n'), /now talks to https:\/\/runner\.legan\.test/)
  backend.behave({ runnerAddress: 'https://second.legan.test' })
  seen.length = 0
  const all = requests(ctx)
  for (const ask of Object.values(all)) await outcome(ask)
  const tried = new Map()
  for (const { path, at } of seen) if (!tried.has(path)) tried.set(path, at)
  assert.deepEqual([...tried].filter(([, at]) => at !== OWN), [])
  assert.equal(api.at(), OWN)
})

for (const [own, what] of [['shut', 'not found'], ['gone', 'not linked any more']]) test(`a "${what}" at the own address is asked again at the paired one, and only that answer counts, for every request`, async t => {
  const expected = {
    open: { at: PAIRED },
    gone: { at: OWN, kind: Revoked },
    shut: { at: own === 'shut' ? OWN : PAIRED, kind: Refused, status: 404 },
    busy: { at: OWN, kind: Unreachable, status: 429 },
    limited: { at: OWN, kind: Unreachable, status: 429 },
    down: { at: OWN, kind: Unreachable, status: null },
  }
  for (const [paired, { at, kind, status }] of Object.entries(expected)) {
    const names = Object.keys(requests(await net(t)))
    t.mock.restoreAll()
    const ctx = await net(t, { backend: { holdMs: 1 } })
    for (const name of names) {
      const { api, door, seen } = ctx
      if (api.at() !== OWN) ctx.pass(2 * HOUR)
      door[PAIRED] = door[OWN] = 'open'
      await ctx.poll()
      assert.equal(api.at(), OWN, name)
      door[OWN] = own
      door[PAIRED] = paired
      seen.length = 0
      const answer = await outcome(requests(ctx)[name])
      const label = `${name}, the paired address ${paired}: ${answer}`
      assert.deepEqual(seen.map(one => one.at), [OWN, PAIRED], label)
      assert.equal(seen[0].path, seen[1].path, label)
      if (kind) assert.ok(answer instanceof kind, label)
      else if (name.startsWith('grants') || ['poll', 'me', 'checked', 'accounts', 'disconnectAccount'].includes(name)) assert.equal(answer, 'yes', label)
      if (status !== undefined) assert.equal(answer.status, status, label)
      if (kind || answer === 'yes') assert.equal(api.at(), at, label)
    }
    t.mock.restoreAll()
  }
})

test('two failed tries bring the computer home for two minutes, whatever failed, and one alone does not', async t => {
  for (const fault of ['down', 'broken', 'busy', 'page']) {
    const { api, poll, door, lines, pass } = await net(t, { backend: { holdMs: 1 } })
    await poll()
    door[OWN] = fault
    await assert.rejects(poll(), Unreachable)
    door[OWN] = 'open'
    await poll()
    door[OWN] = fault
    await assert.rejects(poll(), Unreachable)
    assert.equal(api.at(), OWN, `${fault}: one after an answer`)
    await assert.rejects(poll(), Unreachable)
    assert.equal(api.at(), PAIRED, fault)
    assert.match(lines.at(-1), /runner\.legan\.test didn’t answer twice, so this computer talks to https:\/\/legan\.test again/)
    await poll()
    pass(WAIT - 1)
    await poll()
    assert.equal(api.at(), PAIRED, `${fault}: not yet`)
    pass(1)
    door[OWN] = 'open'
    await poll()
    assert.equal(api.at(), OWN, `${fault}: after the wait`)
    t.mock.restoreAll()
  }
})

test('tries are counted for each request: an answer clears its own count only, and a move clears them all', async t => {
  const ctx = await net(t, { backend: { holdMs: 1 } })
  const { api, poll, door, pass } = ctx
  const { 'grants.check': sameAsRedeem, ...all } = requests(ctx)
  assert.ok(sameAsRedeem)
  const down = async (...names) => {
    door[OWN] = 'down'
    for (const name of names) assert.ok(await outcome(all[name]) instanceof Unreachable, name)
    door[OWN] = 'open'
  }
  await poll()
  await down(...Object.keys(all))
  assert.equal(api.at(), OWN, 'each request missed once')
  for (const ask of Object.values(all)) await outcome(ask)
  await down(...Object.keys(all))
  assert.equal(api.at(), OWN, 'each was answered in between')
  await poll()
  await down('events')
  assert.equal(api.at(), PAIRED, 'an answered poll says nothing about the events')
  pass(WAIT)
  await poll()
  await down('events')
  pass(HOUR)
  await poll()
  assert.equal(api.at(), OWN)
  await down('events')
  assert.equal(api.at(), PAIRED, 'the poll of the hour clears nothing')
  pass(2 * WAIT)
  await poll()
  await down(...Object.keys(all))
  assert.equal(api.at(), OWN, 'the counts from before the move are gone')
})

test('an address that keeps failing is tried less and less often, at last once an hour, and a good hour starts the wait again', async t => {
  const { api, poll, door, pass } = await net(t, { backend: { holdMs: 1 } })
  const fail = async () => {
    door[OWN] = 'down'
    for (const _ of [1, 2]) await assert.rejects(poll(), Unreachable)
    door[OWN] = 'open'
    assert.equal(api.at(), PAIRED)
  }
  const waits = async ms => {
    pass(ms - 1)
    await poll()
    assert.equal(api.at(), PAIRED, `not before ${ms / 60_000} min`)
    pass(1)
    await poll()
    assert.equal(api.at(), OWN, `after ${ms / 60_000} min`)
  }
  await poll()
  for (const minutes of [2, 4, 8, 16, 32, 60, 60]) {
    await fail()
    await waits(minutes * 60_000)
  }
  pass(HOUR - 1)
  await poll()
  await fail()
  await waits(HOUR)
  for (const paired of ['open', 'down']) {
    door[PAIRED] = paired
    pass(HOUR)
    await poll()
    door[PAIRED] = 'open'
    await fail()
    await waits(WAIT)
    await fail()
    await waits(2 * WAIT)
  }
})

test('a gap in which neither address answers, as when the server is replaced, costs a computer two minutes at its own address', async t => {
  const { api, door, pass, backend, start, asked } = await net(t)
  start({ gapRetryMs: [50] })
  await eventually(() => api.at() === OWN, 'the move')
  door[OWN] = door[PAIRED] = 'broken'
  await eventually(() => api.at() === PAIRED, 'the way home')
  await sleep(500)
  door[OWN] = door[PAIRED] = 'open'
  const polls = asked('/poll').length
  await eventually(() => asked('/poll').length > polls + 1, 'polls at the paired address')
  assert.equal(api.at(), PAIRED)
  pass(WAIT)
  await eventually(() => api.at() === OWN, 'its own address again')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'after-1' })
  assert.equal((await backend.settled(run.id)).status, 'done')
})

test('one poll an hour goes to the paired address: it can call the computer home, and when it does not answer nothing changes', async t => {
  const { api, poll, door, asked, pass, backend, seen } = await net(t, { backend: { holdMs: 1 } })
  const polls = async () => { seen.length = 0; await poll(); return asked('/poll') }
  assert.deepEqual(await polls(), [PAIRED])
  pass(HOUR - 1)
  assert.deepEqual(await polls(), [OWN])
  pass(1)
  assert.deepEqual(await polls(), [PAIRED])
  assert.deepEqual(await polls(), [OWN])
  for (const fault of ['down', 'busy', 'shut']) {
    door[PAIRED] = fault
    pass(HOUR)
    assert.deepEqual(await polls(), [PAIRED, OWN], fault)
    assert.deepEqual(await polls(), [OWN], fault)
    assert.equal(api.at(), OWN)
  }
  door[PAIRED] = 'open'
  pass(HOUR)
  const left = new AbortController()
  left.abort(new Error('leaving'))
  await assert.rejects(api.poll({ agents: [], running: [] }, left.signal), /leaving/)
  assert.deepEqual(await polls(), [PAIRED], 'a poll that was left does not count as the one of this hour')
  backend.behave({ runnerAddress: undefined })
  pass(HOUR)
  assert.deepEqual(await polls(), [PAIRED])
  assert.equal(api.at(), PAIRED)
  backend.behave({ runnerAddress: OWN })
  await poll()
  assert.equal(api.at(), OWN, 'called back at once')
  door[PAIRED] = 'gone'
  pass(HOUR)
  await assert.rejects(poll(), Revoked)
})

test('a report the own address finds too large goes to the paired one at once, and the log says so', async t => {
  const { api, poll, door, lines } = await net(t, { backend: { holdMs: 1 } })
  await poll()
  door[OWN] = 'large'
  assert.deepEqual((await poll()).commands, [])
  assert.equal(api.at(), PAIRED)
  assert.match(lines.at(-1), /runner\.legan\.test takes no request of this size, so this computer talks to https:\/\/legan\.test again/)
})

test('a request that both addresses find too large is refused, and the computer stays where it is', async t => {
  const { api, poll, door, asked } = await net(t, { backend: { holdMs: 1 } })
  await poll()
  door[OWN] = door[PAIRED] = 'large'
  for (let i = 0; i < 3; i++) {
    const error = await outcome(() => api.hub.usage({}))
    assert.ok(error instanceof Refused)
    assert.deepEqual([error.status, error.code], [413, 'too_large'])
  }
  assert.deepEqual(asked('/hub/usage'), [OWN, PAIRED, OWN, PAIRED, OWN, PAIRED])
  assert.equal(api.at(), OWN)
})

test('events that are too many for one request are refused at the own address alone, and the computer stays there', async t => {
  const ctx = await net(t, { backend: { holdMs: 1 } })
  await ctx.poll()
  ctx.door[OWN] = 'long'
  for (let i = 0; i < 3; i++) {
    const error = await outcome(requests(ctx).events)
    assert.ok(error instanceof Refused)
    assert.deepEqual([error.status, error.code], [413, 'events_too_large'])
  }
  assert.deepEqual(ctx.asked('/events'), [OWN, OWN, OWN])
  assert.equal(ctx.api.at(), OWN)
  ctx.door[OWN] = 'open'
  await ctx.poll()
  assert.equal(ctx.asked('/poll').at(-1), OWN)
})

test('an own address that holds the signs of life back is left after two polls', async t => {
  const { api, poll, backend } = await net(t, { backend: { beatMs: 100, holdMs: 200, joins: false } })
  await poll()
  assert.equal(api.at(), OWN)
  await poll()
  backend.pollModes.push('silent', 'silent')
  const began = performance.now()
  await assert.rejects(poll(), /runner\.legan\.test went quiet/)
  await assert.rejects(poll(), /went quiet/)
  assert.ok(performance.now() - began < 10_000)
  assert.equal(api.at(), PAIRED)
})

const kept = (backend, run) => {
  const events = backend.events(run.id)
  assert.deepEqual(events.map(one => one.seq), events.map((_, i) => i + 1), 'no event is missing')
  return events
}

async function building(t, options) {
  const ctx = await net(t, options)
  const { backend, api, start } = ctx
  const fileId = backend.addFile('brief.txt', 'the brief')
  const { lines, ended } = start()
  await eventually(() => api.at() === OWN, 'the move')
  const run = backend.queueRun({ prompt: '[linger]', folder: 'moved-1', inputs: [backend.input(fileId, 'in/brief.txt')] })
  await backend.until(() => types(backend.events(run.id)).includes('started'), 30000, 'started')
  const release = () => writeFileSync(join(ctx.home.tasks, 'moved-1/.release'), '')
  return { ...ctx, run, lines, ended, release }
}

test('a build that is running when the own address is switched off loses nothing and ends as it should, back at the paired address', async t => {
  const { api, backend, door, run, release, went } = await building(t)
  door[OWN] = 'shut'
  await eventually(() => api.at() === PAIRED, 'the way home')
  release()
  const { status, uploads, refused } = await backend.settled(run.id)
  assert.deepEqual([status, refused], ['done', 0])
  assert.ok(uploads.length > 0)
  kept(backend, run)
  assert.ok(went(`/runs/${run.id}/`, PAIRED))
})

test('the same when it is switched off at the moment of the last events and the result', async t => {
  const { api, backend, door, run, release } = await building(t, { heartbeatMs: 60_000 })
  release()
  door[OWN] = 'shut'
  const { status, uploads } = await backend.settled(run.id)
  assert.equal(status, 'done')
  assert.ok(uploads.length > 0)
  kept(backend, run)
  assert.equal(api.at(), PAIRED)
})

test('a build whose events get no answer while polls do keeps its lease at the paired address and ends once', async t => {
  const { api, backend, run, release, silent, went } = await building(t, { heartbeatMs: 500, backend: { holdMs: 300, leaseMs: 25_000 } })
  silent.push(/\/events$/)
  release()
  const { status, uploads, refused } = await backend.settled(run.id, 40_000)
  assert.deepEqual([status, refused], ['done', 0])
  assert.ok(uploads.length > 0)
  assert.equal(kept(backend, run).filter(one => one.type === 'done').length, 1)
  assert.equal(api.at(), PAIRED)
  assert.ok(went(`/runs/${run.id}/events`, PAIRED))
})

test('new work arrives at the paired address when polls get no answer, also while the events of a build do', async t => {
  const { api, backend, run, release, silent, asked } = await building(t, { heartbeatMs: 200, backend: { beatMs: 100, holdMs: 300 } })
  silent.push(/\/poll$/)
  await sleep(500)
  assert.equal(api.at(), OWN)
  const next = backend.queueRun({ prompt: 'write a note', folder: 'after-silence' })
  assert.equal((await backend.settled(next.id)).status, 'done')
  assert.equal(api.at(), PAIRED)
  assert.equal(asked('/poll').at(-1), PAIRED)
  release()
  assert.equal((await backend.settled(run.id)).status, 'done')
  for (const one of [run, next]) kept(backend, one)
})

for (const how of ['cut', 'stalled']) test(`a file whose download is ${how} twice at the own address comes from the paired one, and the build gets it`, async t => {
  const { api, backend, files, asked, start, home } = await net(t)
  const limit = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', ms => limit(ms === 300_000 && files.how === 'stalled' && api.at() === OWN ? 300 : ms))
  const fileId = backend.addFile('brief.txt', 'the brief')
  start()
  await eventually(() => api.at() === OWN, 'the move')
  files.how = how
  const run = backend.queueRun({ prompt: 'write a note', folder: 'files-1', inputs: [backend.input(fileId, 'in/brief.txt')] })
  assert.equal((await backend.settled(run.id)).status, 'done')
  assert.deepEqual(asked('/inputs/'), [OWN, OWN, PAIRED])
  assert.equal(readFileSync(join(home.tasks, 'files-1/in/brief.txt'), 'utf8'), 'the brief')
  assert.equal(api.at(), PAIRED)
  kept(backend, run)
})

test('a download counts as answered once it is whole, and one that its own build stops counts as nothing', async t => {
  const { api, poll, backend, files } = await net(t, { backend: { holdMs: 1 } })
  await poll()
  const fileId = backend.addFile('brief.txt', 'the brief')
  const run = backend.queueRun({ prompt: 'x', folder: 'files-2', inputs: [backend.input(fileId, 'in/brief.txt')] })
  await poll()
  const get = async (how, signal) => {
    files.how = how
    let text = ''
    for await (const chunk of await api.input(run.id, fileId, signal)) text += Buffer.from(chunk)
    return text
  }
  for (const _ of [1, 2, 3]) {
    const own = new AbortController()
    setTimeout(() => own.abort(new Error('leaving')), 50)
    await assert.rejects(get('stalled', own.signal), /leaving/)
    assert.equal(api.at(), OWN)
  }
  await assert.rejects(get('cut'), /was cut off/)
  assert.equal(await get('whole'), 'the brief')
  await assert.rejects(get('cut'), /was cut off/)
  assert.equal(api.at(), OWN, 'a whole one in between')
  await assert.rejects(get('cut'), /was cut off/)
  assert.equal(api.at(), PAIRED)
})

test('while nobody can say what the "not found" means a build goes on, and it ends when the computer was removed', async t => {
  for (const paired of ['down', 'busy']) {
    const { api, backend, door, run, release, lines } = await building(t)
    door[PAIRED] = paired
    door[OWN] = 'shut'
    await sleep(1200)
    assert.equal(backend.runs.get(run.id).status, 'running')
    assert.equal(api.at(), OWN)
    assert.ok(!lines.some(line => /Giving the run up|no longer/.test(line)), lines.join('\n'))
    release()
    await sleep(600)
    door[PAIRED] = 'open'
    assert.equal((await backend.settled(run.id)).status, 'done')
    kept(backend, run)
    t.mock.restoreAll()
  }
  const { backend, door, ended, lines } = await building(t)
  backend.revoke()
  door[OWN] = 'shut'
  await ended
  assert.ok(lines.some(line => /no longer|removed/.test(line)), lines.join('\n'))
})

test('an answer lost during a move, in either direction, doubles nothing and loses nothing', async t => {
  const { api, backend, door, run, release, lose, asked, pass } = await building(t)
  lose.push(/\/poll$|\/events$/, /\/poll$|\/events$/, /\/poll$|\/events$/, /\/poll$|\/events$/)
  await eventually(() => api.at() === PAIRED, 'home after two lost answers')
  lose.push(/\/events$/)
  pass(HOUR)
  await eventually(() => api.at() === OWN, 'out again')
  lose.push(/\/artifacts$/, /\/events$/)
  release()
  const { status, uploads } = await backend.settled(run.id)
  assert.equal(status, 'done')
  assert.equal(new Set(uploads.map(one => one.fileId)).size, new Set(uploads.map(one => one.path)).size, 'one file for each path')
  kept(backend, run)
  assert.deepEqual([...new Set(asked(`/runs/${run.id}/events`))].toSorted(), [PAIRED, OWN].toSorted())
  assert.equal(door[OWN], 'open')
})

test('an answer at the own address that Legan did not sign counts as none, for every request', async t => {
  for (const door of ['hollow', 'usurped', 'moved']) {
    const ctx = await net(t, { backend: { holdMs: 1 } })
    await ctx.poll()
    ctx.door[OWN] = door
    for (const [name, ask] of Object.entries(requests(ctx))) {
      if (ctx.api.at() !== OWN) {
        ctx.pass(2 * HOUR)
        await ctx.poll()
      }
      assert.ok(await outcome(ask) instanceof Unreachable, `${name}, ${door}`)
    }
    t.mock.restoreAll()
  }
})

for (const door of ['hollow', 'usurped', 'moved']) test(`a server other than Legan at the own address decides nothing: ${door}`, async t => {
  const ctx = await building(t)
  ctx.door[OWN] = door
  ctx.release()
  const { status, uploads, refused } = await ctx.backend.settled(ctx.run.id)
  assert.deepEqual([status, refused], ['done', 0])
  assert.ok(uploads.length > 0)
  kept(ctx.backend, ctx.run)
  assert.equal(ctx.api.at(), PAIRED)
  assert.ok(ctx.seen.every(one => (one.at === PAIRED || one.at === OWN) && one.redirect === 'manual'))
})

test('a stop that is sent during a move arrives', async t => {
  const { api, backend, door, run } = await building(t)
  door[OWN] = 'shut'
  backend.askStop(run.id)
  assert.equal((await backend.settled(run.id)).status, 'stopped')
  kept(backend, run)
  await eventually(() => api.at() === PAIRED, 'the way home')
})

test('a lent build goes on through a move and through a "not found" nobody can explain, and ends when the computer was removed', async t => {
  const { api, poll, door, went, backend } = await net(t, { backend: { holdMs: 1 } })
  await poll()
  const ends = []
  const stop = keepAsking({ api, session: 's', lent: true, beatMs: 20, unheardMs: 60_000, onEnd: failure => ends.push(failure) })
  t.after(stop)
  const beats = () => backend.grants.asked.length
  const more = async label => { const from = beats(); await eventually(() => beats() > from + 2, label) }
  await more('beats at the own address')
  assert.equal(api.at(), OWN)
  door[OWN] = 'shut'
  door[PAIRED] = 'busy'
  await sleep(200)
  assert.deepEqual([ends, api.at()], [[], OWN])
  door[PAIRED] = 'open'
  await more('beats at the paired address')
  assert.equal(api.at(), PAIRED)
  assert.ok(went('/grants/beat', OWN) && went('/grants/beat', PAIRED))
  door[PAIRED] = 'gone'
  await eventually(() => ends.length, 'the end')
  assert.equal(ends[0].reason, 'machine_revoked')
})

test('a build on a lent account whose beats get no answer goes on at the paired address and ends once', async t => {
  const { api, poll, silent, asked, backend } = await net(t, { backend: { holdMs: 300 } })
  await poll()
  silent.push(/\/grants\/beat$/)
  const done = Promise.withResolvers()
  let builds = 0
  const build = proxiedAgent({
    api, proxy: { address: null, grant: 'g' }, signedIn: async () => [], times: { ...TIMES, beatMs: 100, unheardMs: 40_000 },
    runLocal: async ({ signal }) => {
      builds++
      signal.addEventListener('abort', () => done.reject(signal.reason), { once: true })
      return done.promise
    },
  })({ prompt: 'go' })
  build.catch(() => {})
  const beats = () => backend.grants.asked.filter(({ step }) => step === 'beat').length
  const until = performance.now() + 50_000
  while (beats() < 3 && performance.now() < until) await poll()
  assert.equal(api.at(), PAIRED)
  assert.deepEqual([...new Set(asked('/grants/beat'))], [OWN, PAIRED])
  done.resolve({ code: 0 })
  assert.deepEqual([await build, builds], [{ code: 0 }, 1])
  await eventually(() => backend.grants.asked.some(({ step }) => step === 'finish'), 'the end to be told')
  assert.equal(backend.grants.asked.filter(({ step }) => step === 'finish').length, 1)
})
