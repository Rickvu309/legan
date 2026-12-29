import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'

const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: "export { findsIn } from './foundations/fold.ts'; export const STATUSES = [], PRIORITIES = [], LABEL_COLORS = [], formatDate = String, toast = (_, { onAction }) => { globalThis.undoShown = onAction }" }
    return next(url, context)
  },
})
const { moveToGroup, visibleIssues } = await import('./model.ts')
const { getState, insert, patch, update } = await import('../../lib/store.ts')
const { seed } = await import('../../data/seed.ts')
hooks.deregister()

const issue = (id: string, more: Partial<Issue> = {}): Issue => ({ id, team: 'fin', title: id, status: 'done', priority: 'none', assignee: null, creator: null, labels: [], ...more })
const shown = (issues: Issue[], completed: string, completedByRecency = false) => visibleIssues(issues, { filters: [], prefs: { completed, completedByRecency, ordering: 'title', orderDirection: 'asc' }, team: true }).map(i => i.id)
const onDay = (month: number, day: number) => new Date(2027, month - 1, day, 10).toISOString()
const get = (id: string) => getState().issues.find(i => i.id === id)!

beforeEach(t => {
  (t as import('node:test').TestContext).mock.timers.enable({ apis: ['Date'], now: new Date(2027, 2, 1, 9) })
  update({ issues: [] })
})

test('Completed issues goes by the day an issue was finished and not by its due date', () => {
  const issues = [
    issue('A-today', { finishedAt: onDay(3, 1), dueSort: 1 }), issue('B-yesterday', { finishedAt: onDay(2, 28) }), issue('C-week', { finishedAt: onDay(2, 22) }),
    issue('D-eight-days', { finishedAt: onDay(2, 21), dueSort: 63 }), issue('E-month', { finishedAt: onDay(1, 30) }), issue('F-older', { finishedAt: onDay(1, 29) }), issue('G-open', { status: 'todo' }),
  ]
  assert.deepEqual(shown(issues, 'day'), ['A-today', 'B-yesterday', 'G-open'])
  assert.deepEqual(shown(issues, 'week'), ['A-today', 'B-yesterday', 'C-week', 'G-open'])
  assert.deepEqual(shown(issues, 'month'), ['A-today', 'B-yesterday', 'C-week', 'D-eight-days', 'E-month', 'G-open'])
  assert.deepEqual(shown(issues, 'none'), ['G-open'])
})

test('a finished issue without a time shows under Past day, week and month', () => {
  for (const completed of ['all', 'day', 'week', 'month']) assert.deepEqual(shown([issue('A', { dueSort: 1 })], completed), ['A'], completed)
  assert.deepEqual(shown([issue('A')], 'none'), [])
})

test('ordered by recency, finished issues without a time come after the ones with a time', () => {
  const issues = [issue('A'), issue('B', { finishedAt: onDay(2, 3) }), issue('C'), issue('D', { finishedAt: onDay(2, 5) })]
  assert.deepEqual(shown(issues, 'all', true), ['D', 'B', 'A', 'C'])
})

test('without a server the page writes when an issue was finished and last changed', () => {
  const now = new Date().toISOString()
  insert('issues', issue('A', { status: 'todo' }))
  patch('issues', 'A', { subscribed: true })
  assert.deepEqual([get('A').finishedAt, get('A').changedAt], [undefined, undefined])
  patch('issues', 'A', { status: 'done' })
  assert.deepEqual([get('A').finishedAt, get('A').changedAt], [now, now])
  patch('issues', 'A', { status: 'todo' })
  assert.equal('finishedAt' in get('A'), false)
})

test('Undo of several reopened issues gives each the time it was finished', () => {
  update({ ...seed(), issues: [issue('A', { finishedAt: onDay(2, 3) }), issue('B', { finishedAt: onDay(2, 5) }), issue('C')] })
  moveToGroup(['A', 'B', 'C'], 'status', 'todo')
  assert.deepEqual(getState().issues.map(i => i.finishedAt), [undefined, undefined, undefined])
  ;(globalThis as unknown as { undoShown: () => void }).undoShown()
  assert.deepEqual(getState().issues.map(i => [i.status, i.finishedAt]), [['done', onDay(2, 3)], ['done', onDay(2, 5)], ['done', new Date().toISOString()]])
})
