import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, Feedback, FeedbackTheme, Requirement, WorkOrder } from '../../../../shared/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import { setup } from './testing/bench.ts'

type Bench = Awaited<ReturnType<typeof setup>>

const text = (body: readonly Block[]) => body.map(block => [block.type, 'text' in block ? block.text : ''])

const ready = async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  return { t, an }
}

const feedback = async (t: Bench, who: TestSignIn, n: number, extra: Record<string, unknown> = {}) =>
  (await t.call<{ feedback: Feedback }>(who, 'POST', '/factory/feedback', { requestId: `f${n}`, project: 'portal', title: `Feedback ${n}`, ...extra })).body.feedback

const theme = async (t: Bench, who: TestSignIn, extra: Record<string, unknown> = {}) =>
  (await t.call<{ theme: FeedbackTheme }>(who, 'POST', '/factory/themes', { requestId: 't1', project: 'portal', title: 'Reminders', type: 'request', ...extra })).body.theme

test('feedback and themes get their own keys, once per request, and a new theme takes the feedback it was made from', async () => {
  const { t, an } = await ready()
  const said = await feedback(t, an, 1, { title: 'Nhắc trước hạn', text: 'Tôi quên hạn nộp.', from: 'lan@example.com', source: 'Email' })
  assert.deepEqual([said.key, said.status, said.id], ['FB-1', 'new', (await feedback(t, an, 1)).id])
  const made = await theme(t, an, { feedback: [said.id] })
  assert.equal(made.key, 'THM-1')
  assert.equal((await t.record(an, 'feedback', said.id))?.data?.['theme'], made.id)
})

test('a customer’s words are kept as plain lines, whatever they send', async () => {
  const { t, an } = await ready()
  const said = await feedback(t, an, 1, { title: ' <b>Hi</b>\r\n\u202Ethere ', text: '<img src=x onerror=alert(1)>\u2028second\u0000\n\n# third', from: 'a\nb' })
  assert.deepEqual([said.title, said.from], ['<b>Hi</b> there', 'a b'])
  assert.deepEqual(said.body, [{ id: 'w1', type: 'p', text: '<img src=x onerror=alert(1)>' }, { id: 'w2', type: 'p', text: 'second' }, { id: 'w3', type: 'p', text: '# third' }])
})

test('many are added together or not at all, and a retry adds nothing', async () => {
  const { t, an } = await ready()
  const send = (requestId: string, items: unknown[]) => t.call<{ feedback: { key: string }[] }>(an, 'POST', '/factory/feedback/many', { requestId, project: 'portal', items })
  assert.equal((await send('m0', [{ title: 'Good' }, { title: '' }])).status, 400)
  const first = await send('m1', [{ title: 'One' }, { title: 'Two' }])
  const again = await send('m1', [{ title: 'One' }, { title: 'Two' }])
  assert.deepEqual([first.body.feedback.map(one => one.key), again.body], [['FB-1', 'FB-2'], first.body])
  assert.equal((await send('m2', Array.from({ length: 201 }, () => ({ title: 'x' })))).status, 400)
})

test('a theme makes a work order with the customers’ words as quotes, linked, once', async () => {
  const { t, an } = await ready()
  const made = await theme(t, an, { type: 'bug', body: [{ id: 'b1', type: 'p', text: 'Clients forget.' }] })
  await feedback(t, an, 1, { theme: made.id, text: 'I missed it.\nTwice.', receivedAt: '2027-01-02T00:00:00.000Z' })
  const picked = await feedback(t, an, 2, { theme: made.id, text: 'Long story. Remind me first.', receivedAt: '2027-01-03T00:00:00.000Z' })
  await t.sync(an, { mutationId: 'q', collection: 'feedback', id: picked.id, op: 'patch', data: { quote: 'Remind me first.' } })
  const false_ = await feedback(t, an, 3, { theme: made.id, text: 'Real words.', receivedAt: '2027-01-01T00:00:00.000Z' })
  await t.sync(an, { mutationId: 'q3', collection: 'feedback', id: false_.id, op: 'patch', data: { quote: 'Words nobody said.' } })
  const input = { requestId: 'w1', project: 'portal', from: { kind: 'theme', id: made.id }, make: 'workOrder', title: 'Remind clients first' }
  const { workOrder } = (await t.call<{ workOrder: WorkOrder }>(an, 'POST', '/factory/feedback/work', input)).body
  assert.deepEqual([workOrder.key, workOrder.stage, workOrder.type, workOrder.pins], ['WO-1', 'draft', 'fix', null])
  assert.deepEqual(text(workOrder.body), [
    ['p', 'Clients forget.'], ['h', 'What customers said'], ['quote', 'Remind me first.'], ['p', 'FB-2'], ['quote', 'I missed it.'], ['quote', 'Twice.'], ['p', 'FB-1'], ['quote', 'Real words.'], ['p', 'FB-3'],
  ])
  assert.equal((await t.call<{ workOrder: WorkOrder }>(an, 'POST', '/factory/feedback/work', input)).body.workOrder.id, workOrder.id)
  const linked = (await t.record(an, 'feedbackThemes', made.id))?.data
  assert.deepEqual([linked?.['workOrders'], linked?.['status']], [[workOrder.id], 'planned'])
})

test('one piece of feedback makes a requirement, and nothing of another project or another person', async () => {
  const { t, an } = await ready()
  const said = await feedback(t, an, 1, { text: 'I missed it.' })
  const input = { requestId: 'w1', project: 'portal', from: { kind: 'feedback', id: said.id }, make: 'requirement', title: 'Remind clients' }
  const { requirement } = (await t.call<{ requirement: Requirement }>(an, 'POST', '/factory/feedback/work', input)).body
  assert.deepEqual([requirement.key, text(requirement.body)], ['REQ-1', [['h', 'What customers said'], ['quote', 'I missed it.'], ['p', 'FB-1']]])
  assert.deepEqual((await t.record(an, 'feedback', said.id))?.data?.['requirements'], [requirement.id])
  await t.sync(an, { mutationId: 'p2', collection: 'projects', id: 'shop', op: 'put', data: { id: 'shop', name: 'Shop' } })
  assert.equal((await t.call(an, 'POST', '/factory/feedback/work', { ...input, requestId: 'w2', project: 'shop' })).status, 422)
  const binh = await t.person('binh@example.com')
  assert.equal((await t.call(binh, 'POST', '/factory/feedback/work', { ...input, requestId: 'w3' })).status, 422)
})
