import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Blueprint, Criterion, SpecRevision, WorkPins } from '../../../../../shared/index.ts'
import { missingOf, missingParts } from './missing.ts'
import { newerRevision, takeCriteria } from './newer.ts'

const AT = '2027-01-10T08:00:00.000Z'
const revision = (key: string, n: number, criteria: Criterion[] = []): SpecRevision => ({
  id: `${key}:${n}`, kind: key.startsWith('BP') ? 'blueprint' : 'requirement', of: key, key, project: 'p', n, title: key, criteria, requirements: [], mark: `${n}`, at: AT, by: 'me', cause: 'approved',
})
const pins: WorkPins = { blueprint: { id: 'BP-1', revision: 1 }, requirements: [{ id: 'REQ-1', revision: 1 }], at: AT }
const blueprint = (n: number): Blueprint => ({
  id: 'BP-1', key: 'BP-1', project: 'p', title: 'Job', body: [], createdAt: AT, requirements: ['REQ-1'], revision: n, revisionMark: `${n}`,
  approved: { revision: n, at: AT, by: 'me', requirements: [{ id: 'REQ-1', revision: n }] },
})
const revisions = [
  revision('REQ-1', 1, [{ id: 'a', text: 'One reminder.' }, { id: 'b', text: 'In Vietnamese.' }]),
  revision('REQ-1', 2, [{ id: 'a', text: 'Two reminders.' }, { id: 'c', text: 'A log entry.' }]),
]

test('an order on the approved revision has nothing newer', () => {
  assert.equal(newerRevision({ pins }, { blueprints: [blueprint(1)], revisions }), null)
})

test('a newer approved revision names each requirement and criterion it changes', () => {
  const newer = newerRevision({ pins }, { blueprints: [blueprint(2)], revisions })
  assert.deepEqual(newer?.requirements, [{ id: 'REQ-1', key: 'REQ-1', from: 1, to: 2 }])
  assert.deepEqual(newer?.criteria.map(c => [c.id, c.change]), [['a', 'changed'], ['c', 'added'], ['b', 'removed']])
})

test('only the changes a person takes reach the criteria, and every id stays', () => {
  const changes = newerRevision({ pins }, { blueprints: [blueprint(2)], revisions })?.criteria ?? []
  const own = [{ id: 'a', text: 'One reminder.' }, { id: 'b', text: 'In Vietnamese.' }, { id: 'mine', text: 'My own.' }]
  assert.deepEqual(takeCriteria(own, changes, new Set()), own)
  assert.deepEqual(takeCriteria(own, changes, new Set(['a', 'b', 'c'])), [{ id: 'a', text: 'Two reminders.' }, { id: 'mine', text: 'My own.' }, { id: 'c', text: 'A log entry.' }])
})

test('an order says the first thing it still misses', () => {
  const full = { pins, body: [{ id: 'x', type: 'p' as const, text: 'Build it.' }], criteria: [{ id: 'a', text: 'Works.' }], repository: 'github.com/kestrel/portal' }
  assert.equal(missingOf(full), null)
  assert.deepEqual(missingParts({ pins: null, body: [], criteria: [], repository: null }), ['blueprint', 'text', 'criterion', 'repository'])
  assert.equal(missingOf({ ...full, body: [], repository: null }), 'Write what to build first.')
  assert.equal(missingOf({ ...full, criteria: [{ id: 'a', text: ' ' }] }), 'Add an acceptance criterion first.')
  assert.equal(missingOf({ ...full, repository: null }), 'Choose a repository first.')
})
