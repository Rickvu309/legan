import assert from 'node:assert/strict'
import { test } from 'node:test'
import { slug } from './kit/lists.ts'

test('a Vietnamese project name folds its marks into a readable address', () => {
  assert.equal(slug('Thẩm định Công ty Đông Á'), 'tham-dinh-cong-ty-dong-a')
  assert.equal(slug('Đề án ở Huế'), 'de-an-o-hue')
  assert.equal(slug('Rà soát hợp đồng thuê', ['ra-soat-hop-dong-thue']), 'ra-soat-hop-dong-thue-2')
  assert.equal(slug('?!'), 'item')
})
