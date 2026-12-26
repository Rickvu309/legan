import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sortBy } from './kit/lists.ts'
import { personNamesById } from './personNames.ts'

const people = [
  { id: 'a', name: 'Zoë' }, { id: 'b', name: 'Ali' }, { id: 'c', name: 'Zoë' },
  { id: 'a', name: 'Aba' }, { id: 'd', name: '' }, { id: 'd', name: 'Dee' },
]

test('person names keep the first match even when the display name is empty', () => {
  const names = personNamesById(people)
  assert.equal(names.get('a'), 'Zoë')
  assert.equal(names.get('d'), '')
  assert.equal(names.get('missing'), undefined)
  assert.equal(names.get(null), undefined)
})

test('lead and owner sorts preserve ties and missing names in either direction', () => {
  const ids = ['a', null, 'b', 'missing', 'c', 'd']
  const names = personNamesById(people)
  for (const [key, fallback] of [['lead', '~'], ['owner', '']] as const) {
    for (const dir of ['asc', 'desc']) {
      const expected = sortBy(ids, { key, dir }, { [key]: id => people.find(p => p.id === id)?.name || fallback })
      assert.deepEqual(sortBy(ids, { key, dir }, { [key]: id => names.get(id) || fallback }), expected)
    }
  }
})
