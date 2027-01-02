import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checked } from './outcome.ts'
import type { FactKind, Outcome } from './types.ts'

const record = { kind: 'issue', id: 'LEG-1', before: 1, after: 2 }
const facts: Record<string, FactKind> = { state: ['open', 'done'], of: 'id', count: 'number', isNew: 'boolean' }
const TITLES = ['Lập kế hoạch phát hành', 'The launch of the new site']

test('an outcome with known kinds, ids, revisions and declared facts is kept as it is', () => {
  const outcome: Outcome = { records: [record, { kind: 'work_order', id: `wor_${'A'.repeat(124)}`, before: null, after: null }], facts: { state: 'open', of: 'r:1.a-b_c', count: 2.5, isNew: false } }
  assert.deepEqual(checked(outcome, facts), outcome)
  assert.deepEqual(checked({ records: [], facts: {} }, facts), { records: [], facts: {} })
})

test('every id that a record of a workspace may have is kept', () => {
  for (const id of ['Đà Nẵng', 'Phát hành', 'a b', 'LEG-1', `x${'😀'.repeat(127)}`]) assert.deepEqual(checked({ records: [{ ...record, kind: 'project', id }], facts: { of: id } }, facts).records[0]?.id, id)
})

test('a title is refused as a kind, a revision, a declared fact that is no id and a name of anything, and the fault does not repeat it', () => {
  for (const title of TITLES) {
    const outcomes: Outcome[] = [
      ...['state', 'count', 'isNew', title].map(name => ({ records: [record], facts: { [name]: title } })),
      ...['kind', 'before', 'title'].map(field => ({ records: [{ ...record, [field]: title }], facts: {} })),
    ]
    const more = { records: [], facts: {}, title }
    for (const outcome of [...outcomes, more]) assert.throws(() => checked(outcome, facts), (error: Error) => error.message.startsWith('An outcome may hold known kinds') && !error.message.includes(title), JSON.stringify(outcome))
  }
})

test('an id that no record could have, a word that is not declared and a revision that is none are refused', () => {
  const long = 'a'.repeat(129)
  for (const id of [long, '', ' da-nang', 'da\nnang', 'da\0nang', '\ud800']) assert.throws(() => checked({ records: [{ ...record, id }], facts: {} }), /^Error: An outcome may hold/)
  const outcomes: Outcome[] = [{ records: [], facts: { of: long } }, { records: [], facts: { state: 'Saffron' } }, { records: [], facts: { other: 1 } }, { records: [{ ...record, after: 1.5 }], facts: {} }]
  for (const outcome of outcomes) assert.throws(() => checked(outcome, facts), /^Error: An outcome may hold/)
  assert.throws(() => checked({ records: [], facts: { count: 1 } }), /^Error: An outcome may hold/)
})
