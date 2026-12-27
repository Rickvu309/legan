import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TEMPLATE_FORMATS } from './pageFormats.ts'
import { letterhead } from './letterhead.ts'
import type { PageSetup } from './pageLook.ts'

const setup = { column: 480, plain: () => ({}) } as unknown as PageSetup

test('a công văn on the page puts V/v before its subject once, and shows no label for copies when there are none', () => {
  const texts = (fields: Record<string, string>) => {
    const { before, after } = letterhead(setup, { template: { id: 'cong-van', layout: 'cong-van', format: TEMPLATE_FORMATS['cong-van'] }, title: 'Đề xuất', language: 'vi', fields })
    return [...before, ...after].flatMap(grid => grid.cells.flat()).map(line => line.text)
  }
  for (const [subject, printed] of [['Đề xuất tập huấn', 'V/v Đề xuất tập huấn'], ['V/v gia hạn', 'V/v gia hạn'], ['v/v: gia hạn', 'v/v: gia hạn'], ['Về việc gia hạn', 'Về việc gia hạn'], ['  ', '']] as const) {
    const shown = texts({ subject, number: '07/2027/CV-LV', cc: ' \n' })
    assert.equal(shown[shown.indexOf('Số: 07/2027/CV-LV') + 1], printed)
    assert.ok(!shown.includes('Nơi nhận:'))
  }
  assert.ok(texts({ subject: 'Gia hạn', cc: 'Lưu: VT.' }).includes('Nơi nhận:'))
})

test('a công văn on the page joins place and date with a comma only when it has both, and draws no line under a missing organisation', () => {
  const head = (fields: Record<string, string>) => letterhead(setup, { template: { id: 'cong-van', layout: 'cong-van', format: TEMPLATE_FORMATS['cong-van'] }, title: 'Đề xuất', language: 'vi', fields }).before[0]!.cells
  const org = 'Công ty Kestrel'
  for (const [place, date, printed] of [
    ['Cần Thơ', '04/01/2027', 'Cần Thơ, ngày 04 tháng 01 năm 2027'], ['Cần Thơ', '', 'Cần Thơ'], ['', '04/01/2027', 'ngày 04 tháng 01 năm 2027'], ['', '', ''], [' ', ' ', ''],
  ] as const) assert.equal(head({ org, place, date })[1]!.at(-1)!.text, printed)
  for (const [fields, lines] of [[{ org }, 1], [{ parentOrg: org }, 1], [{}, 0], [{ org: ' ' }, 0]] as const) {
    const left = head(fields)[0]!
    assert.equal(left.length, 'parentOrg' in fields ? 5 : 4)
    assert.equal(left.filter(line => line.rule).length, lines, JSON.stringify(fields))
  }
})
