import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIMIT_CAP_MS, conditionalReader, delayAfter, limitGuard, limitOf, pacer, splitResponse } from './poll.mjs'

const MINUTE = 60000

function follow(ends, plan) {
  let at = 0
  let reads = 1
  while (at < ends && reads < 1000) {
    const step = delayAfter(at, plan)
    assert.ok(step > 0, `a pause of ${step} ms`)
    at += step
    reads += 1
  }
  return { reads, late: at - ends }
}

const perHour = (ends, plan) => follow(ends, plan).reads * (60 * MINUTE) / ends

test('a run with a usual time is read a few times before it, then every 30 seconds, and its end is seen within half a minute', () => {
  const seen = follow(9 * MINUTE, { usual: 9 * MINUTE })
  assert.ok(seen.reads <= 6, `${seen.reads} reads`)
  assert.ok(seen.late <= 30000, `${seen.late} ms late`)
})

test('a run that ends early or overstays its usual time is still seen within a minute of its end, and an overstay slows to a read a minute', () => {
  for (const ends of [1.5, 4, 8.5, 9.5, 12, 30]) {
    const seen = follow(ends * MINUTE, { usual: 9 * MINUTE })
    assert.ok(seen.late <= 3 * MINUTE, `${ends} min: ${seen.late} ms late`)
    if (ends >= 8.5) assert.ok(seen.late <= MINUTE, `${ends} min: ${seen.late} ms late`)
  }
  assert.equal(delayAfter(30 * MINUTE, { usual: 9 * MINUTE }), MINUTE)
})

test('a run with no usual time is read every 30 seconds at first, slows to once a minute, and its end is seen within a minute', () => {
  const seen = follow(9 * MINUTE, {})
  assert.ok(seen.reads <= 15, `${seen.reads} reads`)
  assert.ok(seen.late <= MINUTE, `${seen.late} ms late`)
  assert.equal(delayAfter(0, {}), 30000)
  assert.equal(delayAfter(20 * MINUTE, {}), MINUTE)
})

test('thirty nine-minute runs with a usual time and three landings stay under 1,500 reads an hour', () => {
  const runs = 30 * perHour(9 * MINUTE, { usual: 9 * MINUTE })
  const landings = 3 * perHour(10 * MINUTE, {})
  assert.ok(runs + landings <= 1500, `${Math.round(runs)} + ${Math.round(landings)} reads an hour`)
})

test('a fixed pace, as locate uses to find a run it just started, never slows past its own cap', () => {
  assert.equal(delayAfter(0, { near: 3000, late: 15000 }), 3000)
  assert.equal(delayAfter(10 * MINUTE, { near: 3000, late: 15000 }), 15000)
  assert.equal(delayAfter(10 * MINUTE, { near: 20000, late: 20000 }), 20000)
})

test('a poll knob in the environment is a fixed interval, and without one the pacer follows the plan from when the run started', async () => {
  const slept = []
  const pause = async ms => { slept.push(ms) }
  await pacer({ knob: '7000', usual: 9 * MINUTE, pause })()
  await pacer({ usual: 9 * MINUTE, since: 1000, clock: () => 1000, pause })()
  await pacer({ since: 1000, clock: () => 4 * MINUTE + 1000, pause })()
  await pacer({ knob: '', since: 1000, clock: () => 1000, pause })()
  assert.deepEqual(slept, [7000, 162000, MINUTE, 30000])
})

test('a conditional read sends the last ETag and answers a 304 with the body it already has', async () => {
  const sent = []
  const answers = [
    { ok: true, stdout: 'HTTP/2.0 200 OK\r\nEtag: W/"one"\r\n\r\n{"status":"queued"}', stderr: '' },
    { ok: false, stdout: 'HTTP/2.0 304 Not Modified\r\nEtag: W/"one"\r\n\r\n', stderr: 'gh: HTTP 304' },
    { ok: true, stdout: 'HTTP/2.0 200 OK\r\nEtag: W/"two"\r\n\r\n{"status":"completed"}', stderr: '' },
    { ok: false, stdout: 'HTTP/2.0 404 Not Found\r\n\r\n{"message":"Not Found"}', stderr: 'gh: Not Found (HTTP 404)' },
  ]
  const read = conditionalReader(async (...args) => { sent.push(args); return answers.shift() })
  assert.deepEqual(await read('runs/1'), { ok: true, stdout: '{"status":"queued"}', stderr: '', counted: true })
  assert.deepEqual(await read('runs/1'), { ok: true, stdout: '{"status":"queued"}', stderr: '', counted: false })
  assert.equal((await read('runs/1')).stdout, '{"status":"completed"}')
  assert.equal((await read('runs/1')).ok, false)
  assert.deepEqual(sent.map(a => a.join(' ')), ['runs/1 -i', 'runs/1 -i -H If-None-Match: W/"one"', 'runs/1 -i -H If-None-Match: W/"one"', 'runs/1 -i -H If-None-Match: W/"two"'])
  assert.deepEqual(splitResponse('{"plain":true}'), { status: 0, etag: null, body: '{"plain":true}' })
})

const RESET = Date.parse('2026-12-21T02:59:54Z')
const limited = (status, headers) => ({ ok: false, stdout: `HTTP/2.0 ${status}\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n{"message":"API rate limit exceeded"}`, stderr: `gh: API rate limit exceeded (HTTP ${status})` })

test('a 403 or 429 with no requests left, or a retry-after, is the limit with its end; a limit message alone is the limit with no end; anything else is not', () => {
  const now = Date.parse('2026-12-21T02:43:00Z')
  assert.deepEqual(limitOf(limited(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': RESET / 1000 }), now), { until: RESET })
  assert.deepEqual(limitOf(limited(429, { 'Retry-After': '30' }), now), { until: now + 30000 })
  assert.deepEqual(limitOf({ ok: false, stdout: '', stderr: 'GraphQL: API rate limit exceeded for user ID 1.' }, now), { until: null })
  assert.deepEqual(limitOf({ ok: false, stdout: '', stderr: 'gh: You have exceeded a secondary rate limit. (HTTP 403)' }, now), { until: null })
  assert.equal(limitOf({ ok: false, stdout: 'HTTP/2.0 403 Forbidden\r\n\r\n{}', stderr: 'gh: Resource not accessible by integration (HTTP 403)' }, now), null)
  assert.equal(limitOf({ ok: false, stdout: '', stderr: 'gh: Not Found (HTTP 404)' }, now), null)
  assert.equal(limitOf({ ok: true, stdout: '', stderr: 'rate limit' }, now), null)
})

function guarded(answers, { now = RESET - 10 * MINUTE } = {}) {
  let at = now
  const said = []
  const slept = []
  let calls = 0
  const guard = limitGuard({
    say: line => said.push(line),
    stop: line => { throw new Error(line) },
    clock: () => at,
    pause: async ms => { slept.push(ms); at += ms },
    jitter: () => 1000,
  })
  const call = () => { calls += 1; return answers.shift() }
  return { guard, call, said, slept, calls: () => calls }
}

test('a read that meets the limit says once until when, sleeps to the reset plus a little jitter, and reads again', async () => {
  const g = guarded([limited(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': RESET / 1000 }), { ok: true, stdout: '{}', stderr: '' }])
  assert.deepEqual(await g.guard.again(g.call), { ok: true, stdout: '{}', stderr: '' })
  assert.deepEqual(g.said, ["GitHub's API limit is reached. Waiting until 02:59:54Z."])
  assert.deepEqual(g.slept, [10 * MINUTE + 1000])
  assert.equal(g.calls(), 2)
})

test('with no reset time it waits 10 seconds, then twice as long each time up to 2 minutes, never in a tight loop', async () => {
  const blind = { ok: false, stdout: '', stderr: 'GraphQL: API rate limit exceeded for user ID 1.' }
  const g = guarded([blind, blind, blind, blind, blind, blind, { ok: true, stdout: '', stderr: '' }])
  await g.guard.again(g.call)
  assert.deepEqual(g.slept, [11000, 21000, 41000, 81000, 121000, 121000])
  assert.equal(g.said.length, 6)
  assert.match(g.said[0], /^GitHub's API limit is reached, and GitHub gave no reset time\. Trying again at \d\d:\d\d:\d\dZ\.$/)
})

test('a limit that lasts past 65 minutes stops with a clear line instead of waiting on', async () => {
  const far = guarded([limited(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': (RESET + LIMIT_CAP_MS) / 1000 })], { now: RESET })
  await assert.rejects(far.guard.again(far.call), /^Error: GitHub's API limit is reached until 04:04:54Z, past the 65 min this command waits for it\. Stopped\. Run the command again once the limit resets\.$/)
  assert.deepEqual(far.slept, [])
  const blind = { ok: false, stdout: '', stderr: 'API rate limit exceeded' }
  const long = guarded(Array.from({ length: 60 }, () => blind))
  await assert.rejects(long.guard.again(long.call), /GitHub's API limit is still reached after \d+ min of waiting in this command, and the next wait would pass 65 min\. Stopped\./)
  assert.ok(long.slept.reduce((a, b) => a + b, 0) <= LIMIT_CAP_MS)
})

test('a write that meets the limit waits it out once and hands back the refusal without sending the write again', async () => {
  const g = guarded([limited(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': RESET / 1000 }), { ok: true, stdout: '', stderr: '' }])
  const r = await g.guard.once(g.call)
  assert.equal(r.limited, true)
  assert.equal(r.ok, false)
  assert.equal(g.calls(), 1)
  assert.deepEqual(g.slept, [10 * MINUTE + 1000])
})

test('the wait budget is one for the whole command: reads that succeed in between do not reset it', async () => {
  const at = { now: RESET }
  const ahead = minutes => limited(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': (at.now + minutes * MINUTE) / 1000 })
  const said = []
  const guard = limitGuard({ say: line => said.push(line), stop: line => { throw new Error(line) }, clock: () => at.now, pause: async ms => { at.now += ms }, jitter: () => 0 })
  const ok = { ok: true, stdout: '', stderr: '' }
  for (let round = 0; round < 2; round++) {
    const answers = [ahead(30), ok]
    assert.equal((await guard.once(() => answers.shift())).limited, true)
    assert.deepEqual(await guard.again(() => answers.shift()), ok)
  }
  const answers = [ahead(30)]
  await assert.rejects(guard.once(() => answers.shift()), /still reached after 60 min of waiting in this command, and the next wait would pass 65 min\. Stopped\./)
  assert.equal(guard.waits(), 2)
})

test('limit headers are read only when they hold sane values: a date retry-after counts, a huge or broken one is no reset time, and nothing throws', () => {
  const now = Date.parse('2026-12-21T02:43:00Z')
  assert.deepEqual(limitOf(limited(429, { 'Retry-After': 'Mon, 21 Dec 2026 02:44:00 GMT' }), now), { until: Date.parse('2026-12-21T02:44:00Z') })
  assert.deepEqual(limitOf(limited(429, { 'Retry-After': '1e400' }), now), { until: null })
  assert.deepEqual(limitOf(limited(429, { 'Retry-After': '99999999999999999999' }), now), { until: null })
  assert.deepEqual(limitOf(limited(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': 'soon' }), now), { until: null })
  assert.deepEqual(limitOf(limited(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': '32503680000' }), now), { until: null })
  assert.deepEqual(limitOf(limited(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': String(now / 1000 - 60) }), now), { until: null })
})

test('a 404 or 422 that mentions rate limits is not the limit, and a 403 with no requests left is, even when it reads like a permission error', () => {
  assert.equal(limitOf({ ok: false, stdout: '', stderr: 'gh: Not Found: the rate limit docs moved (HTTP 404)' }), null)
  assert.equal(limitOf({ ok: false, stdout: 'HTTP/2.0 422 Unprocessable\r\n\r\n{}', stderr: 'gh: API rate limit exceeded (HTTP 422)' }), null)
  assert.equal(limitOf({ ok: false, stdout: '', stderr: 'gh: the docs explain rate limits' }), null)
  const permission = { ok: false, stdout: 'HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: 1798253994\r\n\r\n{"message":"Resource not accessible by integration"}', stderr: 'gh: Resource not accessible by integration (HTTP 403)' }
  assert.deepEqual(limitOf(permission, 1798253000000), { until: 1798253994000 })
})

test('a poll knob that is zero, negative, not a number or not finite is ignored, and any other is held between 1 second and 10 minutes', async () => {
  const slept = []
  const pause = async ms => { slept.push(ms) }
  for (const knob of ['0', '-5', 'abc', 'Infinity', ' ']) await pacer({ knob, since: 1000, clock: () => 1000, pause })()
  for (const knob of ['1', '250', '5000', '3600000', '1e300']) await pacer({ knob, pause })()
  assert.deepEqual(slept, [30000, 30000, 30000, 30000, 30000, 1000, 1000, 5000, 600000, 600000])
})

test('a retry-after that cannot be read does not hide a reset header that can', () => {
  const now = Date.parse('2026-12-21T02:43:00Z')
  for (const after of ['soon', '1e400', '0']) {
    assert.deepEqual(limitOf(limited(403, { 'Retry-After': after, 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': RESET / 1000 }), now), { until: RESET })
  }
})
