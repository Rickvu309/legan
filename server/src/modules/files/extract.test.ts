import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { extract } from './extract.ts'
import { TEXT_LIMITS, isExtracted } from './text.ts'

test('a message Node posts from a new thread is not taken as the extracted text', () => {
  assert.equal(isExtracted({ 'watch:import': ['file:///extract-worker.ts'] }), false)
  assert.equal(isExtracted({ status: 'ok', lines: [{ text: 'a', row: 1 }], truncated: false }), true)
})

test('a long file is read up to the line limit', async () => {
  const more = TEXT_LIMITS.lines + 5
  const word = new JSZip()
  word.file('word/document.xml', `<w:document>${'<w:p><w:t>one</w:t><w:br/><w:t>two</w:t></w:p>'.repeat(more / 2 + 1)}</w:document>`)
  const files = { txt: Buffer.from('one\r\n\r\n'.repeat(more)), csv: Buffer.from('one,two\n'.repeat(more)), docx: await word.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) } as const
  for (const [kind, bytes] of Object.entries(files)) {
    const { status, lines, truncated } = await extract(kind as keyof typeof files, bytes)
    assert.deepEqual([status, lines.length, truncated], ['ok', TEXT_LIMITS.lines, true], kind)
  }
  assert.deepEqual((await extract('txt', Buffer.from(`${'\n'.repeat(TEXT_LIMITS.lines * 3)}last`))).lines, [{ text: 'last' }])
  assert.deepEqual((await extract('csv', Buffer.from('a\r\n\nb\rc'))).lines, [{ text: 'a', row: 1 }, { text: 'b', row: 3 }, { text: 'c', row: 4 }])
})

test('a long spreadsheet says that it was cut', async () => {
  const book = new JSZip()
  book.file('xl/workbook.xml', '<workbook/>')
  book.file('xl/worksheets/sheet1.xml', `<worksheet>${`<row><c t="str"><v>\t${'a'.repeat(99)}</v></c></row>`.repeat(TEXT_LIMITS.chars / 100 + 1)}</worksheet>`)
  book.file('xl/worksheets/sheet2.xml', '<worksheet><row><c><v>1</v></c></row></worksheet>')
  const { status, truncated } = await extract('xlsx', await book.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }))
  assert.deepEqual([status, truncated], ['ok', true])
})
