import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ActivityItem } from '../../../../shared/index.ts'
import { showsActivity } from './feed.ts'

const comment: ActivityItem = { id: 'note', kind: 'comment', who: 'sam', session: 'chat' }
const sessions = new Set(['chat'])
const started = new Set<string>()

test('a comment with a reply stays beside its chat', () => {
  const replies = [{ id: 'reply', who: 'jo', text: 'Looks good', time: '9:00' }]
  assert.ok(showsActivity({ ...comment, replies }, sessions, started))
})

test('a comment with a reaction stays beside its chat', () => {
  assert.ok(showsActivity({ ...comment, reactions: { '👍': [], '🎉': ['jo'] } }, sessions, started))
})

test('an empty reaction list and no replies leave the comment in the chat alone', () => {
  assert.equal(showsActivity({ ...comment, reactions: { '👍': [] }, replies: [] }, sessions, started), false)
})

test('a bare comment appears only in its chat when that chat is shown', () => {
  assert.equal(showsActivity(comment, sessions, started), false)
  assert.ok(showsActivity(comment, new Set(), started))
})

test('an @legan comment keeps its chat inline', () => {
  const asking: ActivityItem = { id: 'ask', kind: 'comment', who: 'sam', text: '@legan Draft it' }
  assert.ok(showsActivity(asking, sessions, sessions))
  assert.equal(showsActivity({ id: 'entry', kind: 'session', who: 'legan', session: 'chat' }, sessions, sessions), false)
})
