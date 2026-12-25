import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { FIX, SLOW_BUILD, UNIX, builder } from './builder.mjs'
import { saying } from './fake-agents.mjs'
import { eventually, setup } from './harness.mjs'

const MINUTE = 60 * 1000
const LONG = 90_000
const ANSWER = 'The whole answer.'
const ENDINGS = new Set(['done', 'question', 'failed', 'stopped'])
const answers = result => saying([
  { type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'claude-haiku-5-5' },
  { type: 'result', subtype: 'success', is_error: false, result, total_cost_usd: 0.25, duration_ms: 900, modelUsage: {} },
])
const unsent = home => { try { return readdirSync(join(home.home, 'unsent')) } catch { return [] } }

function timed() {
  let ahead = 0
  return { options: { retryMs: undefined, heartbeatMs: undefined, clock: () => Date.now() + ahead, backend: { leaseMs: 15_000 } }, pass: minutes => { ahead += minutes * MINUTE } }
}

function refusesTheEnd(run, statusOf) {
  const tried = []
  let between = false
  run.onPost.push(events => {
    const end = events.find(({ type }) => ENDINGS.has(type))
    const alone = between && events.length === 1
    if (!end) {
      between = !events.length
      return false
    }
    const status = statusOf(end, tried.filter(one => one.alone).length, alone)
    if (status) tried.push({ alone, status, type: end.type })
    between = false
    return status && { status }
  })
  return { tried, alone: () => tried.filter(one => one.alone).length }
}

test('an answer that the server can’t take for a while arrives whole', async t => {
  const time = timed()
  const { backend, home, start } = await setup(t, time.options)
  const jobs = [ANSWER, `LEGAN_QUESTION: ${ANSWER}`].map((result, i) => {
    const run = backend.queueRun({ prompt: answers(result), folder: `while-${i}` })
    return { run, end: refusesTheEnd(run, (_, times) => times < 5 && 500) }
  })
  start()
  await eventually(() => jobs.every(({ end }) => end.alone() >= 2), 'two refusals of each', LONG)
  time.pass(59)
  await Promise.all(jobs.map(({ run }) => backend.settled(run.id, LONG)))
  assert.deepEqual(jobs.map(({ run }) => backend.events(run.id).at(-1)).map(({ type, text }) => [type, text]), [['done', ANSWER], ['question', ANSWER]])
  assert.deepEqual(jobs.map(({ run, end }) => [run.refused, end.alone()]), [[0, 5], [0, 5]])
  assert.deepEqual(unsent(home), [])
})

test('an answer that the server can’t take for more than an hour goes out in its short form, and that form has no hour of its own', async t => {
  const time = timed()
  const { backend, home, start } = await setup(t, time.options)
  const plain = backend.queueRun({ prompt: answers(ANSWER), folder: 'hour-1' })
  const files = backend.queueRun({ prompt: 'write a note', folder: 'hour-2' })
  const ends = [plain, files].map(run => refusesTheEnd(run, ({ type }) => type === 'done' && 503))
  start()
  await eventually(() => ends.every(end => end.alone() >= 2), 'two refusals of each', LONG)
  assert.deepEqual(unsent(home), [])
  time.pass(61)
  await Promise.all([plain, files].map(run => backend.settled(run.id, LONG)))
  const [first, second] = [plain, files].map(run => backend.events(run.id).at(-1))
  assert.deepEqual([first.type, second.type], ['failed', 'failed'])
  assert.match(first.error, /^Legan couldn’t store the answer\. /)
  assert.match(second.error, /^Legan couldn’t store the answer or its files\. /)
  assert.equal(readFileSync(join(home.home, 'unsent', `${plain.id}.txt`), 'utf8'), `${ANSWER}\n`)
})

test('the result of a build that the server can’t take for a while arrives whole', UNIX, async t => {
  const time = timed()
  const b = await builder(t, time.options)
  const task = b.order(FIX)
  const end = refusesTheEnd(task, (_, times) => times < 5 && 500)
  await eventually(() => end.alone() >= 2, 'two refusals', SLOW_BUILD)
  time.pass(59)
  const done = await b.last(task, SLOW_BUILD)
  assert.equal(done.type, 'done', done.error)
  assert.deepEqual(done.evidence.files, [{ path: 'src/sum.js', change: 'modified', added: 1, removed: 1 }])
  assert.deepEqual(unsent(b.home), [])
})

test('when the reasons are mixed, only the refusals of the answer itself count', async t => {
  const time = timed()
  const { backend, start } = await setup(t, time.options)
  const run = backend.queueRun({ prompt: answers(ANSWER), folder: 'mixed' })
  const order = [413, 500, 413, 500, 413]
  const end = refusesTheEnd(run, ({ type }, times, alone) => type === 'done' && (alone ? order[times] ?? 413 : 500))
  start()
  await backend.settled(run.id, LONG)
  assert.equal(backend.events(run.id).at(-1).type, 'failed')
  assert.deepEqual(end.tried.filter(one => one.alone).map(({ status }) => status), order)
})
