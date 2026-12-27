import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ORDER, SYNCED, VALUES } from './keys.ts'
import { changes, isSyncedKey } from './records.ts'

test('the first occurrence of each id determines the record and its order in every collection', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second' }
  const duplicate = { id: 'a', title: 'Ignored' }
  const prev = [a, b, duplicate]
  for (const key of Object.keys(SYNCED).filter(isSyncedKey)) {
    if (SYNCED[key] !== 'records') continue
    const edited = { ...b, title: 'Edited' }
    assert.deepEqual(changes(key, prev, [a, edited, duplicate]), [{ op: 'patch', collection: key, id: 'b', data: { title: 'Edited' } }])
    assert.deepEqual(changes(key, prev, [a, b, { ...duplicate, title: 'Edited' }]), [])
    assert.deepEqual(changes(key, prev, [{ ...a, id: 'b' }, b, duplicate]), [
      { op: 'patch', collection: key, id: 'b', data: { title: 'First' } },
      { op: 'patch', collection: key, id: 'a', data: { title: 'Ignored' } },
      { op: 'put', collection: ORDER, id: key, data: { ids: ['b', 'a'] } },
    ])
  }
})

test('editing one favorite still sends the whole array', () => {
  const a = { kind: 'issue', id: 'a' }
  const b = { kind: 'team', id: 'b' }
  const next = [a, { ...b, label: 'Design' }]
  assert.deepEqual(changes('favorites', [a, b], next), [{ op: 'put', collection: VALUES, id: 'favorites', data: { value: next } }])
})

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
