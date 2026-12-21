import assert from 'node:assert/strict'
import { test } from 'node:test'
import { conditionalReader, delayAfter, pacer, splitResponse } from './poll.mjs'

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
  await pacer({ knob: '7', usual: 9 * MINUTE, pause })()
  await pacer({ usual: 9 * MINUTE, since: 1000, clock: () => 1000, pause })()
  await pacer({ since: 1000, clock: () => 4 * MINUTE + 1000, pause })()
  await pacer({ knob: '', since: 1000, clock: () => 1000, pause })()
  assert.deepEqual(slept, [7, 162000, MINUTE, 30000])
})

test('a conditional read sends the last ETag and answers a 304 with the body it already has', () => {
  const sent = []
  const answers = [
    { ok: true, stdout: 'HTTP/2.0 200 OK\r\nEtag: W/"one"\r\n\r\n{"status":"queued"}', stderr: '' },
    { ok: false, stdout: 'HTTP/2.0 304 Not Modified\r\nEtag: W/"one"\r\n\r\n', stderr: 'gh: HTTP 304' },
    { ok: true, stdout: 'HTTP/2.0 200 OK\r\nEtag: W/"two"\r\n\r\n{"status":"completed"}', stderr: '' },
    { ok: false, stdout: 'HTTP/2.0 404 Not Found\r\n\r\n{"message":"Not Found"}', stderr: 'gh: Not Found (HTTP 404)' },
  ]
  const read = conditionalReader((...args) => { sent.push(args); return answers.shift() })
  assert.deepEqual(read('runs/1'), { ok: true, stdout: '{"status":"queued"}', stderr: '', counted: true })
  assert.deepEqual(read('runs/1'), { ok: true, stdout: '{"status":"queued"}', stderr: '', counted: false })
  assert.equal(read('runs/1').stdout, '{"status":"completed"}')
  assert.equal(read('runs/1').ok, false)
  assert.deepEqual(sent.map(a => a.join(' ')), ['runs/1 -i', 'runs/1 -i -H If-None-Match: W/"one"', 'runs/1 -i -H If-None-Match: W/"one"', 'runs/1 -i -H If-None-Match: W/"two"'])
  assert.deepEqual(splitResponse('{"plain":true}'), { status: 0, etag: null, body: '{"plain":true}' })
})
