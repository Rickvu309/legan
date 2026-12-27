import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_CHECKS, readChecks } from './checks.ts'

test('check fields share the copy names and the limit counts only usable points', () => {
  let reads = 0
  const copies = ['inputs/terms.pdf']
  Object.defineProperty(copies, 0, { get() {
    reads++
    return 'inputs/terms.pdf'
  } })
  const point = { says: 'See inputs/terms.pdf.txt', source: 'terms.pdf.txt, page 2', quote: 'terms.pdf.txt' }
  const checks = [null, { says: 'Missing source' }, ...Array.from({ length: MAX_CHECKS + 5 }, (_, i) => ({ ...point, where: String(i) }))]
  const listed = readChecks(Buffer.from(JSON.stringify({ checks })), copies)
  assert.ok(listed.ran)
  assert.equal(listed.entries.length, MAX_CHECKS)
  assert.deepEqual(listed.entries.at(-1), { says: 'See terms.pdf', source: 'terms.pdf, page 2', where: String(MAX_CHECKS - 1), quote: 'terms.pdf.txt' })
  assert.equal(reads, 1)
})
