import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import type { Issue } from '../../../../shared/index.ts'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: "export { findsIn } from './foundations/fold.ts'" }
    const loaded = nextLoad(url, context)
    if (!url.endsWith('/data/seed.ts')) return loaded
    return { ...loaded, source: String(loaded.source).replace(/TODAY = '[^']+'/, `TODAY = '2027-01-01'`) }
  },
})
const { dueFields, todayISO } = await import('../../lib/issueFields.ts')
const { applyFilters, byDueDate } = await import('./issueFilters.ts')

const issue = (id: string, day: string | null): Issue => ({ id, team: null, title: id, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], ...dueFields(day) })
const ids = (issues: readonly Issue[]) => issues.map(one => one.id)

test('in the week of 1 January 2027 an issue with no due date is only in No due date', () => {
  assert.equal(todayISO(), '2027-01-01')
  const issues = [issue('ISS-1', null), issue('ISS-2', '2026-12-31'), issue('ISS-3', '2027-01-01'), issue('ISS-4', '2027-01-03'), issue('ISS-5', '2027-01-04')]
  const due = (value: string) => ids(applyFilters(issues, [{ field: 'due', values: [value] }]))
  assert.deepEqual(['none', 'overdue', 'week', 'later', 'month'].map(due), [['ISS-1'], ['ISS-2'], ['ISS-3', 'ISS-4'], ['ISS-5'], ['ISS-3', 'ISS-4', 'ISS-5']])
})

test('an issue with no due date comes after every issue with one, however far away', () => {
  const issues = [issue('ISS-1', null), issue('ISS-2', '2035-06-30'), issue('ISS-3', null), issue('ISS-4', '2026-12-31')]
  assert.deepEqual(ids(issues.toSorted(byDueDate)), ['ISS-4', 'ISS-2', 'ISS-1', 'ISS-3'])
})
