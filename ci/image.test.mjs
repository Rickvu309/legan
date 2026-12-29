import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildEnv, jsonLines, runParallel, until } from './image.mjs'

test('buildEnv enables BuildKit by default without overriding an explicit value', () => {
  assert.equal(buildEnv({ PATH: '/usr/bin' }).DOCKER_BUILDKIT, '1')
  assert.equal(buildEnv({ DOCKER_BUILDKIT: '0' }).DOCKER_BUILDKIT, '0')
  assert.equal(buildEnv({ DOCKER_BUILDKIT: '1' }).DOCKER_BUILDKIT, '1')
})

test('jsonLines parses valid JSON lines and skips non-JSON lines', () => {
  const parsed = jsonLines('not json\n{"event":"migrate.done","applied":["a"]}\n\n{"ok":true}')
  assert.deepEqual(parsed, [{ event: 'migrate.done', applied: ['a'] }, { ok: true }])
})

test('runParallel runs tasks concurrently and preserves result order', async () => {
  const started = []
  const values = await runParallel([
    async () => {
      started.push('a')
      await sleep(30)
      return 'first'
    },
    async () => {
      started.push('b')
      await sleep(5)
      return 'second'
    },
  ])
  assert.deepEqual(started, ['a', 'b'])
  assert.deepEqual(values, ['first', 'second'])
})

test('runParallel aborts siblings and waits for them to settle before rejecting', async () => {
  let siblingAborted = false
  let siblingCleaned = false
  await assert.rejects(
    runParallel([
      async () => {
        await sleep(10)
        throw new Error('boom')
      },
      async signal => {
        try {
          await until('never', 10, () => false, { signal, intervalMs: 500 })
        } finally {
          siblingAborted = signal.aborted
          await sleep(15)
          siblingCleaned = true
        }
      },
    ]),
    /boom/,
  )
  assert.equal(siblingAborted, true)
  assert.equal(siblingCleaned, true)
})

test('until retries until probe returns truthy and throws on timeout', async () => {
  let attempts = 0
  const result = await until('ready', 2, () => {
    attempts++
    return attempts >= 3 ? 'ok' : false
  }, { intervalMs: 5 })
  assert.equal(result, 'ok')
  assert.equal(attempts, 3)

  await assert.rejects(
    until('timed out probe', 0.03, () => {
      throw new Error('still starting')
    }, { intervalMs: 5 }),
    /timed out probe did not happen within 0\.03s: still starting/,
  )
})
