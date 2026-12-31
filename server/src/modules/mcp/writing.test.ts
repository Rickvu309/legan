import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type Tx } from '../../platform/index.ts'
import type { Outcome, WritePart } from './types.ts'
import { keysOf, partKey, writingWith } from './writing.ts'

const tx: Tx = { query: async () => ({ rows: [], rowCount: 0 }), afterCommit: committed => committed() }

test('a write in parts keeps one line for each record: its revision before the first change and after the last', async () => {
  const marks: Outcome[] = []
  const early: [string, Outcome['records']][] = []
  const begun: string[] = []
  const [person, id] = [newId('acct'), newId('grant')]
  const call = writingWith({
    actor: { workspace: person, person, agent: { id, name: 'Stand-in' } },
    signal: new AbortController().signal,
    ...keysOf(id, 'r-1'),
    db: { tx: async work => work(tx) },
    name: 'plan',
    isFactory: true,
    tell: async (now, word) => word.mark(now),
    begin: part => void begun.push(part),
    run: { finished: [], part: async (_tx, name, records) => void early.push([name, records]), done: async (_tx, outcome) => void marks.push(outcome) },
    scopeIn: async () => assert.fail('No part asked for the scope.'),
  })
  const keys: string[] = []
  const part = (about: string, records: Outcome['records'] | null) => ({
    about,
    async write({ actorFor, key }: WritePart) {
      keys.push(key)
      await actorFor({ projects: ['launch'] }).done(tx, records)
    },
  })
  await call.act(part('one', [{ kind: 'work_order', id: 'wor_1', before: 3, after: 4 }]), part('two', null), part('three', [{ kind: 'work_order', id: 'wor_1', before: 4, after: 6 }, { kind: 'requirement', id: 'req_1', before: null, after: 1 }]))
  assert.deepEqual(marks, [{ records: [{ kind: 'work_order', id: 'wor_1', before: 3, after: 6 }, { kind: 'requirement', id: 'req_1', before: null, after: 1 }], facts: {} }])
  assert.deepEqual(early, [[partKey(call.key, 'one'), [{ kind: 'work_order', id: 'wor_1', before: 3, after: 4 }]], [partKey(call.key, 'two'), []]])
  assert.deepEqual([keys, begun], [['one', 'two', 'three'], ['one', 'two', 'three']].map(names => names.map(about => partKey(call.key, about))))
  assert.ok(keys.every(key => /^mcp:[\w-]{43}$/.test(key)))
})
