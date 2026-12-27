import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, closeSync, constants, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { legan } from '../home.mjs'
import { recordOf } from '../hub-service.mjs'
import { hubStore } from '../hub-store.mjs'
import { createUsage, readTotals, usedOf } from '../hub-usage.mjs'
import { eventually, sleep } from './harness.mjs'
import { ask, begin, bytesOf, standInProvider } from './hub-provider.mjs'

const HUB = fileURLToPath(new URL('./hub-process.mjs', import.meta.url))
const DAY = '2026-12-24'
const NOON = `${DAY}T12:00:00`
const LINUX = { skip: process.platform !== 'linux' && 'only Linux has a device that is always full' }
const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }
const PROMPT = JSON.stringify({ model: 'm-asked', stream: true, messages: [{ role: 'user', content: 'planted words '.repeat(40) }] })
const event = ({ type, ...more }) => `event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`
const FIRST = event({ type: 'message_start', message: { model: 'm-answered', usage: { input_tokens: 12, output_tokens: 1 } } }) + event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'One moment. ' } })
const LAST = event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } }) + event({ type: 'message_stop' })
const names = { caller: 'c1', account: 'a1', kind: null }
const COUNTED = { ...names, model: 'm-answered', fresh: 12, cached: 0, written: 0, output: 3, requests: 1, notCounted: 0 }
const NOT_COUNTED = { ...names, model: 'm-asked', fresh: 0, cached: 0, written: 0, output: 0, requests: 1, notCounted: 1 }

async function world(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-kept-'))
  const home = legan(join(dir, 'home'))
  const children = []
  const lines = []
  const open = []
  const provider = await standInProvider(t, (_, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' }).write(FIRST)
    open.push(() => res.end(LAST))
  })
  t.after(async () => {
    for (const child of children) await kill(child)
    rmSync(dir, { recursive: true, force: true })
  })

  async function kill(child) {
    if (child.exitCode !== null || child.signalCode) return
    child.kill('SIGKILL')
    await once(child, 'exit')
  }

  function start(more = {}) {
    const child = fork(HUB, [JSON.stringify({ home: home.home, address: provider.address, at: NOON, ...options, ...more })])
    children.push(child)
    const { promise, resolve: ready, reject: failed } = Promise.withResolvers()
    child.once('exit', (code, signal) => failed(new Error(`The hub ended before it named its port: ${signal ?? `exit ${code}`}.`)))
    child.on('message', ({ port, line }) => line ? lines.push(line) : ready({
      port,
      kill: () => kill(child),
      close: () => { child.send('close'); return once(child, 'exit') },
      async answering() {
        const { req, answered } = begin(port, { headers: { 'anthropic-version': '2023-06-01' } })
        req.end(PROMPT)
        const res = await answered
        await once(res, 'readable')
        return { end: bytesOf(res).then(() => 'whole', () => 'cut') }
      },
    }))
    return promise
  }

  const folder = join(home.home, 'hub', 'usage', 'records')
  const file = (day = DAY) => join(folder, `${day}.jsonl`)
  return {
    home, provider, folder, file, lines, start,
    end: () => open.shift()(),
    rows: day => existsSync(file(day)) ? readFileSync(file(day), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [],
    totals: async () => (await readTotals(home))?.days ?? {},
    used: limit => usedOf(home, { guest: 'c1', limit }, { now: new Date(NOON) }),
  }
}

const begun = rows => rows.filter(row => 'begun' in row)
const written = w => eventually(() => begun(w.rows()).length)

test('an answer that was running when the hub was killed is one request that isn’t counted, however often the hub is killed', POSIX, async t => {
  const w = await world(t)
  const hub = await w.start()
  const answer = await hub.answering()
  await sleep(300)
  await hub.kill()
  assert.equal(await answer.end, 'cut')
  for (let times = 0; times < 3; times++) {
    await (await w.start()).kill()
    assert.deepEqual(await w.totals(), { [DAY]: [NOT_COUNTED] })
  }
})

test('a finished answer is on disk at once, before the totals are saved', POSIX, async t => {
  const w = await world(t, { usage: { saveMs: 60_000 } })
  const hub = await w.start()
  const answer = await hub.answering()
  w.end()
  assert.equal(await answer.end, 'whole')
  await sleep(300)
  await hub.kill()
  await (await w.start()).kill()
  assert.deepEqual(await w.totals(), { [DAY]: [COUNTED] })
})

test('an answer that ends keeps its count and one request, whether or not its beginning was written', POSIX, async t => {
  const w = await world(t)
  const hub = await w.start()
  const long = await hub.answering()
  await written(w)
  w.end()
  await long.end
  w.provider.answer = (_, res) => res.end(FIRST + LAST)
  await ask(hub.port, { headers: { 'anthropic-version': '2023-06-01' }, body: PROMPT })
  await hub.close()
  const twice = { [DAY]: [{ ...COUNTED, fresh: 24, output: 6, requests: 2 }] }
  assert.deepEqual(await w.totals(), twice)
  await (await w.start()).kill()
  assert.deepEqual(await w.totals(), twice)
})

test('for a person with a limit of tokens, an answer that was lost counts with an estimate, also in what they are shown', POSIX, async t => {
  const limit = { tokens: { max: 100, per: 'day' }, requests: null }
  const w = await world(t, { limit })
  const hub = await w.start()
  const answer = await hub.answering()
  await sleep(300)
  assert.equal((await w.used(limit)).tokens, 0)
  await hub.kill()
  await answer.end
  const next = await w.start()
  const { tokens, reached } = await w.used(limit)
  assert.ok(tokens > 100 && tokens < 200, `${tokens}`)
  assert.equal(reached, true)
  const refused = await ask(next.port, { headers: { 'anthropic-version': '2023-06-01' }, body: PROMPT })
  assert.equal(refused.status, 429)
  await next.kill()
  await (await w.start()).kill()
  assert.equal((await w.used(limit)).tokens, tokens)
  assert.deepEqual(await w.totals(), { [DAY]: [NOT_COUNTED] })
})

test('the hub that takes over leaves the open answers of the one before it alone', POSIX, async t => {
  const w = await world(t, { usage: { againMs: 50 } })
  const before = await w.start()
  const answer = await before.answering()
  await written(w)
  const after = await w.start()
  await sleep(400)
  assert.deepEqual(await w.totals(), {})
  w.end()
  assert.equal(await answer.end, 'whole')
  await before.close()
  await sleep(200)
  await after.close()
  await (await w.start()).kill()
  assert.deepEqual(await w.totals(), { [DAY]: [COUNTED] })
})

test('an answer of the hub before is counted as lost while the next one runs, once that hub has been killed', POSIX, async t => {
  const limit = { tokens: { max: 100, per: 'day' }, requests: null }
  const w = await world(t, { limit, usage: { againMs: 50 } })
  const before = await w.start()
  const answer = await before.answering()
  await written(w)
  const [after] = await Promise.all([w.start(), w.start()])
  await sleep(200)
  assert.deepEqual(await w.totals(), {})
  await before.kill()
  await answer.end
  await eventually(async () => (await w.totals())[DAY])
  await sleep(300)
  assert.equal((await ask(after.port, { headers: { 'anthropic-version': '2023-06-01' }, body: PROMPT })).status, 429)
  assert.deepEqual(await w.totals(), { [DAY]: [NOT_COUNTED] })
})

test('a hub that can’t learn when it started counts on, and the next one still knows whether it runs', POSIX, async t => {
  const w = await world(t, { usage: { saveMs: 20, againMs: 50 } })
  const before = await w.start({ unmarked: true })
  const whole = await before.answering()
  await written(w)
  w.end()
  assert.equal(await whole.end, 'whole')
  await eventually(async () => (await w.totals())[DAY])
  assert.deepEqual(await w.totals(), { [DAY]: [COUNTED] })
  const lost = await before.answering()
  await eventually(() => begun(w.rows()).length === 2)
  assert.deepEqual(Object.keys(begun(w.rows())[1].by), ['pid'])
  const after = await w.start({ unmarked: true })
  await sleep(300)
  assert.deepEqual(await w.totals(), { [DAY]: [COUNTED] })
  await before.kill()
  await lost.end
  await eventually(async () => (await w.totals())[DAY].length === 2)
  await after.kill()
  await (await w.start()).kill()
  assert.deepEqual(await w.totals(), { [DAY]: [COUNTED, NOT_COUNTED] })
  assert.deepEqual(w.lines.filter(line => line.includes('tokens are not counted')), [])
})

test('an answer that the hub before finishes during a hand-over counts once towards the limit: first its estimate, then its count', POSIX, async t => {
  const limit = { tokens: { max: 1e9, per: 'day' }, requests: null }
  const w = await world(t, { limit })
  const before = await w.start()
  const answer = await before.answering()
  await written(w)
  assert.equal((await w.used(limit)).tokens, 0)
  hubStore(w.home).setLive({ ...await recordOf(process.pid), address: null })
  const next = createUsage({ home: w.home, log: line => w.lines.push(line), now: () => new Date(NOON), saveMs: 20, againMs: 50 })
  await next.start()
  const inHub = () => next.spent(['c1'], { from: DAY, to: DAY })
  const shown = async () => (await w.used(limit)).tokens
  const [{ guess }] = begun(w.rows())
  assert.ok(guess > 15)
  assert.deepEqual([await inHub(), await shown()], [guess, guess])
  const seen = new Set()
  const look = async () => {
    for (const sum of [await inHub(), await shown()]) seen.add(sum)
    return seen.has(15)
  }
  w.end()
  assert.equal(await answer.end, 'whole')
  await eventually(look)
  next.add({ start: new Date(NOON), caller: 'c2', account: 'a1', model: 'm', kind: null, fresh: 1, cached: 0, written: 0, output: 0, counted: true, result: 'done' })
  await eventually(async () => await look() && await inHub() === 15)
  await before.close()
  for (let times = 0; times < 10; times++) {
    await look()
    await sleep(20)
  }
  assert.deepEqual([...seen].sort((a, b) => a - b), [15, guess])
  assert.deepEqual([await inHub(), await shown()], [15, 15])
  await next.close()
  assert.deepEqual((await w.totals())[DAY].filter(({ caller }) => caller === 'c1'), [COUNTED])
})

test('while nobody can tell whether the hub of an open answer runs, its estimate counts towards the limit, until its record comes or the day is deleted', POSIX, async t => {
  const limit = { tokens: { max: 100, per: 'day' }, requests: null }
  const w = await world(t, { limit })
  const line = more => `${JSON.stringify({ at: new Date(NOON).toISOString(), day: DAY, ...names, model: 'm-asked', ...more })}\n`
  mkdirSync(w.folder, { recursive: true })
  appendFileSync(join(w.folder, '..', 'ledger.json'), '{"ledger":"made-up-ledger"}')
  appendFileSync(w.file(), line({ begun: 'one', by: { pid: process.pid }, guess: 150 }))
  const asked = hub => ask(hub.port, { headers: { 'anthropic-version': '2023-06-01' }, body: PROMPT })
  for (let times = 0; times < 2; times++) {
    const hub = await w.start()
    assert.equal((await asked(hub)).status, 429)
    const { tokens, reached } = await w.used(limit)
    assert.deepEqual([tokens, reached], [150, true])
    assert.deepEqual(await w.totals(), {})
    await hub.kill()
  }
  appendFileSync(w.file(), line({ id: 'one', fresh: 12, cached: 0, written: 0, output: 3, counted: true, result: 'done' }))
  assert.equal((await w.used(limit)).tokens, 15)
  w.provider.answer = (_, res) => res.end(FIRST + LAST)
  const hub = await w.start()
  assert.equal((await asked(hub)).status, 200)
  await hub.kill()
  appendFileSync(w.file(), line({ begun: 'two', by: { pid: process.pid }, guess: 150 }))
  await (await w.start({ at: '2026-12-31T12:00:00' })).kill()
  assert.equal(existsSync(w.file()), false)
  assert.equal((await w.used(limit)).tokens, 0)
})

const openLine = (begun, by) => `${JSON.stringify({ begun, at: new Date(NOON).toISOString(), day: DAY, ...names, model: 'm-asked', by, guess: 150 })}\n`

test('the open answers of a killed hub count towards the limit in what the person is shown, also when the next hub gets its process number', POSIX, async t => {
  const w = await world(t)
  const limit = { tokens: { max: 100, per: 'day' }, requests: null }
  const me = await recordOf(process.pid)
  mkdirSync(w.folder, { recursive: true })
  hubStore(w.home).setLive({ ...me, address: null })
  appendFileSync(w.file(), openLine('own', me) + openLine('own, unmarked', { pid: me.pid }))
  assert.equal((await w.used(limit)).tokens, 0)
  appendFileSync(w.file(), openLine('killed', { pid: me.pid, started: 1, start: 'another start' }))
  assert.deepEqual(await w.used(limit).then(({ tokens, reached }) => [tokens, reached]), [150, true])
  appendFileSync(w.file(), openLine('killed, by its time alone', { pid: me.pid, started: 1 }))
  hubStore(w.home).setLive({ ...me, start: undefined, address: null })
  assert.equal((await w.used(limit)).tokens, 300)
})

test('a hub that can’t learn when it started counts the open answer of a killed hub with its process number as lost, and leaves its own alone', async t => {
  const w = await world(t)
  mkdirSync(w.folder, { recursive: true })
  appendFileSync(join(w.folder, '..', 'ledger.json'), '{"ledger":"made-up-ledger"}')
  appendFileSync(w.file(), openLine('killed', { pid: process.pid }))
  const usage = createUsage({ home: w.home, log: text => w.lines.push(text), now: () => new Date(NOON), saveMs: 5, againMs: 20, myRecord: async () => ({ pid: process.pid }) })
  await usage.start()
  assert.deepEqual(await w.totals(), { [DAY]: [NOT_COUNTED] })
  const id = usage.begin({ ...done('c1'), guess: 150 })
  await eventually(() => begun(w.rows()).length === 2)
  appendFileSync(w.file(), line(done('c2')))
  usage.add(done('c2'))
  await eventually(async () => (await requestsOf(w)).c2 === 2)
  await sleep(100)
  assert.deepEqual(w.rows().filter(({ result }) => result === 'lost').map(({ id }) => id), ['killed'])
  assert.equal(await usage.spent(['c1'], { from: DAY, to: DAY }), 150)
  usage.add(done('c1', { id }))
  await usage.close()
  assert.deepEqual(await requestsOf(w), { c1: 2, c2: 2 })
  assert.deepEqual(w.lines, [])
})

test('an answer over midnight belongs to the day it began', POSIX, async t => {
  const w = await world(t, { at: `${DAY}T23:59:50` })
  const hub = await w.start()
  const answer = await hub.answering()
  await sleep(300)
  await hub.kill()
  await answer.end
  await (await w.start({ at: '2026-12-25T00:01:00' })).kill()
  assert.deepEqual(await w.totals(), { [DAY]: [NOT_COUNTED] })
})

test('the line of an answer that began holds names and numbers only, and older runners skip it', POSIX, async t => {
  const w = await world(t, { limit: { tokens: { max: 1e9, per: 'day' }, requests: null } })
  const hub = await w.start()
  const answer = await hub.answering()
  await written(w)
  const [row, ...more] = w.rows()
  assert.deepEqual(more, [])
  assert.deepEqual(Object.keys(row).sort(), ['account', 'at', 'begun', 'by', 'caller', 'day', 'guess', 'kind', 'model'])
  assert.deepEqual([row.caller, row.account, row.model, row.kind, row.day], ['c1', 'a1', 'm-asked', null, DAY])
  assert.ok(Object.keys(row.by).every(key => ['pid', 'started', 'start'].includes(key)))
  assert.notEqual(typeof row.counted, 'boolean')
  assert.ok(!JSON.stringify(row).includes('planted'))
  await hub.kill()
  await answer.end
})

test('nothing counts twice when the hub is killed between two writes', POSIX, async t => {
  const w = await world(t)
  const gone = fork(HUB, ['{"home":"","address":""}'], { stdio: 'ignore', execArgv: ['--check'] })
  const { pid } = gone
  await once(gone, 'exit')
  const row = (begun, more) => ({ begun, at: new Date(NOON).toISOString(), day: DAY, ...names, model: 'm-asked', by: { pid, started: 1, start: null }, ...more })
  const ended = (id, more) => ({ id, at: new Date(NOON).toISOString(), day: DAY, ...names, model: 'm-answered', fresh: 12, cached: 0, written: 0, output: 3, counted: true, result: 'done', ...more })
  const lost = id => ended(id, { model: 'm-asked', fresh: 0, output: 0, counted: false, result: 'lost' })
  const all = [row('one'), ended('one'), row('two'), lost('two'), row('three'), lost('three'), lost('three'), row('four'), lost('four'), ended('four'), row('five')]
  mkdirSync(w.folder, { recursive: true })
  appendFileSync(join(w.folder, '..', 'ledger.json'), '{"ledger":"made-up-ledger"}')
  appendFileSync(w.file(), all.map(one => `${JSON.stringify(one)}\n`).join('') + JSON.stringify(row('torn')).slice(0, 60))
  const expected = { [DAY]: [COUNTED, { ...NOT_COUNTED, requests: 4, notCounted: 4 }] }
  for (let times = 0; times < 2; times++) {
    await (await w.start()).kill()
    assert.deepEqual(await w.totals(), expected)
    assert.equal((await w.used({ tokens: { max: 100, per: 'day' } })).tokens, 15)
  }
})

test('an answer that ends while the next hub starts keeps its count', POSIX, async t => {
  const w = await world(t)
  const hub = await w.start()
  const answer = await hub.answering()
  await written(w)
  const still = async () => {
    w.end()
    await answer.end
    await hub.close()
    return false
  }
  const next = createUsage({ home: w.home, log: line => w.lines.push(line), now: () => new Date(NOON), still })
  await next.start()
  await next.close()
  assert.deepEqual(await w.totals(), { [DAY]: [COUNTED] })
  assert.deepEqual(w.rows().filter(({ result }) => result === 'lost'), [])
})

test('a full disk stops the counting as before, and the answer still arrives whole', LINUX, async t => {
  const limit = { tokens: { max: 1e9, per: 'day' }, requests: null }
  const w = await world(t, { limit })
  const hub = await w.start()
  mkdirSync(w.folder, { recursive: true })
  symlinkSync('/dev/full', w.file())
  const answer = await hub.answering()
  w.end()
  assert.equal(await answer.end, 'whole')
  await eventually(() => w.lines.some(line => line.includes('ENOSPC')))
  assert.equal((await ask(hub.port, { headers: { 'anthropic-version': '2023-06-01' }, body: PROMPT })).status, 503)
  assert.equal(await w.used(limit), null)
  await hub.kill()
  rmSync(w.file())
  const next = await w.start()
  assert.equal((await w.used(limit)).tokens, 0)
  assert.equal(w.lines.filter(line => line.includes('ENOSPC')).length, 1)
  await next.kill()
})

test('an answer doesn’t wait for a disk that hangs', POSIX, async t => {
  const w = await world(t)
  const hub = await w.start()
  mkdirSync(w.folder, { recursive: true })
  execFileSync('mkfifo', [w.file()])
  for (let times = 0; times < 3; times++) {
    const answer = await hub.answering()
    w.end()
    assert.equal(await answer.end, 'whole')
  }
  await hub.kill()
})

test('two hubs that save at the same moment both stay in the totals', POSIX, async t => {
  const w = await world(t)
  let held = null
  const move = async (from, to) => {
    if (to.includes(DAY) && !held) await new Promise(ok => { held = ok })
    await rename(from, to)
  }
  const slow = createUsage({ home: w.home, log: line => w.lines.push(line), now: () => new Date(NOON), saveMs: 5, move })
  await slow.start()
  const quick = await w.start()
  slow.add({ start: new Date(NOON), caller: 'c2', account: 'a1', model: 'm', kind: null, fresh: 1, cached: 0, written: 0, output: 0, counted: true, result: 'done' })
  await eventually(() => held)
  const answer = await quick.answering()
  w.end()
  await answer.end
  await quick.close()
  assert.deepEqual((await w.totals())[DAY].map(({ caller }) => caller).sort(), ['c1', 'c2'])
  held()
  await slow.close()
  assert.deepEqual((await w.totals())[DAY].map(({ caller }) => caller).sort(), ['c1', 'c2'])
  assert.deepEqual(readdirSync(join(w.folder, '..', 'days')), [`${DAY}.json`])
})

const done = (caller, more = {}) => ({ start: new Date(NOON), caller, account: 'a1', model: 'm', kind: null, fresh: 1, cached: 0, written: 0, output: 0, counted: true, result: 'done', ...more })
const line = ({ start, ...row }) => `${JSON.stringify({ at: start.toISOString(), day: DAY, ...row })}\n`
const requestsOf = async w => Object.fromEntries(Object.entries(Object.groupBy((await w.totals())[DAY], ({ caller }) => caller)).map(([caller, all]) => [caller, all.reduce((sum, { requests }) => sum + requests, 0)]))
const ENOUGH = 40

async function besideAWriter(t) {
  const w = await world(t)
  const writes = { count: 0, rounds: 0, on: true, during: null }
  const move = async (from, to) => {
    if (to.includes(DAY) && writes.on) {
      await writes.during?.()
      if (++writes.rounds >= ENOUGH) writes.on = false
      appendFileSync(w.file(), line(done('c2')))
      writes.count++
    }
    await rename(from, to)
  }
  const usage = createUsage({ home: w.home, log: text => w.lines.push(text), now: () => new Date(NOON), saveMs: 5, move })
  await usage.start()
  return { w, writes, usage }
}

test('a hub closes after a few rounds beside a hub that never pauses, and the next start has every count', async t => {
  const { w, writes, usage } = await besideAWriter(t)
  usage.add(done('c1'))
  await eventually(() => writes.rounds)
  const before = writes.rounds
  await usage.close()
  const rounds = writes.rounds - before
  assert.ok(rounds < 10, `${rounds} rounds`)
  await sleep(50)
  assert.equal(writes.rounds, before + rounds)
  assert.deepEqual(await requestsOf(w), { c1: 1, ...(writes.count > 1 && { c2: writes.count - 1 }) })
  const next = createUsage({ home: w.home, log: text => w.lines.push(text), now: () => new Date(NOON) })
  await next.start()
  assert.deepEqual(await requestsOf(w), { c1: 1, c2: writes.count })
  assert.equal(await next.spent(['c1', 'c2'], { from: DAY, to: DAY }), 1 + writes.count)
  await next.close()
  assert.deepEqual(w.lines, [])
})

test('a hub beside one that never pauses tries a day again later, and has every count once there is a pause', async t => {
  const { w, writes, usage } = await besideAWriter(t)
  usage.add(done('c1'))
  await eventually(() => writes.rounds >= 7)
  writes.on = false
  await eventually(async () => (await requestsOf(w)).c2 === writes.count)
  assert.deepEqual(await requestsOf(w), { c1: 1, c2: writes.count })
  await usage.close()
})

test('a finished answer is on disk while the totals of the day are still being saved', async t => {
  const { w, writes, usage } = await besideAWriter(t)
  const seen = []
  writes.during = async () => {
    if (seen.length === 3) return
    const model = `during-${seen.length}`
    usage.add(done('c1', { model }))
    seen.push(await eventually(() => w.rows().some(row => row.model === model)).then(() => true, () => false))
  }
  usage.add(done('c1'))
  await eventually(() => seen.length === 3)
  writes.on = false
  await usage.close()
  assert.deepEqual(seen, [true, true, true])
  assert.deepEqual(await requestsOf(w), { c1: 4, c2: writes.count })
})

test('an answer that ends in the middle of a save is in the totals of the next one', async t => {
  const w = await world(t)
  let times = 0
  const move = async (from, to) => {
    if (to.includes(DAY) && ++times === 1) {
      usage.add(done('c1'))
      await eventually(() => w.rows().length === 2)
    }
    await rename(from, to)
  }
  const usage = createUsage({ home: w.home, log: text => w.lines.push(text), now: () => new Date(NOON), saveMs: 5, move })
  await usage.start()
  usage.add(done('c1'))
  await eventually(() => times)
  await usage.close()
  assert.deepEqual(await requestsOf(w), { c1: 2 })
})

test('answers that end while a long day is read are counted once, in the totals and towards the limit', async t => {
  const w = await world(t)
  mkdirSync(w.folder, { recursive: true })
  appendFileSync(join(w.folder, '..', 'ledger.json'), '{"ledger":"made-up-ledger"}')
  const long = 5000
  appendFileSync(w.file(), line(done('c1')).repeat(long))
  let rounds = 0
  const move = async (from, to) => {
    if (to.includes(DAY)) rounds++
    await rename(from, to)
  }
  const usage = createUsage({ home: w.home, log: text => w.lines.push(text), now: () => new Date(NOON), saveMs: 1, move })
  const span = { from: DAY, to: DAY }
  let added = 0
  let others = 0
  const start = { rounds: 0 }
  const add = () => {
    usage.add(done('c1', added % 2 ? { id: usage.begin({ ...done('c1'), guess: 0 }) } : {}))
    added++
  }
  const started = usage.start().finally(() => { start.rounds = rounds })
  while (!start.rounds) {
    add()
    await new Promise(setImmediate)
  }
  await started
  assert.equal(start.rounds, 1)
  assert.equal(await usage.spent(['c1'], span), long + added)
  for (let turn = 0; turn < 300; turn++) {
    add()
    if (turn % 10 === 0) {
      appendFileSync(w.file(), line(done('c2')))
      others++
    }
    const now = added
    assert.equal(await usage.spent(['c1'], span), long + now)
    if (turn % 3 === 0) await sleep(1)
  }
  await usage.close()
  assert.deepEqual(await requestsOf(w), { c1: long + added, c2: others })
  assert.deepEqual(w.lines, [])
})

async function unwritable(t) {
  const w = await world(t)
  const usage = createUsage({ home: w.home, log: text => w.lines.push(text), now: () => new Date(NOON), myRecord: async () => ({ pid: process.pid }) })
  await usage.start()
  mkdirSync(w.file(), { recursive: true })
  return { w, usage, mark: join(w.folder, '..', 'stopped') }
}

test('a hub that couldn’t count an answer has said so on the disk when it is closed', async t => {
  for (let times = 0; times < 60; times++) {
    const { w, usage, mark } = await unwritable(t)
    usage.add(done('c1'))
    for (let turn = 0; turn < times % 6; turn++) await new Promise(setImmediate)
    await usage.close()
    assert.ok(existsSync(mark), `close ${times}`)
    assert.equal(w.lines.length, 1)
    assert.equal(await w.used({ tokens: { max: 100, per: 'day' } }), null)
  }
})

test('a hub closes in a short time when it can’t write that it stopped counting', POSIX, async t => {
  const { usage, mark } = await unwritable(t)
  execFileSync('mkfifo', [mark])
  usage.add(done('c1'))
  const ended = await Promise.race([usage.close().then(() => true), sleep(10_000).then(() => false)])
  closeSync(openSync(mark, constants.O_RDONLY | constants.O_NONBLOCK))
  assert.equal(ended, true)
})
