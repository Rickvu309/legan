import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_CHECKS, readChecks } from './checks.ts'

const read = (checks: unknown[], copies = ['inputs/terms.pdf']) => readChecks(Buffer.from(JSON.stringify({ checks })), copies)

test('check fields share the copy names and the limit counts only usable points', () => {
  let reads = 0
  const copies = ['inputs/terms.pdf']
  Object.defineProperty(copies, 0, { get() {
    reads++
    return 'inputs/terms.pdf'
  } })
  const point = { says: 'See inputs/terms.pdf.txt', source: 'terms.pdf.txt, page 2', quote: 'terms.pdf.txt' }
  const checks = [null, { says: 'Missing source' }, ...Array.from({ length: MAX_CHECKS + 5 }, (_, i) => ({ ...point, where: String(i) }))]
  const listed = read(checks, copies)
  assert.ok(listed.ran)
  assert.equal(listed.entries.length, MAX_CHECKS)
  assert.deepEqual(listed.entries.at(-1), { says: 'See terms.pdf', source: 'terms.pdf, page 2', where: String(MAX_CHECKS - 1), quote: 'terms.pdf.txt' })
  assert.equal(reads, 1)
})

test('a point without a text or a source is left out before its files are named', t => {
  const replaced = t.mock.method(String.prototype, 'replaceAll')
  const naming = () => replaced.mock.calls.filter(({ arguments: [found] }) => String(found).endsWith('.txt')).length
  const left = [{ says: 'terms.pdf.txt' }, { source: 'terms.pdf.txt', where: 'terms.pdf.txt' }, { says: ' \u200b', source: 'terms.pdf.txt' }]
  assert.deepEqual([read(left), naming()], [{ ran: false }, 0])
  assert.deepEqual(read([...left, { says: 'terms.pdf.txt', source: 'terms.pdf.txt' }]), { ran: true, entries: [{ says: 'terms.pdf', where: '', source: 'terms.pdf', quote: '' }] })
  assert.equal(naming(), 4)
})

test('a point shows the name of a file with a dollar sign as it is', () => {
  const listed = read([{ says: 'See inputs/Budget $& plan.docx.txt', source: 'Budget $& plan.docx.txt, page 2' }], ['inputs/Budget $& plan.docx'])
  assert.deepEqual(listed, { ran: true, entries: [{ says: 'See Budget $& plan.docx', where: '', source: 'Budget $& plan.docx, page 2', quote: '' }] })
})
