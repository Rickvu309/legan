import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { WorkspaceRecord } from '../workspace/index.ts'
import { readContext } from './context.ts'
import listed from './promptReads.json' with { type: 'json' }

const FULL: Record<string, Record<string, Record<string, unknown>>> = {
  issues: { i1: { title: 'Pricing', description: 'Notes', project: 'p1' }, i2: { title: 'Listed', description: 'More' } },
  documents: { d1: { title: 'Plan', kind: 'document', body: [{ type: 'p', text: 'A' }] }, d2: { title: 'Deck', kind: 'deck', slides: [] } },
  projects: { p1: { name: 'Launch', client: 'Acme', description: 'Q1', files: [{ id: 'f', name: 'n', excerpt: ['x'] }] } },
}
const FIX = 'A run’s prompt reads other fields than promptReads.json lists. List them there and in app/src/lib/remote/runReads.ts, or Send can start a run before they are saved.'

test('a run’s prompt reads the fields promptReads.json lists, which Send in the app waits for', () => {
  const reads: Record<string, Set<string>> = {}
  for (const empty of [false, true]) {
    const records = Object.entries(FULL).flatMap(([collection, rows]) => Object.entries(rows).map(([id, row]) => ({
      collection, id, rev: 1, deleted: false,
      data: new Proxy(empty ? {} : row, {
        get(target, field, self) {
          if (typeof field === 'string') (reads[collection] ??= new Set()).add(field)
          return Reflect.get(target, field, self)
        },
      }),
    }) as unknown as WorkspaceRecord))
    readContext(records, { issueId: 'i1', documentId: 'd1', projectId: 'p1', sourceIds: ['i2', 'd2'] })
  }
  reads['issues']?.add('importedPrivate')
  assert.deepEqual(Object.fromEntries(Object.entries(reads).map(([collection, fields]) => [collection, [...fields].toSorted()])), listed, FIX)
})

test('a run takes records only from the collections promptReads.json lists', () => {
  const body = readFileSync(new URL('./store.ts', import.meta.url), 'utf8').split('async function readRecords(')[1]!.split('\n  }\n')[0]!
  assert.deepEqual([...new Set([...body.matchAll(/get\('(\w+)'/g)].map(m => m[1]!))].toSorted(), Object.keys(listed).toSorted(), FIX)
  assert.doesNotMatch(readFileSync(new URL('./prompt.ts', import.meta.url), 'utf8'), /WorkspaceRecord|records\./, 'prompt.ts now reads records itself. Run it in the test above, so its fields are checked too.')
})
