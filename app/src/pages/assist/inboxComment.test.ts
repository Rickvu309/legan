import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commentAction, commentOpened } from './inboxComment.ts'

const events = [{ id: 'n3', comment: 'c3' }, { id: 'n2' }, { id: 'n1', comment: 'c1' }]

test('an issue opens at the comment of the notice that was opened', () => {
  assert.equal(commentOpened(events, 'n3'), 'c3')
  assert.equal(commentOpened(events, 'n1'), 'c1')
})

test('a notice without a comment opens the issue at its top', () => {
  assert.equal(commentOpened(events, 'n2'), undefined)
  assert.equal(commentOpened(events, undefined), undefined)
  assert.equal(commentAction({ id: 'n2' }, 'n3'), null)
})

test('an earlier notice of a comment leads to that comment, and the open one does not lead to itself', () => {
  assert.deepEqual(commentAction(events[2]!, 'n3'), { label: 'Open comment', to: '/inbox/n1' })
  assert.equal(commentAction(events[2]!, 'n1'), null)
})
