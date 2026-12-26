import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pages } from './pages.mjs'

const GAP = /\[[A-Z][A-Z0-9 -]*: [^\]]*\]/g

const gapsIn = text => text.match(GAP) ?? []

test('a gap is a word in capitals with what belongs there, in brackets', () => {
  assert.deepEqual(gapsIn('## v9, [DATE: the day it closes]'), ['[DATE: the day it closes]'])
  assert.deepEqual(gapsIn('[Quickstart](/get-started/quickstart), [API keys: how](/keys) and `[a]`'), [])
})

test('no page is published while a gap waits for its text', () => {
  assert.deepEqual(pages.flatMap(({ path, text }) => gapsIn(text).map(gap => `${path}: ${gap}`)), [])
})
