import assert from 'node:assert/strict'
import test from 'node:test'
import type { IssueFilter } from '../../../../shared/index.ts'
import { keptFilters, overrideOf, viewChanges, withOverride } from './viewChanges.ts'

type Prefs = Parameters<typeof viewChanges>[1]

const DEFAULTS = {
  view: 'list', grouping: 'status', subGrouping: 'none', ordering: 'due', orderDirection: 'asc', completedByRecency: false,
  subIssues: true, completed: 'all', nested: 'matching',
  props: { id: true, status: true, owner: true, reviewer: false, priority: true, due: true, labels: true, project: false },
  collapsed: {},
}
const view = {
  id: 'v1',
  spec: [{ field: 'priority', values: ['high', 'urgent'] }],
  prefs: { ...DEFAULTS, grouping: 'priority' },
}
const list = (prefs?: Prefs | null, filters?: IssueFilter[] | null): { prefs: Record<string, Prefs>; filters: Record<string, IssueFilter[]> } => ({ prefs: prefs ? { 'view:v1': prefs } : {}, filters: filters ? { 'view:v1': filters } : {} })

test('a view with no local override has no changes', () => {
  assert.deepEqual(viewChanges(view, DEFAULTS, list()), { prefs: false, filters: false, any: false })
  assert.equal(viewChanges(view, DEFAULTS, undefined).any, false)
})

test('an override that only repeats the saved record and the defaults is not a change', () => {
  const prefs = { ...DEFAULTS, ...view.prefs }
  assert.equal(viewChanges(view, DEFAULTS, list(prefs, view.spec)).any, false)
})

test('a view saved before newer defaults existed is unchanged when the override fills them in', () => {
  const old = { id: 'v1', spec: [], prefs: { view: 'board', props: { id: true, status: true } } }
  const filled = { ...DEFAULTS, view: 'board', props: { id: true, status: true, reviewer: false, project: false } }
  assert.equal(viewChanges(old, DEFAULTS, list(filled)).any, false)
})

test('collapsing a group is not a change to the view', () => {
  const prefs = { ...DEFAULTS, ...view.prefs, collapsed: { 'priority:high': true } }
  assert.equal(viewChanges(view, DEFAULTS, list(prefs)).any, false)
})

test('a different layout, grouping or shown property is a display change', () => {
  const base = { ...DEFAULTS, ...view.prefs }
  assert.deepEqual(viewChanges(view, DEFAULTS, list({ ...base, view: 'board' })), { prefs: true, filters: false, any: true })
  assert.equal(viewChanges(view, DEFAULTS, list({ ...base, grouping: 'assignee' })).prefs, true)
  assert.equal(viewChanges(view, DEFAULTS, list({ ...base, props: { ...base.props, project: true } })).prefs, true)
})

test('filters compare by meaning, not by order or by an empty text filter', () => {
  const reordered = [{ field: 'priority', values: ['urgent', 'high'] }, { field: 'text', values: [''] }]
  assert.equal(viewChanges(view, DEFAULTS, list(null, reordered)).filters, false)
  assert.equal(viewChanges(view, DEFAULTS, list(null, [{ field: 'priority', values: ['high'] }])).filters, true)
  assert.equal(viewChanges(view, DEFAULTS, list(null, [{ field: 'priority', values: ['high', 'urgent'], not: true }])).filters, true)
  assert.equal(viewChanges(view, DEFAULTS, list(null, [])).filters, true)
})

test('a view with no saved filters is unchanged by an empty filter list', () => {
  const bare = { id: 'v1', prefs: {} }
  assert.equal(viewChanges(bare, DEFAULTS, list(null, [])).any, false)
})

test('keptFilters drops filters with no value', () => {
  assert.deepEqual(keptFilters([{ field: 'text', values: [''] }, { field: 'status', values: ['todo'] }]), [{ field: 'status', values: ['todo'] }])
})

test('withOverride removes and restores one scope without touching others', () => {
  const start = { prefs: { 'view:v1': { view: 'board' }, my: { view: 'list' } }, filters: { 'view:v1': [] } }
  const kept = overrideOf(start, 'view:v1')
  const cleared = withOverride(start, 'view:v1', {})
  assert.deepEqual(cleared, { prefs: { my: { view: 'list' } }, filters: {} })
  assert.deepEqual(withOverride(cleared, 'view:v1', kept), start)
})
