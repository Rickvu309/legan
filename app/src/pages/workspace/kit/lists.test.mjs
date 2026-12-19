import test from 'node:test'
import assert from 'node:assert/strict'
import { slug } from './lists.js'

test('a list slug keeps the words of its name and its own fallback and suffix', () => {
  assert.equal(slug('Đối tác'), 'doi-tac')
  assert.equal(slug('UI'), 'ui')
  assert.equal(slug('!!!'), 'item')
  assert.equal(slug('UI', ['ui', 'ui-2']), 'ui-3')
})
