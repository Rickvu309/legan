import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { arrange, placeBefore, type OrderFacts } from './arrange.ts'
import type { OrderRow } from './row.ts'

const row = (n: number, extra: Partial<OrderRow> = {}, order?: number): OrderRow => ({
  id: `w${n}`, key: `WO-${n}`, name: `Work ${n}`, order: { order } as OrderRow['order'], stage: 'draft', state: null, words: 'Draft', short: 'Draft', group: 'Draft', tone: 'neutral', priority: 'none', assignee: null, phase: null, labels: [], type: 'build',
  parent: null, blueprint: null, requirements: [], pull: null, waitsFor: [], blocks: [], children: { total: 0, done: 0 }, created: `2027-01-0${n}`, updated: `2027-01-0${n}`, ...extra,
})
const phase = (n: number, start: string | null, end: string | null) => ({ id: `p${n}`, project: 'x', name: `Phase ${n}`, start, end, order: n })
const facts: OrderFacts = {
  phases: [phase(1, '2026-12-01', '2026-12-31'), phase(2, '2027-01-01', '2027-01-31'), phase(3, '2027-02-01', '2027-02-28')],
  people: [{ id: 'an', name: 'An' }], labels: [{ id: 'l1', name: 'Email', color: '#000' }], blueprints: [], today: '2027-01-13',
}
const view = (extra: Partial<WorkOrdersView> = {}): WorkOrdersView => ({ show: 'table', group: 'phase', sort: 'manual', direction: 'asc', children: true, columns: {}, filters: [], closed: [], ...extra })
const shape = (rows: OrderRow[], v: WorkOrdersView, search = '') => arrange(rows, v, search, facts).groups.map(one => [one.label, one.rows.map(r => r.key).join(' ')])

test('phases stay as groups when empty, work without a phase comes last, and a deleted phase counts as none', () => {
  assert.deepEqual(shape([row(1, { phase: 'p2' }), row(2), row(3, { phase: 'gone' })], view()), [['Phase 1', ''], ['Phase 2', 'WO-1'], ['Phase 3', ''], ['No phase', 'WO-2 WO-3']])
  assert.deepEqual(shape([row(1, { phase: 'p2' }), row(2)], view(), 'work 1'), [['Phase 2', 'WO-1']])
})

test('a filter for the current phase follows the dates, and values of one field are alternatives', () => {
  const rows = [row(1, { phase: 'p1' }), row(2, { phase: 'p2', priority: 'high' }), row(3, { phase: 'p3', priority: 'low' }), row(4)]
  const keys = (...filters: WorkOrdersView['filters']) => shape(rows, view({ group: 'none', filters })).map(one => one[1]).join()
  assert.equal(keys({ field: 'phase', values: ['@current'] }), 'WO-2')
  assert.equal(keys({ field: 'phase', values: ['@past', 'none'] }), 'WO-1 WO-4')
  assert.equal(keys({ field: 'priority', values: ['high', 'low'] }, { field: 'phase', values: ['@upcoming'] }), 'WO-3')
  assert.equal(keys({ field: 'priority', values: [] }), 'WO-1 WO-2 WO-3 WO-4')
})

test('search takes a number, a key or words in any order', () => {
  const rows = [row(1, { name: 'Send the reminder' }), row(12, { name: 'Remind late payers' })]
  const found = (text: string) => shape(rows, view({ group: 'none' }), text).map(one => one[1]).join()
  assert.equal(found('1'), 'WO-1')
  assert.equal(found('wo-12'), 'WO-12')
  assert.equal(found('remind send'), 'WO-1')
  assert.equal(found('nothing'), '')
})

test('children can be left out', () => {
  assert.deepEqual(shape([row(1), row(2, { parent: { id: 'w1', key: 'WO-1', name: '' } })], view({ group: 'none', children: false })), [['All work orders', 'WO-1']])
})

const after = (rows: OrderRow[], id: string, before: string | null) => {
  const places = placeBefore(rows, id, before)
  const order = (one: OrderRow) => places.get(one.id) ?? one.order.order ?? Infinity
  return rows.toSorted((a, b) => order(a) - order(b)).map(one => one.id).join(' ')
}

test('dropping a row puts it exactly there, whether or not the rows had a place before', () => {
  const placed = [row(1, {}, 1), row(2, {}, 2), row(3, {}, 3)]
  const bare = [row(1), row(2), row(3), row(4)]
  const mixed = [row(1, {}, 1), row(2), row(3), row(4)]
  assert.equal(after(placed, 'w3', 'w1'), 'w3 w1 w2')
  assert.equal(after(placed, 'w1', 'w3'), 'w2 w1 w3')
  assert.equal(after(placed, 'w1', null), 'w2 w3 w1')
  assert.equal(placeBefore(placed, 'w1', 'w3').size, 1)
  assert.equal(after(bare, 'w4', 'w1'), 'w4 w1 w2 w3')
  assert.equal(after(bare, 'w1', 'w4'), 'w2 w3 w1 w4')
  assert.equal(after(bare, 'w1', null), 'w2 w3 w4 w1')
  assert.equal(after(mixed, 'w4', 'w3'), 'w1 w2 w4 w3')
  assert.equal(after(mixed, 'w1', 'w4'), 'w2 w3 w1 w4')
})
