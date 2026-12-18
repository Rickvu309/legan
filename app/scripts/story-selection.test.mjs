import test from 'node:test'
import assert from 'node:assert/strict'
import { narrow, readSelection, why } from './story-selection.mjs'

const entries = [
  { id: 'atoms-button--playground', type: 'story', importPath: './src/Button.stories.jsx' },
  { id: 'atoms-button--docs', type: 'docs', importPath: './src/Button.stories.jsx' },
  { id: 'atoms-chip--default', type: 'story', importPath: './src/Chip.stories.jsx' },
  { id: 'atoms-chip--docs', type: 'docs', importPath: './src/Chip.stories.jsx' },
  { id: 'introduction-overview--docs', type: 'docs', importPath: './src/Intro.mdx' },
]

test('no selection, or a full one, keeps every entry', () => {
  assert.equal(readSelection(''), null)
  assert.equal(readSelection('null'), null)
  assert.deepEqual(narrow(entries, null), entries)
  assert.deepEqual(narrow(entries, readSelection('{"all":true,"reason":"x"}')), entries)
})

test('a selection keeps the entries of its story files, and every docs page when it says so', () => {
  const files = { all: false, files: ['./src/Chip.stories.jsx'], docs: false, because: ['src/Chip.jsx'], total: 3 }
  assert.deepEqual(narrow(entries, files).map(e => e.id), ['atoms-chip--default', 'atoms-chip--docs'])
  assert.deepEqual(narrow(entries, { ...files, docs: true }).map(e => e.id), ['atoms-button--docs', 'atoms-chip--default', 'atoms-chip--docs', 'introduction-overview--docs'])
  assert.deepEqual(narrow(entries, { ...files, files: [] }), [])
})

test('a malformed selection fails loudly instead of running nothing', () => {
  assert.throws(() => readSelection('{"files":"x"}'), /holds no story selection/)
  assert.throws(() => readSelection('{'))
})

test('the reason names the changed files or the fail-safe', () => {
  assert.equal(why(null), 'no selection was passed, so every entry runs')
  assert.equal(why({ all: true, reason: 'ci/run.mjs changed' }), 'every entry runs, because ci/run.mjs changed')
  assert.equal(why({ all: false, files: ['a'], docs: true, because: ['x.jsx'], total: 2 }), '1 story file and every docs page, selected by x.jsx')
})
