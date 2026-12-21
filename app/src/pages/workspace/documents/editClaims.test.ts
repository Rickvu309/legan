import test from 'node:test'
import assert from 'node:assert/strict'
import { createEditClaims } from './editClaims.ts'

test('the first surface on a document edits it and a second one does not', () => {
  const claims = createEditClaims()
  const first = {}, second = {}
  assert.equal(claims.claim('doc-a', first), true)
  assert.equal(claims.claim('doc-a', second), false)
  assert.equal(claims.holder('doc-a'), first)
  assert.equal(claims.claim('doc-a', first), true, 'claiming again keeps it')
})

test('each document has its own editor', () => {
  const claims = createEditClaims()
  const first = {}, second = {}
  assert.equal(claims.claim('doc-a', first), true)
  assert.equal(claims.claim('doc-b', second), true)
})

test('only the holder can release, and then the next surface can claim', () => {
  const claims = createEditClaims()
  const first = {}, second = {}
  claims.claim('doc-a', first)
  claims.release('doc-a', second)
  assert.equal(claims.holder('doc-a'), first, 'a surface that never held it cannot free it')
  claims.release('doc-a', first)
  assert.equal(claims.holder('doc-a'), null)
  assert.equal(claims.claim('doc-a', second), true)
})

test('listeners hear a claim and a release, not a refused claim', () => {
  const claims = createEditClaims()
  const heard: unknown[] = []
  const stop = claims.subscribe(() => heard.push(claims.holder('doc-a')))
  const first = {}, second = {}
  claims.claim('doc-a', first)
  claims.claim('doc-a', second)
  claims.release('doc-a', first)
  assert.deepEqual(heard, [first, null])
  stop()
  claims.claim('doc-a', second)
  assert.equal(heard.length, 2, 'an unsubscribed listener hears nothing')
})
