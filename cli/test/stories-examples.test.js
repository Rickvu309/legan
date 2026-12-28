import assert from 'node:assert/strict'
import test from 'node:test'
import { ALL, SLUGS, expected } from './stories-examples.js'

test('every generated template has its own Storybook stories, and the full list is those stories together', () => {
  assert.deepEqual(SLUGS, ['qa-collection', 'qa-issues', 'qa-settings', 'qa-table', 'qa-detail', 'qa-board'])
  assert.equal(new Set(ALL).size, ALL.length)
  assert.deepEqual(ALL, SLUGS.flatMap(expected))
  assert.ok(expected('qa-collection').includes('pages-feature-qa-collection--from-sidebar'))
  assert.ok(expected('qa-detail').includes('pages-feature-qa-detail--delete'))
})
