import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { arrange, foldId, unfolded, countsOf, nested, placeBefore, siblingBefore, stepOver, type OrderFacts } from './arrange.ts'
import type { OrderRow } from './row.ts'

const row = (n: number, extra: Partial<OrderRow> = {}, order?: number): OrderRow => ({
  id: `w${n}`, key: `WO-${n}`, name: `Work ${n}`, order: { order } as OrderRow['order'], stage: 'draft', state: null, words: 'Draft', short: 'Draft', group: 'Draft', tone: 'neutral', why: null, conflict: null, priority: 'none', assignee: null, phase: null, labels: [], type: 'build',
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

test('search ignores accents, so Vietnamese titles are found without them', () => {
  assert.deepEqual(shape([row(1, { name: 'Đối chiếu công nợ' }), row(2)], view({ group: 'none' }), 'doi cong no'), [['All work orders', 'WO-1']])
})

test('a child follows its parent inside a group, and stands alone when the parent is elsewhere', () => {
  const parent = { id: 'w3', key: 'WO-3', name: '' }
  const { rows, depth } = nested([row(1, { parent }), row(2), row(3)])
  assert.equal(rows.map(one => one.id).join(' '), 'w2 w3 w1')
  assert.equal(depth.get('w1'), 1)
  assert.equal(nested([row(1, { parent }), row(2)]).depth.get('w1'), 0)
})

test('an option counts what the other filters leave', () => {
  const rows = [row(1, { priority: 'high', phase: 'p2' }), row(2, { priority: 'low', phase: 'p2' }), row(3, { priority: 'high' })]
  const count = countsOf('phase', rows, view({ filters: [{ field: 'priority', values: ['high'] }, { field: 'phase', values: ['p1'] }] }), '', facts)
  assert.deepEqual(['p2', '@current', 'none', 'p1'].map(count), [1, 1, 1, 0])
})

test('counts include each matching order once per value, even with repeated links or filters', () => {
  const rows = [
    row(1, { name: 'Đối chiếu', labels: ['l1', 'l2', 'l1'], requirements: ['a', 'b', 'a'] }),
    row(2, { name: 'Đối soát', labels: ['l1'], requirements: ['b'] }),
    row(3, { name: 'Đối soát', priority: 'low', requirements: ['a'] }),
    row(4, { requirements: ['b'] }),
    row(5, { name: 'Đối chiếu' }),
  ]
  const filters = view({ filters: [{ field: 'requirement', values: ['a'] }, { field: 'priority', values: ['none'] }, { field: 'requirement', values: ['b'] }] })
  assert.deepEqual(['a', 'b', 'none', 'missing'].map(countsOf('requirement', rows, filters, 'doi', facts)), [1, 2, 1, 0])
  assert.deepEqual(['l1', 'l2', 'none'].map(countsOf('label', rows, filters, 'doi', facts)), [1, 1, 0])
})

test('moving phase counts sum the orders across matching phases', () => {
  const rows = [row(1, { phase: 'p1' }), row(2, { phase: 'p2' }), row(3, { phase: 'p2' }), row(4)]
  const count = countsOf('phase', rows, view(), '', { ...facts, today: '2027-02-01' })
  assert.deepEqual(['@past', '@previous', '@upcoming', '@next', 'none'].map(count), [3, 2, 0, 0, 1])
})

test('a step moves a row past its neighbour in the group, also when other groups lie between them', () => {
  const rows = [row(1), row(2, { phase: 'p1' }), row(3), row(4, { phase: 'p1' }), row(5)]
  const group = [rows[0]!, rows[2]!, rows[4]!]
  const order = (id: string, by: 1 | -1) => {
    const places = stepOver(rows, group, id, by)!.places
    const at = (one: OrderRow) => places.get(one.id) ?? Infinity
    return rows.toSorted((a, b) => at(a) - at(b)).filter(one => group.includes(one)).map(one => one.id).join(' ')
  }
  assert.equal(order('w1', 1), 'w3 w1 w5')
  assert.equal(order('w5', -1), 'w1 w5 w3')
  assert.equal(order('w3', 1), 'w1 w5 w3')
  assert.equal(stepOver(rows, group, 'w1', -1), null)
})

test('canceled work doesn’t count against a phase', () => {
  const [group] = arrange([row(1, { stage: 'delivered' }), row(2, { stage: 'canceled' }), row(3)], view({ group: 'none' }), '', facts).groups
  assert.deepEqual([group!.done, group!.counted, group!.rows.length], [1, 2, 3])
})

test('folding a parent hides everything below it, and a loop of parents hides nothing', () => {
  const under = (id: string) => ({ parent: { id, key: '', name: '' } })
  const rows = [row(1), row(2, under('w1')), row(3, under('w2')), row(4)]
  assert.deepEqual(unfolded(rows, [foldId('w1')]).map(one => one.id), ['w1', 'w4'])
  assert.deepEqual(unfolded(rows, [foldId('w2')]).map(one => one.id), ['w1', 'w2', 'w4'])
  assert.equal(unfolded([row(1, under('w2')), row(2, under('w1'))], []).length, 2)
})

test('a dropped row lands beside its own kind: after another parent’s children, and never outside its own parent', () => {
  const under = (id: string) => ({ parent: { id, key: '', name: '' } })
  const rows = [row(1), row(2, under('w1')), row(3, under('w1')), row(4), row(5)]
  assert.equal(siblingBefore(rows, rows[4]!, 'w4'), 'w4')
  assert.equal(siblingBefore(rows, rows[4]!, 'w3'), 'w4')
  assert.equal(siblingBefore(rows, rows[3]!, null), null)
  assert.equal(siblingBefore(rows, rows[2]!, 'w2'), 'w2')
  assert.equal(siblingBefore(rows, rows[1]!, 'w4'), 'w4')
  assert.equal(siblingBefore(rows, rows[1]!, 'w5'), undefined)
  assert.equal(siblingBefore(rows, rows[1]!, 'w1'), undefined)
  assert.equal(siblingBefore(rows, row(9), 'w2'), 'w4')
})
