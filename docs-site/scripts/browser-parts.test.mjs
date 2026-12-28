import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PAGE_SHARDS, PARTS, pagesOf, runnable } from './browser-parts.mjs'

const pages = Array.from({ length: 10 }, (_, i) => `/p${i}`)

test('the docs browser shards hold every page once, and the frame part holds no page', () => {
  assert.deepEqual(PARTS, ['build', '1/3', '2/3', '3/3', 'frame'])
  assert.equal(PAGE_SHARDS, 3)
  const held = ['1/3', '2/3', '3/3'].flatMap(part => pagesOf(pages, part))
  assert.deepEqual(held.toSorted(), pages.toSorted())
  assert.equal(new Set(held).size, pages.length)
  assert.deepEqual(pagesOf(pages, 'frame'), [])
  assert.deepEqual(pagesOf(pages), pages)
  assert.equal(runnable('build'), true)
  assert.equal(runnable('pages'), false)
})
