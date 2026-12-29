import assert from 'node:assert/strict'
import { test } from 'node:test'
import { slug } from './kit/lists.ts'

test('a Vietnamese project name folds its marks into a readable address', () => {
  assert.equal(slug('Ủy quyền cho Công ty Mây Đồng'), 'uy-quyen-cho-cong-ty-may-dong')
  assert.equal(slug('Đề án ở Huế'), 'de-an-o-hue')
  assert.equal(slug('Rà soát hợp đồng thuê', ['ra-soat-hop-dong-thue']), 'ra-soat-hop-dong-thue-2')
  assert.equal(slug('?!'), 'item')
})

test('an address made from a long name that is already taken gets the next number and still fits', () => {
  const first = slug('a'.repeat(400))
  const second = slug(`${'a'.repeat(400)} b`, [first])
  assert.equal(second, `${first}-2`)
  assert.ok(second.length <= 128)
})
