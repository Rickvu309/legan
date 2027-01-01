import test from 'node:test'
import assert from 'node:assert/strict'
import { auditTitles } from './auditTitles.ts'

test('audit search uses the first title for each referenced issue and ignores missing links', () => {
  const log = [{ issue: null }, { issue: 'a' }, { issue: 'missing' }, { issue: 'a' }, { issue: 'b' }]
  const titles = auditTitles(log, [
    { id: 'a', title: 'First' },
    { id: 'other', title: 'Unrelated' },
    { id: 'a', title: 'Duplicate' },
    { id: 'b', title: '' },
  ])
  assert.deepEqual(titles, new Map([['a', 'First'], ['b', '']]))
})

test('audit search stops reading issues when all linked titles are known', () => {
  let reads = 0
  const issues = Array.from({ length: 100 }, (_, index) => ({
    get id() { reads++; return String(index) },
    title: String(index),
  }))
  assert.equal(auditTitles([{ issue: null }], issues).size, 0)
  assert.equal(reads, 0)
  const log = Array.from({ length: 1000 }, (_, index) => ({ issue: String(index % 5) }))
  assert.equal(auditTitles(log, issues).size, 5)
  assert.ok(reads <= 10)
})
