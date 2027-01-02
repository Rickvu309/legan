import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkDelivery } from '../../../../shared/index.ts'
import { setupDeliveries } from './testing/deliveries.ts'

type Bench = Awaited<ReturnType<typeof setupDeliveries>>
type Said = { error?: { code: string; message: string }; delivery?: WorkDelivery }

const TOO_LONG = 'x'.repeat(129)
const ask = async (s: Bench, path: string, body: object) => {
  const { status, body: said } = await s.settle(s.call<Said>(s.person, 'POST', `/factory/${path}`, body))
  return { status, code: said.error?.code, message: said.error?.message ?? '', delivery: said.delivery }
}
const refused = async (s: Bench, path: string, body: object = { requestId: 'one' }) => {
  const { status, code } = await ask(s, path, body)
  return [status, code]
}
const problemsOf = async (s: Bench, path: string, body: object) => {
  const { status, code, message } = await ask(s, path, body)
  return [status, code, ...message.split('; ').map(one => one.split(':')[0])]
}

const deliveryOf = (s: Bench) => `attempts/${s.attemptId}/deliver`

const BEFORE_THE_SWITCH: [code: string, status: number, options: Parameters<typeof setupDeliveries>[0], attempt?: string][] = [
  ['not_accepted', 409, { decision: 'changes_requested' }],
  ['no_changes', 409, { built: { head: 'a'.repeat(40) } }],
  ['not_accepted_redacted', 409, { built: { redacted: true } }],
  ['not_found', 404, {}, 'none:1'],
]

for (const [code, status, options, attempt] of BEFORE_THE_SWITCH) {
  test(`a delivery on the page is refused with ${code} whether the Factory is on or off`, async () => {
    const s = await setupDeliveries(options)
    const path = `attempts/${attempt ?? s.attemptId}/deliver`
    assert.deepEqual(await refused(s, path), [status, code])
    await s.turn(s.person, false)
    assert.deepEqual(await refused(s, path), [status, code])
  })
}

test('an accepted delivery on the page is refused while the Factory is off, and a delivery that was asked for before keeps its answer', async () => {
  const [asked, fresh] = [await setupDeliveries(), await setupDeliveries()]
  const { delivery } = await ask(asked, deliveryOf(asked), { requestId: 'one' })
  for (const s of [asked, fresh]) await s.turn(s.person, false)
  assert.deepEqual(await refused(fresh, deliveryOf(fresh)), [403, 'factory_off'])
  const again = await ask(asked, deliveryOf(asked), { requestId: 'one' })
  assert.deepEqual([again.status, again.delivery], [200, delivery])
})

test('the same delivery asked for again on the page is refused once a later review asked for changes', async () => {
  const s = await setupDeliveries()
  const path = deliveryOf(s)
  const { delivery } = await ask(s, path, { requestId: 'same' })
  await s.desk.report(await s.claimed(), [{ seq: 1, type: 'failed', error: 'offline', reason: 'github_unreachable' }])
  assert.deepEqual((await ask(s, path, { requestId: 'same' })).delivery, delivery)
  assert.equal((await ask(s, `attempts/${s.attemptId}/review`, { requestId: 'later', after: 'review-1', decision: 'changes_requested', changesShown: true, note: 'Again' })).status, 200)
  assert.deepEqual(await refused(s, path, { requestId: 'same' }), [409, 'not_accepted'])
})

test('every problem of what the page sent is named at once, in one order', async () => {
  const s = await setupDeliveries()
  assert.deepEqual(await problemsOf(s, `attempts/${s.attemptId}/review`, {}), [400, 'invalid_request', 'requestId', 'after', 'decision', 'changesShown'])
  assert.deepEqual(await problemsOf(s, 'suggestions/decide', {}), [400, 'invalid_request', 'requestId', 'decision', 'items'])
  assert.deepEqual(await problemsOf(s, 'suggestions/undo', {}), [400, 'invalid_request', 'requestId', 'decision'])
})

test('a request for changes whose acceptUnproved is not a yes or a no is refused, and nothing is saved', async () => {
  const s = await setupDeliveries()
  const sent = { requestId: 'one', after: 'review-1', decision: 'changes_requested', changesShown: true, note: 'Again', acceptUnproved: 'x' }
  assert.deepEqual(await problemsOf(s, `attempts/${s.attemptId}/review`, sent), [400, 'invalid_request', 'acceptUnproved'])
  assert.equal((await s.saved('workAttempts', s.attemptId))?.['review'], 'review-1')
})

test('the page hears first of its body for a delivery and first of the id for a review, a proposal and a lesson', async () => {
  const s = await setupDeliveries()
  for (const path of [`attempts/${TOO_LONG}/deliver`, `deliveries/${TOO_LONG}/refresh`]) {
    assert.deepEqual(await refused(s, path, {}), [400, 'invalid_request'], path)
    assert.deepEqual(await refused(s, path), [404, 'not_found'], path)
  }
  for (const path of [`attempts/${TOO_LONG}/review`, `proposals/${TOO_LONG}/accept`, `proposals/${TOO_LONG}/dismiss`, `guidance/${TOO_LONG}/keep`, `guidance/${TOO_LONG}/dismiss`]) assert.deepEqual(await refused(s, path, {}), [404, 'not_found'], path)
})
