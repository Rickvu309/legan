import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LineReason, WorkOrder } from '../../../../../shared/index.ts'
import { ApiError, createApi } from '../../../lib/remote/index.ts'
import { createCalls } from '../calls.ts'
import type { OrderRow } from '../work-orders/row.ts'
import { lineWords, listed, notLeftWords, pressedWords, startWords, stopWords, whoCanStart } from './words.ts'

const other = (id: string, more: Partial<WorkOrder> = {}) => [id, { key: `WO-${id}`, ...more } as WorkOrder] as const
const orders = new Map([other('12'), other('13'), other('14', { canceledAt: 'x' }), other('15', { archivedAt: 'x' })])
const says = (why: LineReason) => lineWords(why, orders)

test('the dialog says what waits in line, and promises a start only when no blocker ended without a merge', () => {
  const merge: LineReason = { kind: 'merge', orders: ['12'] }
  const over: LineReason = { kind: 'not_merged', order: '12' }
  assert.equal(startWords(1, [merge]), '1 starts now. 1 waits in line and starts without another press.')
  assert.equal(startWords(0, [merge, merge]), '2 wait in line and start without another press.')
  assert.equal(startWords(0, [over]), '1 waits in line.')
  assert.equal(startWords(2, [merge, over, merge]), '2 start now. 3 wait in line.')
})

test('a waiting row says why in one sentence', () => {
  assert.equal(says({ kind: 'merge', orders: ['12'] }), 'Waiting for WO-12 to be merged')
  assert.equal(says({ kind: 'merge', orders: ['12', '13'] }), 'Waiting for WO-12 and WO-13 to be merged')
  assert.equal(says({ kind: 'not_merged', order: '12' }), 'The pull request of WO-12 was closed without a merge')
  assert.equal(says({ kind: 'not_merged', order: '14' }), 'WO-14 was canceled without a merge')
  assert.equal(says({ kind: 'not_merged', order: '15' }), 'WO-15 was archived without a merge')
  assert.equal(says({ kind: 'not_merged', order: 'gone' }), 'A work order it waits for was deleted')
  assert.equal(says({ kind: 'reviews', count: 0 }), 'Starts when a running build is reviewed')
  assert.equal(says({ kind: 'reviews', count: 1 }), '1 result waits for your review')
  assert.equal(says({ kind: 'reviews', count: 3 }), '3 results wait for your review')
  assert.equal(says({ kind: 'refused', reason: 'machine_offline', text: 'Laptop is offline.' }), 'Laptop is offline.')
})

const row = (n: number, stage: WorkOrder['stage'], more: Partial<WorkOrder> = {}) => ({
  id: `w${n}`, key: `WO-${n}`, stage,
  order: { id: `w${n}`, title: 'Work', body: [{ id: 'b', type: 'p', text: 'Do it' }], criteria: [{ id: 'c', text: 'Done' }], pins: {}, repository: 'r', ...more } as WorkOrder,
}) as OrderRow

test('a selection is split into what can start and why the rest can’t, one line per reason', () => {
  const split = whoCanStart([row(1, 'ready'), row(2, 'failed'), row(3, 'draft'), row(4, 'draft'), row(5, 'running'), row(6, 'review'), row(7, 'delivered'), row(8, 'ready', { repository: null }), row(9, 'canceled')])
  assert.deepEqual(split.can.map(one => one.key), ['WO-1', 'WO-2'])
  assert.deepEqual(split.why, ['WO-3 and WO-4 aren’t marked ready.', 'WO-5 is already being built.', 'WO-6 waits for your review.', 'WO-7 is already delivered.', 'WO-8: Choose a repository first.', 'WO-9 was canceled.'])
})

test('one press takes 50, and a computer without the repository takes none of it', () => {
  const many = whoCanStart(Array.from({ length: 52 }, (_, i) => row(i + 1, 'ready')))
  assert.equal(many.can.length, 50)
  assert.deepEqual(many.why, ['WO-51 and WO-52 don’t fit. One press builds 50 at most.'])
  const elsewhere = whoCanStart([row(1, 'ready'), row(2, 'ready', { repository: 'github.com/acme/billing' })], repository => repository === 'r' ? null : `Laptop doesn’t have ${repository} added`)
  assert.deepEqual([elsewhere.can.length, elsewhere.why], [1, ['WO-2: Laptop doesn’t have github.com/acme/billing added.']])
})

test('lists, the toast and the stop question stay short', () => {
  assert.equal(listed(['a', 'b', 'c', 'd', 'e', 'f'], 4), 'a, b, c, d and 2 more')
  assert.equal(listed(['a', 'b', 'c', 'd', 'e'], 4), 'a, b, c, d and 1 more')
  assert.deepEqual([[1, 0], [3, 0], [2, 1], [0, 4], [0, 0]].map(([started, waiting]) => pressedWords(started!, waiting!)), ['1 build started', '3 builds started', '2 started, 1 in line', '4 in line', null])
  assert.ok(pressedWords(48, 50)!.length <= 30)
  assert.equal(stopWords(3, 2).title, 'Stop 3 builds?')
  assert.match(stopWords(3, 2).body, /^2 more work orders leave the line\./)
  assert.equal(stopWords(1, 0).title, 'Stop 1 build?')
  assert.equal(stopWords(0, 1).title, 'Take 1 work order out of the line?')
})

test('leaving the line says what the server refused, and points to the list when no answer can be read', async () => {
  const says = async (reply: () => Response): Promise<string> => {
    const { request } = createApi({ fetch: async () => reply() })
    return createCalls(request).leaveLine('a', { requestId: 'one' }).then(() => 'left', notLeftWords)
  }
  const LOOK = 'No answer from Legan. Look at the list before you try again.'
  const refusal = (status: number) => () => Response.json({ error: { code: 'not_in_line', message: 'WO-1 isn’t in the line.' } }, { status })
  assert.equal(await says(() => Response.json({ workOrder: { id: 'a' } })), 'left')
  assert.equal(await says(refusal(409)), 'WO-1 isn’t in the line.')
  for (const reply of [() => { throw new TypeError('no connection') }, () => new Response('{"work'), () => new Response('', { status: 502 }), refusal(500), refusal(408)]) assert.equal(await says(reply), LOOK)
  assert.equal(notLeftWords(new ApiError({ code: 'network', message: 'Legan can’t be reached right now.', status: 0 })), LOOK)
})
