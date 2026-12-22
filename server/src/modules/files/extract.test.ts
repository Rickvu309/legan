import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Worker } from 'node:worker_threads'
import { extract } from './extract.ts'

test('a message Node posts from a new worker is not taken as the extracted text', async () => {
  let posted = 0
  process.once('worker', (worker: Worker) => {
    worker.emit('message', { 'watch:import': ['file:///extract-worker.ts'] })
    posted++
  })
  const first = await extract('txt', Buffer.from('first line\nsecond line'))
  assert.equal(posted, 1)
  assert.deepEqual(first, { status: 'ok', lines: [{ text: 'first line' }, { text: 'second line' }], truncated: false })
  const reused = await extract('csv', Buffer.from('a,b'))
  assert.deepEqual(reused, { status: 'ok', lines: [{ text: 'a,b', row: 1 }], truncated: false })
})
