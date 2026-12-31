import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type Tx } from '../../platform/index.ts'
import type { Outcome, WritePart } from './types.ts'
import { keysOf, writingWith } from './writing.ts'

const tx: Tx = { query: async () => ({ rows: [], rowCount: 0 }), afterCommit: committed => committed() }

test('a write in parts keeps one line for each record: its revision before the first change and after the last', async () => {
  const marks: Outcome[] = []
  const early: [number, Outcome['records']][] = []
  const [person, id] = [newId('acct'), newId('grant')]
  const call = writingWith({
    actor: { workspace: person, person, agent: { id, name: 'Stand-in' } },
    signal: new AbortController().signal,
    ...keysOf(id, 'r-1'),
    db: { tx: async work => work(tx) },
    name: 'plan',
    isFactory: true,
    tell: async (now, word) => word.mark(now),
    run: { part: async (_tx, n, records) => void early.push([n, records]), done: async (_tx, outcome) => void marks.push(outcome) },
    scopeIn: async () => assert.fail('No part asked for the scope.'),
  })
  const keys: string[] = []
  const part = (records: Outcome['records'] | null) => async ({ actorFor, key }: WritePart) => {
    keys.push(key)
    await actorFor({ projects: ['launch'] }).done(tx, records)
  }
  await call.act(part([{ kind: 'work_order', id: 'wor_1', before: 3, after: 4 }]), part(null), part([{ kind: 'work_order', id: 'wor_1', before: 4, after: 6 }, { kind: 'requirement', id: 'req_1', before: null, after: 1 }]))
  assert.deepEqual(marks, [{ records: [{ kind: 'work_order', id: 'wor_1', before: 3, after: 6 }, { kind: 'requirement', id: 'req_1', before: null, after: 1 }], facts: {} }])
  assert.deepEqual(early, [[1, [{ kind: 'work_order', id: 'wor_1', before: 3, after: 4 }]], [2, []]])
  assert.deepEqual(keys, [1, 2, 3].map(n => `${call.key}.${n}`))
})
