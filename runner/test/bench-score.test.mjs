import assert from 'node:assert/strict'
import { test } from 'node:test'
import { median, percentile, score, summarize, table } from '../bench/score.mjs'

const request = (route, arrive, status = 200, bytesIn = 100, bytesOut = 10) => ({ route, arrive, status, bytesIn, bytesOut })

const run = overrides => score({
  runnerStartAt: 1000,
  queuedAt: 2000,
  claimAt: 2010,
  requests: [
    request('poll', 1300, 200, 200, 400),
    request('input', 2020, 200, 50, 1000),
    request('events', 2600),
    request('events', 2900),
    request('artifact', 3110, 200, 500),
    request('events', 3150),
    request('poll', 3200, 0, 200, 0),
  ],
  events: [
    { seq: 1, type: 'started', arrive: 2600 },
    { seq: 2, type: 'step', arrive: 2900 },
    { seq: 3, type: 'text', arrive: 2900 },
    { seq: 4, type: 'done', arrive: 3150 },
  ],
  eventLines: [0, 2, 3],
  endLine: 3,
  agent: { start: 2100, emitted: [2550, 2700, 2800, 2850], exitAt: 3000 },
  writes: [1500, 2050, 2600, 2950, 3100],
  cpu: { user: 30000, system: 12000 },
  uploads: [{ path: 'brief.md', bytes: Buffer.from('# Brief\n') }],
  expectedFiles: { 'brief.md': '# Brief\n' },
  status: 'done',
  ...overrides,
})

test('percentile uses the nearest rank and median averages the middle pair', () => {
  assert.equal(percentile([5, 1, 4, 2, 3], 50), 3)
  assert.equal(percentile([5, 1, 4, 2, 3], 95), 5)
  assert.equal(percentile([], 50), null)
  assert.equal(median([4, 1, 3, 2]), 2.5)
  assert.equal(median([null, 7]), 7)
})

test('a run scores every row from the backend arrivals and the agent emit times', () => {
  assert.deepEqual(run(), {
    status: 'done',
    startToPoll: 300,
    claimToSpawn: 90,
    started: 600,
    firstStep: 900,
    firstText: 900,
    lineToPostP50: 50,
    lineToPostP95: 100,
    lineToPostMax: 100,
    resultToDone: 300,
    exitToDone: 150,
    sendToDone: 1150,
    bytesDown: 1440,
    bytesUp: 1250,
    cpuMs: 42,
    posts: 3,
    stateWrites: 4,
    stateWritesStreaming: 2,
    events: 4,
    eventsExpected: 4,
    errors: 0,
    work: 1,
    workExpected: 1,
  })
})

test('a refused request, a failed run and a changed result file each count against the run', () => {
  const result = run({
    requests: [request('poll', 1300), request('events', 2600, 409)],
    status: 'failed',
    uploads: [{ path: 'brief.md', bytes: Buffer.from('other') }],
  })
  assert.equal(result.errors, 2)
  assert.equal(result.work, 0)
})

test('the summary gives the median and range per row and the table prints one column per side', () => {
  const summary = summarize([run(), run({ claimAt: 2050 }), run({ claimAt: 2000 })])
  assert.deepEqual(summary.claimToSpawn, { median: 90, min: 50, max: 100, n: 3 })
  const printed = table({ before: summary, after: summarize([run()]) })
  assert.match(printed, /\| claim → agent spawned \[ms\] +\| 90 \(50–100\) +\| 90 +\|/)
  assert.match(printed, /\| send → first text on server \[ms\] +\| 900 +\| 900 +\|/)
})
