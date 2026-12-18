import assert from 'node:assert/strict'
import { test } from 'node:test'
import { slug } from './kit/lists.js'
import { slugFromName } from '../../lib/address.js'

test('a Vietnamese project name folds its marks into a readable address', () => {
  assert.equal(slug('Thẩm định Công ty Đông Á'), 'tham-dinh-cong-ty-dong-a')
  assert.equal(slug('Đề án ở Huế'), 'de-an-o-hue')
  assert.equal(slug('Rà soát hợp đồng thuê', ['ra-soat-hop-dong-thue']), 'ra-soat-hop-dong-thue-2')
  assert.equal(slug('?!'), 'item')
})

test('the project address folds marks the same way the workspace address does', () => {
  for (const name of ['Thẩm định Công ty Đông Á', 'Luật sư Nguyễn & Cộng sự', 'Kế hoạch quý 1 năm 2027']) {
    assert.equal(slug(name).replaceAll('-', ''), slugFromName(name, ''))
  }
})
