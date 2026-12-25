import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inOrder, type Placed } from './standing.ts'

const result = (id: string, after: string[] = [], more: Partial<Placed> = {}): Placed => ({ id, run: 'run', status: 'failed', recordedAt: '2027-01-01T00:00:00.000Z', after, ...more })
const idsOf = (list: readonly Placed[]) => inOrder(list).map(one => one.id)

test('a result that another one follows comes after it, also when results name each other, themselves or nothing', () => {
  assert.deepEqual(idsOf([result('a'), result('b', ['a']), result('c', ['b'])]), ['c', 'b', 'a'])
  assert.deepEqual(idsOf([result('c'), result('b', ['c']), result('a', ['b', 'gone'])]), ['a', 'b', 'c'])
  assert.deepEqual(idsOf([result('a', ['b']), result('b', ['a']), result('c', ['c'])]), ['c', 'b', 'a'])
  assert.deepEqual(idsOf([result('a'), result('a'), result('b', ['a'])]), ['b', 'a', 'a'])
})

test('results that don’t follow each other come newest first, and one with no time of its own comes before the others', () => {
  assert.deepEqual(idsOf([result('a'), result('b')]), ['b', 'a'])
  assert.deepEqual(idsOf([result('a', [], { at: '2026-01-02T00:00:00.000Z' }), result('b', [], { at: '2026-01-01T00:00:00.000Z' }), result('c')]), ['c', 'a', 'b'])
})

test('the order of results reads each result once', () => {
  let reads = 0
  const counted = (one: Placed, after: string[]): Placed => Object.defineProperty(one, 'after', { get: () => (reads++, after) })
  const readsOf = (count: number) => {
    reads = 0
    assert.equal(inOrder(Array.from({ length: count }, (_, i) => counted(result(`r${i}`), i ? [`r${i - 1}`] : []))).length, count)
    return reads
  }
  assert.deepEqual([readsOf(20), readsOf(200)], [20, 200])
})
