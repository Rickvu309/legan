import assert from 'node:assert/strict'
import test from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { applyFilters, dueBounds, filterCounts, type ReviewIndex } from './issueFilters.ts'

const { today, monthStart, monthEnd } = dueBounds()
const issue: Issue = { id: 'A-1', team: 'a', title: 'Send brief', status: 'todo', priority: 'high', assignee: 'me', creator: 'you', labels: ['a', 'a', 'b'], project: 'p', dueSort: today }
const issues: Issue[] = [
  issue,
  { ...issue, id: 'A-2', status: 'done', assignee: null, creator: null, priority: '', labels: [], project: null, dueSort: monthStart - 1 },
  { ...issue, id: 'B-1', team: 'b', draft: true, labels: ['b'], dueSort: monthEnd + 10 },
  { ...issue, id: 'B-2', team: 'b', dueSort: null },
]
const reviews: ReviewIndex = new Map([
  ['A-1', { by: 'you', states: new Set(['ready', 'waiting']) }],
  ['B-1', { by: null, states: new Set(['drafting']) }],
])

test('each menu option counts the issues its filter would select, once per issue', () => {
  const expected = {
    team: { a: 2, b: 2 }, status: { todo: 3, done: 1 }, priority: { high: 3, none: 1 },
    owner: { me: 3, none: 1 }, prepared: { you: 1, legan: 1, me: 1 }, creator: { you: 3 },
    review: { ready: 1, waiting: 1, drafting: 1 }, labels: { a: 2, b: 3 }, project: { p: 3, none: 1 },
    due: { week: 1, month: 1, overdue: 1, later: 1, none: 1 },
  }
  const counts = filterCounts(issues, Object.keys(expected), reviews)
  for (const [field, options] of Object.entries(expected)) {
    assert.deepEqual(Object.fromEntries(counts.get(field)!), options, field)
    for (const [value, n] of Object.entries(options)) {
      assert.equal(applyFilters(issues, [{ field, values: [value] }], reviews).length, n)
    }
  }
})

test('empty lists and hidden fields have no counts', () => {
  assert.equal(filterCounts([], ['labels']).get('labels')?.size, 0)
  assert.equal(filterCounts(issues, ['owner']).has('review'), false)
  assert.equal(filterCounts(issues, ['review']).get('review')?.size, 0)
  assert.equal(applyFilters(issues, []), issues)
})

test('active filters narrow results while option counts still describe the full list', () => {
  const active = [
    { field: 'text', values: ['a-', 'BRIEF'] },
    { field: 'labels', values: ['b', 'c'] },
    { field: 'status', values: ['done'], not: true },
  ]
  assert.deepEqual(applyFilters(issues, active), [issue])
  assert.equal(filterCounts(issues, ['labels']).get('labels')?.get('b'), 3)
})

test('menu totals agree with independent single-option filters across date boundaries and missing reviews', () => {
  const { weekEnd } = dueBounds()
  const days = [null, monthStart - 1, monthStart, today - 1, today, weekEnd, weekEnd + 1, monthEnd, monthEnd + 1]
  const rows = days.flatMap(dueSort => ['todo', 'done', 'canceled'].flatMap(status =>
    issues.map(one => ({ ...one, dueSort, status }))))
  const options = {
    team: ['a', 'b'], status: ['todo', 'done', 'canceled'], priority: ['high', 'none'],
    owner: ['me', 'none'], prepared: ['you', 'legan', 'me', 'none'], creator: ['you', 'legan'],
    review: ['waiting', 'ready', 'input', 'drafting', 'approved'], labels: ['a', 'b'],
    project: ['p', 'none'], due: ['week', 'month', 'overdue', 'later', 'none'],
  }
  for (const index of [undefined, reviews]) {
    const counts = filterCounts(rows, Object.keys(options), index)
    for (const [field, values] of Object.entries(options)) {
      for (const value of [...values, 'missing']) {
        const expected = applyFilters(rows, [{ field, values: [value] }], index).length
        assert.equal(counts.get(field)?.get(value) ?? 0, expected, field + ' ' + value)
      }
    }
  }
})

test('hidden review fields do not read the index and visible fields share one lookup per issue', () => {
  const index = new Map(reviews)
  let reads = 0
  index.get = id => { reads++; return reviews.get(id) }
  filterCounts(issues, ['labels', 'due', 'status'], index)
  assert.equal(reads, 0)
  filterCounts(issues, ['prepared', 'review', 'labels'], index)
  assert.equal(reads, issues.length)
})
