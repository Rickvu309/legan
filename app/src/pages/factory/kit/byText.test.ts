import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byText } from './byText.ts'

test('names stand in the order of their numbers and of the Vietnamese letters', () => {
  assert.deepEqual(['Giai đoạn 10', 'Giai đoạn 2', 'Giai đoạn 1'].toSorted(byText), ['Giai đoạn 1', 'Giai đoạn 2', 'Giai đoạn 10'])
  assert.deepEqual(['Đơn hàng', 'Ân hạn', 'Dự án', 'Ăn trưa', 'An toàn'].toSorted(byText), ['An toàn', 'Ăn trưa', 'Ân hạn', 'Dự án', 'Đơn hàng'])
})
