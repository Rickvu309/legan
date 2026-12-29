import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arrive, isWriting } from './paneArrivals.ts'

const here = { fresh: [], waiting: [], ids: ['brief', 'plan'], closed: false, visible: true, reading: false, writing: false }
const nothing = { open: null, waiting: [] }

test('a document that comes while the person looks opens at once, also over another one', () => {
  assert.deepEqual(arrive({ ...here, fresh: ['brief'] }), { open: 'brief', waiting: [] })
  assert.deepEqual(arrive({ ...here, fresh: ['plan'], reading: true }), { open: 'plan', waiting: [] })
  assert.deepEqual(arrive(here), nothing)
})

test('a document that comes while the person is in another tab opens once when they are back', () => {
  const away = arrive({ ...here, fresh: ['brief'], visible: false })
  assert.deepEqual(away, { open: null, waiting: ['brief'] })
  const back = arrive({ ...here, waiting: away.waiting })
  assert.deepEqual(back, { open: 'brief', waiting: [] })
  assert.deepEqual(arrive({ ...here, waiting: back.waiting }), nothing)
})

test('of two documents that came while the person was away, the newest opens', () => {
  const { waiting } = arrive({ ...here, fresh: ['plan'], waiting: ['brief'], visible: false })
  assert.equal(arrive({ ...here, waiting }).open, 'plan')
  assert.equal(arrive({ ...here, waiting, ids: ['brief'] }).open, 'brief')
  assert.deepEqual(arrive({ ...here, waiting, ids: [] }), nothing)
})

test('a pane the person closed stays closed when they are back', () => {
  assert.deepEqual(arrive({ ...here, fresh: ['brief'], visible: false, closed: true }), nothing)
  assert.deepEqual(arrive({ ...here, waiting: ['brief'], closed: true }), nothing)
})

test('a document that came while the person was away does not replace the one they are reading', () => {
  assert.deepEqual(arrive({ ...here, waiting: ['plan'], reading: true }), nothing)
})

test('a document waits while the person is writing, and opens the next time they are back', () => {
  const writing = arrive({ ...here, waiting: ['brief'], writing: true })
  assert.deepEqual(writing, { open: null, waiting: ['brief'] })
  assert.equal(arrive({ ...here, waiting: writing.waiting }).open, 'brief')
})

test('only a text field with words in it counts as writing', () => {
  const field = (text: string) => ({ matches: (selector: string) => selector.includes('textarea'), value: text }) as unknown as Element
  assert.equal(isWriting(field('Make it')), true)
  assert.equal(isWriting(field('  ')), false)
  assert.equal(isWriting({ matches: () => false } as unknown as Element), false)
  assert.equal(isWriting(null), false)
})
