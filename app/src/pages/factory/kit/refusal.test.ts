import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, createApi } from '../../../lib/remote/index.ts'
import { update } from '../../../lib/store.ts'
import { standIn } from '../api.ts'
import { createCalls } from '../calls.ts'
import { loadProblem, NotSent, refusalOf, unanswered } from './refusal.ts'
import { editRecord, recordSaved } from './useEdits.ts'

const target = { requestId: 'one', machine: 'm', account: 'a', model: null }
const SAVE_FIRST: Record<string, (calls: ReturnType<typeof createCalls>, id: string) => Promise<unknown>> = {
  build: (calls, id) => calls.startAttempt(id, target),
  deliver: calls => calls.deliverAttempt('attempt', { requestId: 'one' }),
  'mark ready': (calls, id) => calls.changeWorkOrder(id, 'ready', { requestId: 'one' }),
  'use a newer revision': (calls, id) => calls.moveWorkOrder(id, { requestId: 'one', revision: 2 }),
}
const refusing = (status: number) => () => Response.json({ error: { code: 'waits', message: 'WO-1 waits for WO-2.' } }, { status })
const UNANSWERED: (() => Response)[] = [() => { throw new TypeError('no connection') }, () => new Response('{"work'), () => new Response('', { status: 502 }), refusing(500), refusing(408), () => new Response('', { status: 404 })]

for (const [name, ask] of Object.entries(SAVE_FIRST)) {
  test(`${name}: it says whether the server refused, no answer came, or nothing was sent`, async t => {
    const id = `order-${name}`
    update({ workOrders: [{ id, title: 'Before' } as never], composerDrafts: {} })
    t.after(() => { standIn.reachable = true })
    let sent = 0
    const press = async (reply: () => Response): Promise<unknown> => {
      const { request } = createApi({ fetch: async () => { sent++; return reply() } })
      return recordSaved('workOrders', id).then(() => ask(createCalls(request), id)).then(() => assert.fail('answered'), (error: unknown) => error)
    }
    assert.equal(refusalOf(await press(refusing(409))), 'WO-1 waits for WO-2.')
    for (const reply of UNANSWERED) {
      const error = await press(reply)
      assert.deepEqual([refusalOf(error), refusalOf(error, 'Look at the stage.')], ['No answer from Legan', 'No answer from Legan. Look at the stage.'])
    }
    sent = 0
    standIn.reachable = false
    editRecord('workOrders', id, { title: 'After' })
    const unsaved = await press(refusing(409))
    assert.deepEqual([sent, refusalOf(unsaved), refusalOf(unsaved, 'Look at the stage.')], [0, 'Not sent. Try again later.', 'Legan can’t be reached. Nothing changed. Try again when you’re online.'])
  })
}

test('Build sends once and shows why reading the work order took too long', async () => {
  const message = 'It took too long to read WO-1 with its blueprint and requirements. Try again. If it happens again, make them shorter.'
  let sent = 0
  const { request } = createApi({ fetch: async () => {
    sent++
    return Response.json({ error: { code: 'document_open_timeout', message } }, { status: 503 })
  } })
  const error = await createCalls(request).startAttempt('order', target).then(() => assert.fail('answered'), (found: unknown) => found)
  assert.deepEqual([sent, refusalOf(error)], [1, message])
  assert.equal(refusalOf(new ApiError({ status: 503, code: 'unavailable', message: 'internal words' })), 'No answer from Legan')
})

test('trouble on Legan’s side is said as that, and not as a missing answer or connection', async () => {
  const answering = async (code: string, status: number) => {
    const { request } = createApi({ fetch: async () => Response.json({ error: { code, message: 'From the server.' } }, { status }) })
    return createCalls(request).leaveLine('a', { requestId: 'one' }).then(() => assert.fail('answered'), (found: unknown) => found)
  }
  const broke = await answering('internal', 500)
  assert.deepEqual([refusalOf(broke), refusalOf(broke, 'Look at the stage.'), unanswered(broke)], ['Something went wrong on our side. Try again.', 'Something went wrong on our side. Look at the stage.', 'Something went wrong on our side'])
  const slow = await answering('database_busy', 503)
  assert.deepEqual([refusalOf(slow), unanswered(slow)], ['Legan is taking too long to answer. Try again in a minute.', 'Legan is taking too long to answer'])
  for (const error of [new ApiError({ code: 'network', message: '', status: 0 }), new ApiError({ code: 'http_502', message: '', status: 502 }), new TypeError('unreadable')]) assert.equal(unanswered(error), 'Legan can’t be reached')
})

test('a refusal without words never shows its code', async () => {
  const { request } = createApi({ fetch: async () => new Response('', { status: 404 }) })
  const error = await createCalls(request).leaveLine('a', { requestId: 'one' }).then(() => assert.fail('answered'), (found: unknown) => found)
  assert.equal((error as ApiError).code, 'http_404')
  for (const words of [refusalOf(error), refusalOf(error, 'Look at the list.'), loadProblem(error)]) assert.match(words, /^(No answer from Legan|Couldn’t load this)/)
})

test('a text about the form of a request is not shown', async () => {
  const { request } = createApi({ fetch: async () => Response.json({ error: { code: 'invalid_request', message: 'body: Expected string' } }, { status: 400 }) })
  const error = await createCalls(request).leaveLine('a', { requestId: 'one' }).then(() => assert.fail('answered'), (found: unknown) => found)
  assert.equal(refusalOf(error), 'That didn’t work.')
})

test('edits that wait to be saved are still tried again later', () => {
  const error = new NotSent()
  assert.deepEqual([error.network, error.forNow], [true, true])
})

test('a text that didn’t load says so, or what the server said', () => {
  assert.equal(loadProblem(new ApiError({ code: 'network', message: '', status: 0 })), 'Couldn’t load this.')
  assert.equal(loadProblem(new ApiError({ code: 'internal', message: 'Broken', status: 500 })), 'Couldn’t load this.')
  assert.equal(loadProblem(new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 })), 'Nothing is here.')
  assert.equal(loadProblem(new ApiError({ code: 'invalid_request', message: 'That didn’t work.', status: 400 })), 'Couldn’t load this.')
})
