import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { intervals } from './every.ts'
import { createLog } from './log.ts'

const run = promisify(execFile)

function recorder() {
  const lines: Array<Record<string, unknown>> = []
  return { lines, log: createLog({ level: 'debug', write: line => void lines.push(JSON.parse(line) as Record<string, unknown>) }) }
}

async function until(check: () => boolean, ms = 2000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) if (check()) return
  throw new Error('timed out')
}

test('a job runs again and again on its period', async t => {
  const shutdown = new AbortController()
  t.after(() => shutdown.abort())
  const at: number[] = []
  const scheduled = performance.now()
  intervals(shutdown.signal, recorder().log)(20, () => void at.push(performance.now() - scheduled))
  await until(() => at.length >= 4)
  at.forEach((since, i) => assert.ok(since >= 15 * (i + 1), `run ${i + 1} came ${since} ms after scheduling, too early for ${i + 1} periods of 20 ms`))
})

test('a job asked for at once also runs before its first period, and not after a shutdown', async t => {
  const shutdown = new AbortController()
  t.after(() => shutdown.abort())
  let runs = 0
  intervals(shutdown.signal, recorder().log)(60_000, () => void runs++, { atOnce: true })
  assert.equal(runs, 0)
  await until(() => runs === 1)
  intervals(shutdown.signal, recorder().log)(60_000, () => void runs++, { atOnce: true })
  shutdown.abort()
  await sleep(20)
  assert.equal(runs, 1)
})

test('a job that throws or rejects is logged, and the interval and the process go on', async t => {
  const shutdown = new AbortController()
  t.after(() => shutdown.abort())
  const { lines, log } = recorder()
  let thrown = 0
  let rejected = 0
  const every = intervals(shutdown.signal, log)
  every(20, () => {
    thrown++
    throw new Error('sync boom')
  })
  every(20, async () => {
    rejected++
    throw new Error('async boom')
  })
  await until(() => thrown >= 3 && rejected >= 3)
  await sleep(10)
  const failures = lines.filter(l => l['event'] === 'every.job_failed')
  assert.ok(failures.length >= 6)
  assert.ok(failures.every(l => l['level'] === 'error' && l['everyMs'] === 20))
  assert.ok(failures.some(l => JSON.stringify(l['error']).includes('sync boom')))
  assert.ok(failures.some(l => JSON.stringify(l['error']).includes('async boom')))
})

test('a slow job does not hold back the next run: every fires on its period, and a module that must not overlap guards itself', async t => {
  const shutdown = new AbortController()
  t.after(() => shutdown.abort())
  let started = 0
  let inFlight = 0
  let most = 0
  intervals(shutdown.signal, recorder().log)(20, async () => {
    started++
    inFlight++
    most = Math.max(most, inFlight)
    await new Promise(resolve => shutdown.signal.addEventListener('abort', resolve, { once: true }))
    inFlight--
  })
  await until(() => started >= 4)
  assert.ok(most >= 2, `runs overlapped: at most ${most} at once`)
})

test('nothing runs after the shutdown signal', async () => {
  const shutdown = new AbortController()
  let runs = 0
  intervals(shutdown.signal, recorder().log)(10, () => void runs++)
  await until(() => runs >= 2)
  shutdown.abort()
  const stopped = runs
  await sleep(80)
  assert.equal(runs, stopped)

  let late = 0
  intervals(shutdown.signal, recorder().log)(10, () => void late++)
  await sleep(50)
  assert.equal(late, 0)
})

test('an interval does not keep the process alive', async () => {
  const child = new URL('./testing/every-alive.ts', import.meta.url).pathname
  const { stdout } = await run(process.execPath, [child], { timeout: 10_000 })
  assert.equal(stdout, 'scheduled')
})
