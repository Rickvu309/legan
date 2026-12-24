import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context)
    if (!url.endsWith('/data/seed.ts')) return loaded
    return { ...loaded, source: String(loaded.source).replace(/TODAY = '[^']+'/, `TODAY = '2026-12-29'`) }
  },
})
const { dueFields, todayISO } = await import('../../lib/issueFields.ts')
const { matchingRows } = await import('./viewRules.ts')

const due = (id: string, day: string) => ({ id, status: 'todo', dueSort: dueFields(day).dueSort })

test('in the last week of 2026 an issue with no due date matches no due rule', () => {
  assert.equal(todayISO(), '2026-12-29')
  const rows = [{ id: 'none', status: 'todo', dueSort: null }, { id: 'unset', status: 'todo' }, due('monday', '2026-12-28'), due('today', '2026-12-29'), due('sunday', '2027-01-03'), due('next', '2027-01-04')]
  const ids = (rule: string) => matchingRows(rows, ['due:' + rule], 'me').map(row => row.id)
  assert.deepEqual(ids('week'), ['today', 'sunday'])
  assert.deepEqual(ids('overdue'), ['monday'])
  assert.deepEqual(ids('month'), ['monday', 'today'])
})
