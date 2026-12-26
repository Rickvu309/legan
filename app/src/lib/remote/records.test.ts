import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SyncedKey } from '../../../../shared/index.ts'
import { SYNCED, VALUES } from './keys.ts'
import { changes } from './records.ts'

test('editing one issue copies the patch and uses a full put when a field is removed', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second', labels: ['one'], status: 'todo' }
  const c = { id: 'c', title: 'Third' }
  const prev = [a, b, c]
  const labels = ['two']
  const result = changes('issues', prev, [a, { ...b, labels }, c])
  labels.push('later')
  assert.deepEqual(result, [{ op: 'patch', collection: 'issues', id: 'b', data: { labels: ['two'] } }])
  assert.deepEqual(changes('issues', prev, [a, { ...b, status: undefined }, c]), [
    { op: 'put', collection: 'issues', id: 'b', data: { id: 'b', title: 'Second', labels: ['one'] } },
  ])
  assert.deepEqual(changes('issues', prev, [a, { ...b, labels: ['one'], project: undefined }, c]), [])
})

test('edits in every record list match a full projection while array values stay whole', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second' }
  const c = { id: 'c', title: 'Third' }
  const edited = { ...b, title: 'New' }
  for (const key of Object.keys(SYNCED) as SyncedKey[]) {
    if (SYNCED[key] !== 'records') continue
    for (const tail of [c, b, { id: 1 }, null]) {
      const prev = [a, b, tail]
      for (const next of [[a, edited, tail], [a, { id: 'b' }, tail], [b, a, tail], [a, edited, c]]) {
        assert.deepEqual(changes(key, prev, next), changes(key, prev, [...next, null]), key)
      }
    }
  }
  assert.deepEqual(changes('favorites', [a, b], [a, edited]), [
    { op: 'put', collection: VALUES, id: 'favorites', data: { value: [a, edited] } },
  ])
})

test('only the first occurrence of a duplicate id defines the record', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second' }
  const duplicate = { id: 'a', title: 'Ignored' }
  const prev = [a, b, duplicate]
  assert.deepEqual(changes('issues', prev, [a, b, { ...duplicate, title: 'Edited' }]), [])
  const numeric = { id: 1, title: 'First' }
  const string = { id: '1', title: 'Ignored' }
  assert.deepEqual(changes('issues', [numeric, string], [numeric, { ...string, title: 'Edited' }]), [])
  assert.deepEqual(changes('issues', prev, [{ ...a, title: 'Changed' }, b, { ...duplicate, title: 'Edited' }]), [
    { op: 'patch', collection: 'issues', id: 'a', data: { title: 'Changed' } },
  ])
})

test('issue edits, replacements and moves match a full projection with an extra ignored row', () => {
  const a = { id: '1', name: 'First' }
  const b = { id: '2', name: 'Second' }
  for (const tail of [a, b, { id: '3' }, { id: 1 }, null, undefined, {}, 'bad']) {
    const prev = [a, b, tail]
    for (const first of [a, { ...a }, { ...a, name: 'Changed' }, { id: '1' }, b, null]) {
      for (const middle of [b, a, { ...b, name: 'Changed' }]) {
        for (const last of [tail, a, { ...b, name: 'New' }, { id: '3', name: 'Added' }, { id: '4' }, null]) {
          const next = [first, middle, last]
          assert.deepEqual(changes('issues', prev, next), changes('issues', prev, [...next, null]))
        }
      }
    }
  }
})
