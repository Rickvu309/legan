import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../../../lib/remote/index.ts'
import { createSendOnce } from './sendOnce.ts'

const lost = () => Promise.reject(new Error('offline'))

function setUp() {
  let made = 0
  const asked: string[] = []
  const send = createSendOnce(() => `id-${++made}`)
  return { asked, send: (what: unknown, answer: () => Promise<unknown> = async () => 'made') => send(what, id => { asked.push(id); return answer() }) }
}

test('the same words sent again after a lost connection are the same request', async () => {
  const { asked, send } = setUp()
  await assert.rejects(send({ title: 'Faster exports' }, lost), /offline/)
  assert.equal(await send({ title: 'Faster exports' }), 'made')
  assert.deepEqual(asked, ['id-1', 'id-1'])
})

test('changed words are a request of their own, and the first words keep theirs', async () => {
  const { asked, send } = setUp()
  await assert.rejects(send({ title: 'Faster exprots' }, lost))
  await assert.rejects(send({ title: 'Faster exports' }, lost))
  await send({ title: 'Faster exprots' })
  await send({ title: 'Faster exports' })
  assert.deepEqual(asked, ['id-1', 'id-2', 'id-1', 'id-2'])
})

test('once an answer came, the same words make something new', async () => {
  const { asked, send } = setUp()
  await send({ title: 'Faster exports' })
  await send({ title: 'Faster exports' })
  assert.deepEqual(asked, ['id-1', 'id-2'])
})

test('a refusal keeps the number too, since an earlier try may have been saved', async () => {
  const { asked, send } = setUp()
  await assert.rejects(send({ title: 'Faster exports' }, lost), /offline/)
  await assert.rejects(send({ title: 'Faster exports' }, () => Promise.reject(new ApiError({ code: 'rate_limited', message: 'Too many tries.', status: 429 }))), /Too many tries/)
  await send({ title: 'Faster exports' })
  assert.deepEqual(asked, ['id-1', 'id-1', 'id-1'])
})
