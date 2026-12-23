import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byId } from './byId.ts'

test('a list is indexed once, and a new list gets a new index', () => {
  const list = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]
  assert.equal(byId(list).get('b')?.n, 2)
  assert.equal(byId(list), byId(list))
  assert.equal(byId([...list, { id: 'c', n: 3 }]).get('c')?.n, 3)
  assert.equal(byId(list).get('c'), undefined)
})
