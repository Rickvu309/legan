import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checked } from './outcome.ts'
import type { FactKind, Outcome } from './types.ts'

const record = { kind: 'issue', id: 'LEG-1', before: 1, after: 2 }
const facts: Record<string, FactKind> = { state: ['open', 'done'], of: 'id', count: 'number', isNew: 'boolean' }
const TITLES = ['発売準備の計画をまとめる', 'The launch of the new site']

test('an outcome with known kinds, ids, revisions and declared facts is kept as it is', () => {
  const outcome: Outcome = { records: [record, { kind: 'work_order', id: `wor_${'A'.repeat(124)}`, before: null, after: null }], facts: { state: 'open', of: 'r:1.a-b_c', count: 2.5, isNew: false } }
  assert.deepEqual(checked(outcome, facts), outcome)
  assert.deepEqual(checked({ records: [], facts: {} }, facts), { records: [], facts: {} })
})

test('a title is refused wherever an outcome could hold it, and the fault does not repeat it', () => {
  for (const title of TITLES) {
    const outcomes: Outcome[] = [
      ...['state', 'of', 'count', 'isNew', title].map(name => ({ records: [record], facts: { [name]: title } })),
      ...['id', 'kind', 'before', 'title'].map(field => ({ records: [{ ...record, [field]: title }], facts: {} })),
    ]
    const more = { records: [], facts: {}, title }
    for (const outcome of [...outcomes, more]) assert.throws(() => checked(outcome, facts), (error: Error) => error.message.startsWith('An outcome may hold known kinds') && !error.message.includes(title), JSON.stringify(outcome))
  }
})

test('an id of more than 128 characters, a word that is not declared and a revision that is none are refused', () => {
  const long = 'a'.repeat(129)
  const outcomes: Outcome[] = [{ records: [{ ...record, id: long }], facts: {} }, { records: [], facts: { of: long } }, { records: [], facts: { state: 'Saffron' } }, { records: [], facts: { other: 1 } }, { records: [{ ...record, after: 1.5 }], facts: {} }]
  for (const outcome of outcomes) assert.throws(() => checked(outcome, facts), /^Error: An outcome may hold/)
  assert.throws(() => checked({ records: [], facts: { count: 1 } }), /^Error: An outcome may hold/)
})
