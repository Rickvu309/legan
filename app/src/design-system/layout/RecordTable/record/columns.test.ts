import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitColumns, moveColumn, orderColumns, placeColumns, tracksOf } from './columns.ts'

const columns = [{ key: 'name' }, { key: 'state', width: 148 }, { key: 'level', width: 124, foldBelow: 560 }, { key: 'more', width: 40, fixed: true }, { key: 'due' }]
const keys = (list: { key: string }[]) => list.map(column => column.key)

test('a saved order leaves fixed columns in place and drops unknown keys', () => {
  assert.deepEqual(keys(orderColumns(columns, ['due', 'gone', 'level', 'due', 'state'])), ['name', 'due', 'level', 'more', 'state'])
})

test('a column added after the order was saved lands behind its usual neighbour', () => {
  assert.deepEqual(keys(orderColumns(columns, ['due', 'state'])), ['name', 'due', 'state', 'more', 'level'])
})

test('a move never shifts the first or a fixed column', () => {
  assert.deepEqual(moveColumn(columns, 'due', { key: 'state', side: 'before' }), ['name', 'due', 'state', 'more', 'level'])
  assert.deepEqual(moveColumn(columns, 'state', { key: 'due', side: 'after' }), ['name', 'level', 'due', 'more', 'state'])
  assert.deepEqual(moveColumn(columns, 'name', { key: 'due', side: 'after' }), keys(columns))
})

test('hidden and folded columns are left out, but never the first', () => {
  const at = (width: number) => placeColumns(columns, { hidden: ['name', 'due'] }, width).map(item => item.column.key)
  assert.deepEqual(at(900), ['name', 'state', 'level', 'more'])
  assert.deepEqual(at(500), ['name', 'state', 'more'])
})

test('saved widths apply from 640 px, so a wide name never fills a phone', () => {
  const first = (width: number) => placeColumns(columns, { widths: { name: 700 } }, width)[0]!.track
  assert.equal(first(900), '700px')
  assert.equal(first(320), 'minmax(120px, 1fr)')
})

test('leftover space goes to a filler only when no column can grow', () => {
  const tracks = (widths: Record<string, number>) => tracksOf(placeColumns(columns.slice(0, 2), { widths }, 900), 900, true).columns
  assert.equal(tracks({}), 'minmax(160px, 1fr) 148px 0px 44px')
  assert.equal(tracks({ name: 300 }), '300px 148px minmax(0px, 1fr) 44px')
})

test('a phone gives the name what the other columns do not need', () => {
  const track = (minWidth?: number) => placeColumns([{ key: 'name' }, { key: 'state', width: 148, ...(minWidth && { minWidth }) }], undefined, 320)[1]!.track
  assert.equal(track(), '112px')
  assert.equal(track(130), '130px')
})

const fitted = (needs: Record<string, number>, width = 900, own?: Record<string, number>) => {
  const list = [{ key: 'name' }, { key: 'why', width: 240, minWidth: 200 }, { key: 'state', width: 170 }, { key: 'due', width: 88 }]
  return fitColumns(placeColumns(list, own && { widths: own }, width), new Map(Object.entries(needs)), width, true, own).map(item => item.width)
}

test('a column is no wider than its content needs, and the name takes the rest', () => {
  assert.deepEqual(fitted({ name: 800, why: 210, state: 120 }), [null, 210, 120, 88])
  assert.deepEqual(fitted({ name: 800, why: 90, state: 20 }), [null, 200, 72, 88])
})

test('a long column grows only with what the longest name leaves', () => {
  assert.deepEqual(fitted({ name: 300, why: 400, state: 120 }), [null, 348, 120, 88])
  assert.deepEqual(fitted({ name: 200, why: 400, state: 120 }), [null, 400, 120, 88])
  assert.deepEqual(fitted({ name: 500, why: 400, state: 120 }), [null, 240, 120, 88])
})

test('a width set by hand stays, and a narrow table keeps its own rules', () => {
  assert.deepEqual(fitted({ name: 300, why: 400, state: 120 }, 900, { why: 260 }), [null, 260, 120, 88])
  assert.deepEqual(fitted({ name: 300, why: 400, state: 120 }, 600), [null, 240, 170, 88])
})
