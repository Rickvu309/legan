import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TEMPLATE_FORMATS } from './pageFormats.ts'
import { letterhead } from './letterhead.ts'
import type { PageSetup } from './pageLook.ts'

const setup = { column: 480, plain: () => ({}) } as unknown as PageSetup

test('a công văn on the page puts V/v before its subject once, and shows no label for copies when there are none', () => {
  const texts = (fields: Record<string, string>) => {
    const { before, after } = letterhead(setup, { template: { id: 'cong-van', layout: 'cong-van', format: TEMPLATE_FORMATS['cong-van'] }, title: 'Đề xuất', fields })
    return [...before, ...after].flatMap(grid => grid.cells.flat()).map(line => line.text)
  }
  for (const [subject, printed] of [['Đề xuất tập huấn', 'V/v Đề xuất tập huấn'], ['V/v gia hạn', 'V/v gia hạn'], ['v/v: gia hạn', 'v/v: gia hạn'], ['Về việc gia hạn', 'Về việc gia hạn'], ['  ', '']] as const) {
    const shown = texts({ subject, number: '07/2027/CV-LV', cc: ' \n' })
    assert.equal(shown[shown.indexOf('Số: 07/2027/CV-LV') + 1], printed)
    assert.ok(!shown.includes('Nơi nhận:'))
  }
  assert.ok(texts({ subject: 'Gia hạn', cc: 'Lưu: VT.' }).includes('Nơi nhận:'))
})
