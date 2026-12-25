import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../../../lib/remote/index.ts'
import { sendUntilAnswered } from './sender.ts'

const lost = () => new ApiError({ code: 'network', message: '', status: 0 })
const setUp = (answers: (() => unknown)[]) => {
  const sent: string[] = []
  const waits: number[] = []
  let made = 0
  const stop = new AbortController()
  const run = () => sendUntilAnswered(async id => {
    sent.push(id)
    return answers[sent.length - 1]!()
  }, { newId: () => `press-${++made}`, wait: async tries => { waits.push(tries) }, signal: stop.signal, onLost: () => {} })
  return { sent, waits, stop, run }
}
const fail = (error: Error) => () => { throw error }

test('a press without an answer is sent again with the same request id until the server answers', async () => {
  const { run, sent, waits } = setUp([fail(lost()), fail(new ApiError({ code: 'internal', message: '', status: 502 })), () => 'done'])
  assert.equal(await run(), 'done')
  assert.deepEqual(sent, ['press-1', 'press-1', 'press-1'])
  assert.deepEqual(waits, [0, 1])
})

test('an answer that refuses is not sent again, and the next press is a new one', async () => {
  const { run, sent } = setUp([fail(new ApiError({ code: 'reviews_waiting', message: '3 results wait', status: 409 })), () => 'done'])
  await assert.rejects(run(), { code: 'reviews_waiting' })
  await run()
  assert.deepEqual(sent, ['press-1', 'press-2'])
})

test('nothing is sent after the person cancels', async () => {
  const { run, sent, stop } = setUp([() => { stop.abort(); throw lost() }])
  await assert.rejects(run(), { name: 'AbortError' })
  assert.equal(sent.length, 1)
})
