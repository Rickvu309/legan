import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endOrder, holdersOf, inTreeOrder, moved, patched, placeInSections, placeOf, treeOrder, type Branch, type Move, type Placed } from './place.ts'

const SECTIONS = ['overview', 'features']

const one = (n: number, more: Partial<Placed> = {}): Placed => ({ id: `r${n}`, key: `REQ-${n}`, section: 'features', parent: null, order: n, ...more })

const drawn = (items: Branch[]): string => items.map(item => item.id + (item.children.length ? `(${drawn(item.children)})` : '')).join(' ')
const shown = (records: Placed[]) => placeInSections(records, SECTIONS).map(section => drawn(section.items))

const after = (records: Placed[], move: Move) => {
  const patches = new Map(moved(records, move).map(({ id, fields }) => [id, fields]))
  return records.map(record => ({ ...record, ...patches.get(record.id) }))
}

test('a child shows under its parent, whatever its own section says', () => {
  assert.deepEqual(shown([one(1, { section: 'overview' }), one(2, { parent: 'r1' }), one(3)]), ['r1(r2)', 'r3'])
})

test('records sort by order, then by key, and the ones without an order come last', () => {
  assert.deepEqual(shown([one(4, { order: undefined }), one(10, { order: 1 }), one(9, { order: 1 }), one(3, { order: undefined })]), ['', 'r9 r10 r3 r4'])
})

test('a missing or archived parent leaves the child at the top of its own section', () => {
  assert.deepEqual(shown([one(1, { archivedAt: 'x' }), one(2, { parent: 'r1', section: 'overview' }), one(3, { parent: 'gone' }), one(4, { parent: 'r3' })]), ['r2', 'r3(r4)'])
})

test('a circle, a record that is its own parent and an unknown section lose nothing', () => {
  assert.deepEqual(shown([one(1, { parent: 'r2' }), one(2, { parent: 'r1' }), one(3, { parent: 'r3' }), one(4, { section: 'later' }), one(5, { parent: 'r1' })]), ['', 'r1 r2 r3 r4 r5'])
})

test('the order for J and K is the order on screen', () => {
  assert.deepEqual(treeOrder(placeInSections([one(1), one(2, { parent: 'r3' }), one(3, { section: 'overview' }), one(4, { parent: 'r2' })], SECTIONS)), ['r3', 'r2', 'r4', 'r1'])
})

test('a move between two records writes one midpoint', () => {
  assert.deepEqual(moved([one(1), one(2), one(3)], { id: 'r3', section: 'features', parent: null, before: 'r2' }), [{ id: 'r3', fields: { order: 1.5 } }])
})

test('a move to an end writes only the moved record', () => {
  const records = [one(1), one(2), one(3)]
  assert.deepEqual(moved(records, { id: 'r1', section: 'features', parent: null, before: null }), [{ id: 'r1', fields: { order: 4 } }])
  assert.deepEqual(moved(records, { id: 'r3', section: 'features', parent: null, before: 'r1' }), [{ id: 'r3', fields: { order: 0 } }])
})

test('without room or without orders the siblings are numbered again', () => {
  const tight = [one(1, { order: 1 }), one(2, { order: 1 }), one(3)]
  assert.deepEqual(shown(after(tight, { id: 'r3', section: 'features', parent: null, before: 'r2' })), ['', 'r1 r3 r2'])
  const none = [1, 2, 3, 4].map(n => one(n, { order: undefined }))
  assert.deepEqual(shown(after(none, { id: 'r4', section: 'features', parent: null, before: 'r2' })), ['', 'r1 r4 r2 r3'])
})

test('halving again and again never puts a record in the wrong place', () => {
  let records = [one(1), one(2), one(3)]
  for (let i = 0; i < 80; i++) {
    const [first, second, third] = placeInSections(records, SECTIONS)[1]!.items.map(item => item.id)
    records = after(records, { id: third!, section: 'features', parent: null, before: second! })
    assert.deepEqual(shown(records), ['', `${first} ${third} ${second}`])
  }
})

test('the section follows the moved record and everything inside it', () => {
  const records = [one(1), one(2, { parent: 'r1' }), one(3, { parent: 'r2' }), one(4, { section: 'overview' })]
  assert.deepEqual(moved(records, { id: 'r1', section: 'overview', parent: null, before: null }), [
    { id: 'r1', fields: { section: 'overview', order: 5 } }, { id: 'r2', fields: { section: 'overview' } }, { id: 'r3', fields: { section: 'overview' } },
  ])
})

test('a move into another record writes its parent', () => {
  assert.deepEqual(moved([one(1), one(2)], { id: 'r2', section: 'features', parent: 'r1', before: null }), [{ id: 'r2', fields: { parent: 'r1', order: 1 } }])
})

test('the same place writes nothing', () => {
  const records = [one(1), one(2), one(3, { parent: 'gone' })]
  assert.deepEqual(moved(records, { id: 'r1', section: 'features', parent: null, before: 'r2' }), [])
  assert.deepEqual(moved(records, { id: 'r3', section: 'features', parent: null, before: null }), [])
  assert.deepEqual(moved(records, { id: 'r2', section: 'features', parent: null, before: 'r2' }), [])
})

test('a record never moves into itself or into what it holds', () => {
  const records = [one(1), one(2, { parent: 'r1' }), one(3, { parent: 'r2' })]
  for (const parent of ['r1', 'r2', 'r3', 'gone']) assert.deepEqual(moved(records, { id: 'r1', section: 'features', parent, before: null }), [])
})

test('a move into a circle opens the circle', () => {
  const records = [one(1, { parent: 'r2' }), one(2, { parent: 'r1' }), one(3)]
  assert.deepEqual(shown(after(records, { id: 'r1', section: 'features', parent: 'r2', before: null })), ['', 'r2(r1) r3'])
  assert.deepEqual(shown(after(records, { id: 'r3', section: 'features', parent: 'r1', before: null })), ['', 'r1(r3 r2)'])
})

test('a new record goes to the end of its place', () => {
  assert.equal(endOrder([one(1), one(2), one(7, { section: 'overview' })], 'features', null), 3)
  assert.equal(endOrder([one(1), one(2, { order: undefined })], 'features', null), undefined)
  assert.equal(endOrder([one(1)], 'features', 'r1'), 1)
})

test('the documents above one are named from the top, and a circle ends', () => {
  const records = [one(1), one(2, { parent: 'r1' }), one(3, { parent: 'r2' }), one(4, { parent: 'r4' })]
  assert.deepEqual([holdersOf(records, 'r3').map(r => r.id), holdersOf(records, 'r1'), holdersOf(records, 'r4')], [['r1', 'r2'], [], []])
})

test('records follow the tree as a search for each would find them, without the ones that are archived or gone', () => {
  const records = [one(3), one(1), one(4, { parent: 'r1' }), one(2, { archivedAt: '2027-01-10' }), one(5, { section: 'overview' })]
  const sections = placeInSections(records, SECTIONS)
  const searched = (list: Placed[]) => treeOrder(sections).flatMap(id => list.filter(record => record.id === id))
  assert.deepEqual(inTreeOrder(sections, records), searched(records))
  assert.deepEqual(inTreeOrder(sections, records).map(record => record.id), ['r5', 'r1', 'r4', 'r3'])
  const without = records.filter(record => record.id !== 'r1')
  assert.deepEqual(inTreeOrder(sections, without), searched(without))
})

test('moving a record back to the place it had gives the same tree, with or without orders', () => {
  for (const order of [true, false]) {
    const plain = (n: number, more: Partial<Placed> = {}) => one(n, { ...more, ...(!order && { order: undefined }) })
    const records = [plain(1, { section: 'overview' }), plain(2), plain(3, { parent: 'r2' }), plain(4, { parent: 'r2' }), plain(5)]
    for (const move of [{ id: 'r3', section: 'overview', parent: 'r1', before: null }, { id: 'r2', section: 'overview', parent: null, before: 'r1' }, { id: 'r4', section: 'features', parent: 'r2', before: 'r3' }, { id: 'r5', section: 'features', parent: 'r4', before: null }]) {
      const from = placeOf(placeInSections(records, SECTIONS), move.id)!
      const there = patched(records, moved(records, move))
      assert.notDeepEqual(shown(there), shown(records))
      assert.deepEqual(shown(patched(there, moved(there, from))), shown(records))
    }
  }
})
