import assert from 'node:assert/strict'
import { test } from 'node:test'
import { moreOf } from './more.ts'

const one = { replies: 0, cut: false, resolved: false }

test('a folded comment with replies says how many, cut or not', () => {
  assert.deepEqual(moreOf({ ...one, replies: 1 }), { text: 'Show 1 reply', to: 'card' })
  assert.deepEqual(moreOf({ replies: 2, cut: true, resolved: true }), { text: 'Show 2 replies', to: 'card' })
})

test('a cut comment without replies offers the whole of it, open or resolved', () => {
  assert.deepEqual(moreOf({ ...one, cut: true }), { text: 'Show all', to: 'card' })
  assert.deepEqual(moreOf({ ...one, cut: true, resolved: true }), { text: 'Show all', to: 'card' })
})

test('a comment that is whole offers a reply only while it is open', () => {
  assert.deepEqual(moreOf(one), { text: 'Reply', to: 'reply' })
  assert.equal(moreOf({ ...one, resolved: true }), null)
})
