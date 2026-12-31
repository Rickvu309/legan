import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { feedTime } from '../../lib/feed.ts'

const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: "export { findsIn } from './foundations/fold.ts'; export const STATUSES = [], PRIORITIES = [], formatDate = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })" }
    if (url.endsWith('/lib/store.ts')) return { format: 'module', shortCircuit: true, source: 'export const getState = null, update = null, useStore = null' }
    if (url.endsWith('/issue/lib.ts')) return { format: 'module', shortCircuit: true, source: 'export const isSubscribed = null, setStatus = null, setPriority = null, setAssignee = null, setProject = null' }
    return next(url, context)
  },
})
const { activityGroups, boardCreated, lastActivity } = await import('./model.ts')
hooks.deregister()

const today = new Date(2027, 0, 15)
const at = new Date(2027, 0, 12, 9, 30).toISOString()
const issue: Issue = { id: 'A-1', team: null, title: 'Report', status: 'todo', priority: 'none', creator: null, assignee: null, labels: [] }

test('a synced comment groups the issue under the day it was posted', () => {
  const [row] = lastActivity([issue], { [issue.id]: [{ id: 'note', issue: issue.id, kind: 'comment', who: null, at }] }, today)
  assert.ok(row)
  assert.equal(row.note, 'Commented on Jan 12')
  assert.equal(activityGroups([issue], new Map([[issue.id, row]]), today)[0]?.label, '3 days ago')
})

test('a board card shows the creation date from sync or the original label', () => {
  assert.equal(boardCreated({ createdAt: at }, today), 'Created Jan 12')
  assert.equal(boardCreated({ createdAt: at, created: 'Jan 10' }, today), 'Created Jan 12')
  assert.equal(boardCreated({ createdAt: 'invalid', created: 'Jan 10' }, today), 'Created Jan 10')
  assert.equal(boardCreated({}, today), null)
})

test('an issue without a date stays undated after a dated issue', () => {
  const dated = { ...issue, id: 'A-2', createdAt: at, created: 'Jan 1' }
  const rows = lastActivity([issue, dated], { [issue.id]: [{ id: 'note', kind: 'event', who: null }] }, today)
  assert.deepEqual(rows.map(row => row.at?.toISOString() ?? null), [at, null])
  assert.ok(!rows[1]?.note)
})

test('a clock label alone leaves activity in No date', () => {
  const [row] = lastActivity([issue], { [issue.id]: [{ id: 'note', kind: 'comment', who: null, time: '9:30 AM' }] }, today)
  assert.ok(row)
  assert.equal(row.at, null)
  assert.equal(activityGroups([issue], new Map([[issue.id, row]]), today)[0]?.label, 'No date')
})

test('activity uses the reply timestamp before its clock label and keeps older date labels', () => {
  const replies = [{ id: 'reply', who: 'author', text: 'Ready', at, time: '9:30 AM' }]
  const [row] = lastActivity([{ ...issue, created: 'Jan 8' }], { [issue.id]: [{ id: 'note', kind: 'comment', who: null, time: 'Jan 9', replies }] }, today)
  assert.equal(row?.at?.toISOString(), at)
  assert.equal(lastActivity([{ ...issue, created: 'Jan 8' }], {}, today)[0]?.note, 'Created on Jan 8')
})

test('the timeline uses the timestamp first and keeps a label when the timestamp is unavailable', () => {
  assert.equal(feedTime({ at, time: 'Jan 1' }, today), 'Jan 12, 9:30 AM')
  assert.equal(feedTime({ at: 'invalid', time: 'Jan 1' }, today), 'Jan 1')
  assert.equal(feedTime({ time: 'Jan 1' }, today), 'Jan 1')
  assert.equal(feedTime({}, today), '')
})
