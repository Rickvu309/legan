import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isWatched, notedWith, onlyWatched, readAs, type NotedKinds } from './watched.ts'

const none = new Set<string>()
const one = new Set(['a'])

test('a listed record that is noted again stays as it was, and one that a turn read stays read', () => {
  const listed = notedWith({ given: [], kinds: null }, { ids: ['a', 'b'], watched: one, kinds: { a: ['issues'], b: ['documents'] } })
  assert.deepEqual(listed, { a: ['issues', 'watched'], b: ['documents'] })
  assert.deepEqual(notedWith({ given: ['a', 'b'], kinds: listed }, { ids: ['a', 'b'], watched: one, kinds: { a: ['issues'], b: ['documents'] } }), listed)
  assert.deepEqual(notedWith({ given: ['a', 'b'], kinds: listed }, { ids: ['b'], watched: new Set(['b']) }), listed)
})

test('a listed record that the turn reads later counts as read from then on', () => {
  const listed: NotedKinds = { a: ['issues', 'watched'] }
  const read = notedWith({ given: ['a'], kinds: listed }, { ids: ['a'], watched: none })
  assert.deepEqual(read, { a: ['issues'] })
  assert.deepEqual(notedWith({ given: ['a'], kinds: read }, { ids: ['a'], watched: one }), read)
  assert.deepEqual(notedWith({ given: ['a'], kinds: { a: ['watched'] } }, { ids: ['a'], watched: none }), {})
})

test('a record that an earlier server noted without kinds stays read', () => {
  assert.equal(notedWith({ given: ['a'], kinds: null }, { ids: ['a'], watched: one }), null)
  assert.deepEqual(notedWith({ given: [], kinds: null }, { ids: ['a'], watched: one }), { a: ['watched'] })
})

test('the kinds of a record are given without the word for a listed one', () => {
  const kinds: NotedKinds = { a: ['issues', 'watched'], b: ['documents'] }
  assert.deepEqual([readAs(kinds, 'a'), readAs(kinds, 'b'), readAs(kinds, 'c'), readAs(null, 'a')], [['issues'], ['documents'], undefined, undefined])
  assert.deepEqual([isWatched(kinds, 'a'), isWatched(kinds, 'b'), isWatched(null, 'a')], [true, false, false])
})

test('a record is only listed when no turn of the chat read it', () => {
  const listed = { given: ['a', 'b'], kinds: { a: ['watched'], b: ['issues', 'watched'] } satisfies NotedKinds, read: [] }
  assert.deepEqual([...onlyWatched([listed])], ['a', 'b'])
  assert.deepEqual([...onlyWatched([listed, { given: ['a'], kinds: null, read: [] }])], ['b'])
  assert.deepEqual([...onlyWatched([listed, { given: [], kinds: null, read: ['b'] }])], ['a'])
})
