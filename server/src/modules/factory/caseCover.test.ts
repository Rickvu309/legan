import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FactorySuggestion } from '../../../../shared/index.ts'
import { coverOf } from './caseCover.ts'

const paid = { id: 'paid', text: 'A receipt is sent' }
const quiet = { id: 'quiet', text: 'No more reminders' }
const first = { requirement: 'invoice', criterion: paid.id, text: paid.text }
const second = { requirement: 'invoice', criterion: quiet.id, text: quiet.text }

test('coverage visits each case once even when a requirement has many criteria', () => {
  const criteria = Array.from({ length: 100 }, (_, i) => ({ id: String(i), text: String(i) }))
  let reads = 0
  const cases = criteria.map(({ id }) => ({
    key: `T-${id}`,
    get links() {
      reads++
      return [{ requirement: 'invoice', criterion: id }]
    },
  }))
  const covered = coverOf('invoice', criteria, cases, [])
  assert.deepEqual(covered.map(one => one.cases), cases.map(one => [one.key]))
  assert.equal(reads, cases.length)
})

test('each matching case and open suggestion appears once per criterion in source order', () => {
  const cases = [
    { key: 'T-2', links: [second, first] },
    { key: 'T-1', links: [first, first] },
    { key: 'T-3', links: [{ ...second, requirement: 'other' }] },
  ]
  const suggestion: FactorySuggestion = {
    id: 's', project: 'p', session: 'session', run: 'run', kind: 'testCase', of: null, why: '', state: 'open', changes: [],
    record: { title: 'Payment', body: [], criteria: [], checks: [second, second] }, made: null, at: '', updatedAt: '', decidedAt: null,
  }
  const suggestions: FactorySuggestion[] = [
    suggestion,
    { ...suggestion, id: 's2' },
    { ...suggestion, id: 's3', state: 'accepted' },
    { ...suggestion, id: 's4', record: null },
    { ...suggestion, id: 's5', record: { title: 'Paid on time', body: [], criteria: [], checks: [first, second] } },
  ]
  const again = { ...quiet, text: 'An older criterion with the same id' }
  const missing = { id: 'missing', text: 'Anything else' }
  assert.deepEqual(coverOf('invoice', [quiet, paid, again, missing], cases, suggestions), [
    { criterion: quiet, cases: ['T-2'], suggested: ['Payment', 'Payment', 'Paid on time'] },
    { criterion: paid, cases: ['T-2', 'T-1'], suggested: ['Paid on time'] },
    { criterion: again, cases: ['T-2'], suggested: ['Payment', 'Payment', 'Paid on time'] },
    { criterion: missing, cases: [], suggested: [] },
  ])
})
