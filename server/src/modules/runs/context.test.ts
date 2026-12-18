import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inputPath, safeName } from './context.ts'

const LONG = 'Phân tích chiến lược thâm nhập thị trường Đông Nam Á cho giai đoạn 2027 đến 2030, bản sửa đổi theo góp ý của hội đồng quản trị lần thứ ba.txt'

test('a long file name keeps its extension when it is cut for a run', () => {
  const name = safeName(LONG)
  assert.ok(name.endsWith('.txt'), name)
  assert.ok([...name].length <= 120)
  assert.doesNotMatch(name, /\s\.txt$/)
  assert.ok(name.startsWith('Phân tích chiến lược'))
  const taken = new Set<string>()
  assert.equal(inputPath(LONG, taken), 'inputs/' + name)
  assert.ok(inputPath(LONG, taken).endsWith(' (2).txt'))
  assert.equal(safeName('báo cáo.docx'), 'báo cáo.docx')
  assert.equal(safeName('x'.repeat(200)).length, 120)
})
