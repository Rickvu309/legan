import assert from 'node:assert/strict'
import { test } from 'node:test'
import { csvCell, downloadText } from './csv.ts'

test('organization team and member downloads keep Vietnamese names and formulas as text in Excel', () => {
  const rows = [['Name', 'Description'], ['Nguyễn', '=1+1'], ['Đỗ', 'Một, "hai"\nba']]
  assert.equal(downloadText(rows), '\uFEFF"Name","Description"\n"Nguyễn","\'=1+1"\n"Đỗ","Một, ""hai""\nba"')
})

test('settings teams, audit logs and skipped rows start with a UTF-8 mark and keep quoted cells intact', () => {
  const rows = [['Nguyễn', '=1+1', 'Một, "hai"\nba'], [3, null, undefined]]
  const text = rows.map(row => row.map(csvCell).join(',')).join('\n')
  assert.equal(downloadText(text), '\uFEFF"Nguyễn","\'=1+1","Một, ""hai""\nba"\n"3","",""')
})

test('CSV cells protect formula signs after whitespace and preserve signed numbers as text', () => {
  for (const value of ['=1+1', '+84 901 234 567', -5, '@SUM(A1)', '  =1', '\t+1', '\n-1', ' \r@A1', '\tvalue', '\rvalue']) {
    assert.equal(csvCell(value), `"'${value}"`)
  }
  assert.equal(csvCell('a+b'), '"a+b"')
})

test('plain text receipts keep their first character without a CSV mark', () => {
  assert.equal(downloadText('Legan invoice\n', 'text/plain'), 'Legan invoice\n')
})
