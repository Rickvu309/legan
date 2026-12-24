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
  assert.deepEqual(newer?.criteria.map(c => [c.id, c.change]), [['REQ-1:a', 'changed'], ['REQ-1:c', 'added'], ['REQ-1:b', 'removed']])
})

test('only the changes a person takes reach the criteria, and every id stays', () => {
  const changes = newerRevision({ pins }, { blueprints: [blueprint(2)], revisions })?.criteria ?? []
  const own = [{ id: 'a', text: 'One reminder.' }, { id: 'b', text: 'In Vietnamese.' }, { id: 'mine', text: 'My own.' }]
  assert.deepEqual(takeCriteria(own, changes, new Set()), own)
  assert.deepEqual(takeCriteria(own, changes, new Set(['REQ-1:a', 'REQ-1:b', 'REQ-1:c'])), [{ id: 'a', text: 'Two reminders.' }, { id: 'mine', text: 'My own.' }, { id: 'c', text: 'A log entry.' }])
})

const twoPins = (n: number) => [{ id: 'REQ-1', revision: 1 }, { id: 'REQ-2', revision: n }]
const moved = (one: Criterion[], before: Criterion[], after: Criterion[], from = twoPins(1)) => {
  const revised = blueprint(2)
  return newerRevision({ pins: { ...pins, requirements: from } }, {
    blueprints: [{ ...revised, approved: { ...revised.approved!, requirements: twoPins(2) } }], revisions: [revision('REQ-1', 1, one), revision('REQ-2', 1, before), revision('REQ-2', 2, after)],
  })?.criteria ?? []
}
const every = (changes: ReturnType<typeof moved>) => new Set(changes.map(one => one.id))

test('a change in the second requirement leaves the first one’s criterion alone, also when both are numbered c1', () => {
  const own = [{ id: 'c1', text: 'One email per client.' }, { id: 'c1-REQ-2', text: 'None at night.' }]
  const changes = moved([{ id: 'c1', text: 'One email per client.' }], [{ id: 'c1', text: 'None at night.' }], [{ id: 'c1', text: 'None after nine.' }])
  assert.deepEqual(changes.map(one => [one.requirement, one.change]), [['REQ-2', 'changed']])
  assert.deepEqual(takeCriteria(own, changes, every(changes)), [{ id: 'c1', text: 'One email per client.' }, { id: 'c1-REQ-2', text: 'None after nine.' }])
  const cut = [{ id: 'c1', text: 'One email per client.' }, { id: 'c2', text: 'None at night.' }]
  assert.deepEqual(takeCriteria(cut, changes, every(changes)), [{ id: 'c1', text: 'One email per client.' }, { id: 'c2', text: 'None after nine.' }])
})

test('an added criterion joins the list and never replaces one, and adding it twice changes nothing', () => {
  const own = [{ id: 'c1', text: 'One email per client.' }]
  const changes = moved(own, [], [{ id: 'c1', text: 'No email at night.' }], [{ id: 'REQ-1', revision: 1 }])
  assert.deepEqual(changes.map(one => one.change), ['added'])
  const after = [{ id: 'c1', text: 'One email per client.' }, { id: 'c1-REQ-2', text: 'No email at night.' }]
  assert.deepEqual(takeCriteria(own, changes, every(changes)), after)
  assert.deepEqual(takeCriteria(after, changes, every(changes)), after)
})

test('a removed criterion takes only its own line, and a lasting id is found after the person reworded it', () => {
  const removed = moved([{ id: 'c1', text: 'One email per client.' }], [{ id: 'c1', text: 'None at night.' }], [])
  const own = [{ id: 'c1', text: 'One email per client.' }]
  assert.deepEqual(takeCriteria(own, removed, every(removed)), own)
  const changed = moved([], [{ id: 'crt_a', text: 'None at night.' }], [{ id: 'crt_a', text: 'None after nine.' }])
  assert.deepEqual(takeCriteria([{ id: 'crt_a', text: 'Quiet nights.' }], changed, every(changed)), [{ id: 'crt_a', text: 'None after nine.' }])
})

test('an order says the first thing it still misses', () => {
  const full = { pins, body: [{ id: 'x', type: 'p' as const, text: 'Build it.' }], criteria: [{ id: 'a', text: 'Works.' }], repository: 'github.com/kestrel/portal' }
  assert.equal(missingOf(full), null)
  assert.deepEqual(missingParts({ pins: null, body: [], criteria: [], repository: null }), ['blueprint', 'text', 'criterion', 'repository'])
  assert.equal(missingOf({ ...full, body: [], repository: null }), 'Write what to build first.')
  assert.equal(missingOf({ ...full, criteria: [{ id: 'a', text: ' ' }] }), 'Add an acceptance criterion first.')
  assert.equal(missingOf({ ...full, repository: null }), 'Choose a repository first.')
})
