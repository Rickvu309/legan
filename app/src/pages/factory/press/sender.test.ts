import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, createApi } from '../../../lib/remote/index.ts'
import { createCalls } from '../calls.ts'
import { sendUntilAnswered } from './sender.ts'

const lost = () => new ApiError({ code: 'network', message: '', status: 0 })
const setUp = (answers: (() => object)[], save?: () => Promise<unknown>) => {
  const sent: string[] = []
  const waits: number[] = []
  const steps: string[] = []
  let made = 0
  const stop = new AbortController()
  const run = () => sendUntilAnswered(async id => {
    sent.push(id)
    return answers[sent.length - 1]!()
  }, { newId: () => `press-${++made}`, wait: async tries => { waits.push(tries) }, signal: stop.signal, onWaiting: step => { steps.push(step) }, save })
  return { sent, waits, steps, stop, run }
}
const DONE = {}
const fail = (error: Error) => () => { throw error }

test('a press without an answer is sent again with the same request id until the server answers', async () => {
  const { run, sent, waits } = setUp([fail(lost()), fail(new ApiError({ code: 'internal', message: '', status: 502 })), () => DONE])
  assert.equal(await run(), DONE)
  assert.deepEqual(sent, ['press-1', 'press-1', 'press-1'])
  assert.deepEqual(waits, [0, 1])
})

test('an answer that refuses is not sent again, and the next press is a new one', async () => {
  const { run, sent } = setUp([fail(new ApiError({ code: 'reviews_waiting', message: '3 results wait', status: 409 })), () => DONE])
  await assert.rejects(run(), { code: 'reviews_waiting' })
  await run()
  assert.deepEqual(sent, ['press-1', 'press-2'])
})

test('nothing is sent after the person cancels', async () => {
  const { run, sent, stop } = setUp([() => { stop.abort(); throw lost() }])
  await assert.rejects(run(), { name: 'AbortError' })
  assert.equal(sent.length, 1)
})

const REQUESTS = {
  press: { asks: (calls, requestId) => calls.press({ requestId, project: 'portal', orders: ['a'], pick: { source: 's', machine: 'm', model: null } }), answer: { press: { id: 'p', started: ['a'], waiting: [], refused: [] } } },
  'build anyway': { asks: (calls, requestId) => calls.startAttempt('a', { requestId, machine: 'm', account: 's', model: null, anyway: true }), answer: { attempt: { id: 'one' } } },
  'stop all': { asks: (calls, requestId) => calls.stopAll('portal', { requestId }), answer: { stopped: ['a'], removed: [] } },
} satisfies Record<string, { asks: (calls: ReturnType<typeof createCalls>, requestId: string) => Promise<object>; answer: object }>

for (const [name, { asks, answer }] of Object.entries(REQUESTS)) {
  const ask = (replies: (() => Response)[], stop = new AbortController()) => {
    const ids: string[] = []
    const steps: string[] = []
    const { request } = createApi({ fetch: async (_, init) => {
      ids.push((JSON.parse(String(init.body)) as { requestId: string }).requestId)
      return replies[ids.length - 1]!()
    } })
    let made = 0
    const answered = sendUntilAnswered<object>(id => asks(createCalls(request), id), { newId: () => `ask-${++made}`, wait: async () => {}, signal: stop.signal, onWaiting: step => { steps.push(step) } })
    return { answered, ids, steps }
  }

  test(`${name}: a request whose answer was lost counts as lost, also when the dialog is closed`, async () => {
    for (const reply of [() => { throw new TypeError('no connection') }, () => new Response('', { status: 502 }), () => new Response('{"pre')]) {
      const stop = new AbortController()
      const { answered, ids, steps } = ask([() => { stop.abort(); return reply() }], stop)
      await assert.rejects(answered, { name: 'AbortError' })
      assert.deepEqual([ids, steps], [['ask-1'], ['asking']])
    }
  })

  test(`${name}: an answer that can’t be read is asked for again with the same id`, async () => {
    const { answered, ids, steps } = ask([() => new Response('{"pre'), () => Response.json(answer)])
    assert.deepEqual(await answered, Object.values(answer)[0] instanceof Array ? answer : Object.values(answer)[0])
    assert.deepEqual([ids, steps], [['ask-1', 'ask-1'], ['asking']])
  })
}

const notSaved = () => new ApiError({ code: 'not_saved', message: 'Nothing happened', status: 409 })

test('the edits are saved once before the press, and a press that left is asked again without them', async () => {
  let saves = 0
  const { run, sent, steps } = setUp([fail(lost()), () => DONE], async () => { if (++saves > 1) throw notSaved() })
  assert.equal(await run(), DONE)
  assert.deepEqual([saves, sent, steps], [1, ['press-1', 'press-1'], ['asking']])
})

test('a press whose edits aren’t saved doesn’t leave', async () => {
  const refused = setUp([], async () => { throw notSaved() })
  await assert.rejects(refused.run(), { code: 'not_saved' })
  assert.deepEqual([refused.sent, refused.steps], [[], []])
  let saves = 0
  const waiting = setUp([() => DONE], async () => { if (++saves < 3) throw lost() })
  assert.equal(await waiting.run(), DONE)
  assert.deepEqual([waiting.sent, waiting.steps], [['press-1'], ['saving', 'saving']])
})

test('a press that is canceled while its edits are saved is never sent', async () => {
  const canceled = setUp([() => DONE], async () => { canceled.stop.abort() })
  await assert.rejects(canceled.run(), { name: 'AbortError' })
  assert.deepEqual([canceled.sent, canceled.steps], [[], []])
})
