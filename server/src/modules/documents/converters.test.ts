import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import type { Worker } from 'node:worker_threads'
import { writeReport } from './convert.ts'
import { CONVERT_LIMITS } from './limits.ts'

const work = () => writeReport([{ type: 'p', id: 'b1', text: 'a' }]).then(text => text.trim() === 'a', () => false)

test('a new thread starts only after the one before it has ended', async () => {
  const threads: Worker[] = []
  const ended = Promise.withResolvers<void>()
  process.on('worker', (thread: Worker) => {
    const terminate = thread.terminate.bind(thread)
    thread.terminate = () => ended.promise.then(terminate)
    threads.push(thread)
  })
  const first = Array.from({ length: CONVERT_LIMITS.concurrent }, work)
  await turn()
  for (const thread of threads) thread.emit('error', new Error('stopped'))
  await Promise.all(first)
  const next = work()
  await turn()
  assert.equal(threads.length, CONVERT_LIMITS.concurrent)
  ended.resolve()
  assert.equal(await next, true)
  assert.equal(threads.length, CONVERT_LIMITS.concurrent + 1)
})
