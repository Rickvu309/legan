import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changes } from './records.ts'

test('record edits retain list order, omit unchanged fields and copy new values', () => {
  const a = { id: 'a', title: 'First', labels: ['one'], status: 'todo' }
  const b = { id: 'b', title: 'Second' }
  const c = { id: 'c', title: 'Third', status: 'done' }
  const labels = ['two']
  const result = changes('issues', [a, b, c], [{ ...a, labels }, { ...b, status: undefined }, { ...c, status: undefined }])
  labels.push('later')
  assert.deepEqual(result, [
    { op: 'patch', collection: 'issues', id: 'a', data: { labels: ['two'] } },
    { op: 'put', collection: 'issues', id: 'c', data: { id: 'c', title: 'Third' } },
  ])
})

test('only the first occurrence of a duplicate id defines the record', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second' }
  const duplicate = { id: 'a', title: 'Ignored' }
  const prev = [a, b, duplicate]
  assert.deepEqual(changes('issues', prev, [a, b, { ...duplicate, title: 'Edited' }]), [])
  assert.deepEqual(changes('issues', prev, [{ ...a, title: 'Changed' }, b, { ...duplicate, title: 'Edited' }]), [
    { op: 'patch', collection: 'issues', id: 'a', data: { title: 'Changed' } },
  ])
})

test('same-length lists produce the same mutations as a full projection with an extra ignored row', () => {
  const a = { id: '1', name: 'First' }
  const b = { id: '2', name: 'Second' }
  for (const tail of [a, b, { id: '3' }, { id: 1 }, null, undefined, {}, 'bad']) {
    const prev = [a, b, tail]
    for (const first of [a, { ...a }, { ...a, name: 'Changed' }, { id: '1' }, b, null]) {
      for (const last of [tail, a, { ...b, name: 'New' }, { id: '4' }, null]) {
        const next = [first, b, last]
        assert.deepEqual(changes('projects', prev, next), changes('projects', prev, [...next, null]))
      }
    }
  }
})
