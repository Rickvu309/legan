import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extract } from './extract.ts'
import { PDF_LIMITS, pdfLines } from './pdf.ts'
import { finish, type TextLine } from './text.ts'

const LIMIT = PDF_LIMITS.pages

function pdfOf(count: number, texts: Record<number, string>): Uint8Array {
  const pages = Array.from({ length: count }, (_, at) => 4 + at)
  const written = Object.entries(texts).map(([page, text], at) => ({ page: Number(page), text: `BT /F 12 Tf 20 100 Td (${text}) Tj ET`, id: 4 + count + at }))
  const contents = new Map(written.map(({ page, id }) => [page, ` /Contents ${id} 0 R`]))
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${count} /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] /MediaBox [0 0 200 200] /Resources << /Font << /F 3 0 R >> >> >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.map((_, at) => `<< /Type /Page /Parent 2 0 R${contents.get(at + 1) ?? ''} >>`),
    ...written.map(({ text }) => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`),
  ]
  let file = '%PDF-1.4\n'
  const starts = objects.map((object, at) => {
    const start = file.length
    file += `${at + 1} 0 obj\n${object}\nendobj\n`
    return `${String(start).padStart(10, '0')} 00000 n \n`
  })
  const end = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF\n`
  return new TextEncoder().encode(file)
}

const answer = (status: string, truncated: boolean, lines: TextLine[] = []) => ({ status, lines, truncated })

test('a PDF whose first text stands after the last page that is read is marked as cut', async () => {
  assert.deepEqual(await extract('pdf', pdfOf(LIMIT + 1, { [LIMIT + 1]: 'late' })), answer('none', true))
  assert.deepEqual(await extract('pdf', pdfOf(LIMIT + 40, { [LIMIT + 30]: 'late' })), answer('none', true))
})

test('a PDF without text has no mark, however many pages it has', async () => {
  for (const pages of [1, LIMIT, LIMIT + 40]) assert.deepEqual(await extract('pdf', pdfOf(pages, {})), answer('none', false), `${pages} pages`)
  assert.deepEqual(await extract('pdf', pdfOf(LIMIT + 1, { [LIMIT + 1]: '  ' })), answer('none', false))
})

test('a PDF with text in its first pages reads as before', async () => {
  assert.deepEqual(await extract('pdf', pdfOf(LIMIT, { [LIMIT]: 'last' })), answer('ok', false, [{ text: 'last', page: LIMIT }]))
  assert.deepEqual(await extract('pdf', pdfOf(LIMIT + 1, { 2: 'early', [LIMIT + 1]: 'late' })), answer('ok', true, [{ text: 'early', page: 2 }]))
})

test('looking through the later pages ends at the time limit of the file', async t => {
  const now = performance.now.bind(performance)
  let later = 0
  t.mock.method(performance, 'now', () => now() + later)
  const pages = pdfLines(pdfOf(LIMIT + 1, {}), 1_000)
  const parts = []
  for (let page = 1; page <= LIMIT; page++) parts.push((await pages.next()).value ?? [])
  later = 1_000
  for await (const part of pages) parts.push(part)
  assert.deepEqual(await finish(parts), answer('none', true))
})
