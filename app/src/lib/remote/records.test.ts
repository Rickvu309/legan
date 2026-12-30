import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { triageList } from '../triage.ts'
import { ORDER, SYNCED, VALUES } from './keys.ts'
import { assemble, changes, isSyncedKey } from './records.ts'

test('the first occurrence of each id determines the record and its order in every collection', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second' }
  const duplicate = { id: 'a', title: 'Ignored' }
  const prev = [a, b, duplicate]
  for (const key of Object.keys(SYNCED).filter(isSyncedKey)) {
    if (SYNCED[key] !== 'records') continue
    const edited = { ...b, title: 'Edited' }
    assert.deepEqual(changes(key, prev, [a, edited, duplicate]), [{ op: 'patch', collection: key, id: 'b', data: { title: 'Edited' } }])
    assert.deepEqual(changes(key, prev, [a, b, { ...duplicate, title: 'Edited' }]), [])
    assert.deepEqual(changes(key, prev, [{ ...a, id: 'b' }, b, duplicate]), [
      { op: 'patch', collection: key, id: 'b', data: { title: 'First' } },
      { op: 'patch', collection: key, id: 'a', data: { title: 'Ignored' } },
      { op: 'put', collection: ORDER, id: key, data: { ids: ['b', 'a'] } },
    ])
  }
})

test('editing one favorite still sends the whole array', () => {
  const a = { kind: 'issue', id: 'a' }
  const b = { kind: 'team', id: 'b' }
  const next = [a, { ...b, label: 'Design' }]
  assert.deepEqual(changes('favorites', [a, b], next), [{ op: 'put', collection: VALUES, id: 'favorites', data: { value: next } }])
})

test('editing one issue copies the patch and uses a full put when a field is removed', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second', labels: ['one'], status: 'todo' }
  const c = { id: 'c', title: 'Third' }
  const prev = [a, b, c]
  const labels = ['two']
  const result = changes('issues', prev, [a, { ...b, labels }, c])
  labels.push('later')
  assert.deepEqual(result, [{ op: 'patch', collection: 'issues', id: 'b', data: { labels: ['two'] } }])
  assert.deepEqual(changes('issues', prev, [a, { ...b, status: undefined }, c]), [
    { op: 'put', collection: 'issues', id: 'b', data: { id: 'b', title: 'Second', labels: ['one'] } },
  ])
  assert.deepEqual(changes('issues', prev, [a, { ...b, labels: ['one'], project: undefined }, c]), [])
})

test('only the first occurrence of a duplicate id defines the record', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second' }
  const duplicate = { id: 'a', title: 'Ignored' }
  const prev = [a, b, duplicate]
  assert.deepEqual(changes('issues', prev, [a, b, { ...duplicate, title: 'Edited' }]), [])
  const numeric = { id: 1, title: 'First' }
  const string = { id: '1', title: 'Ignored' }
  assert.deepEqual(changes('issues', [numeric, string], [numeric, { ...string, title: 'Edited' }]), [])
  assert.deepEqual(changes('issues', prev, [{ ...a, title: 'Changed' }, b, { ...duplicate, title: 'Edited' }]), [
    { op: 'patch', collection: 'issues', id: 'a', data: { title: 'Changed' } },
  ])
})

test('issue edits, replacements and moves match a full projection with an extra ignored row', () => {
  const a = { id: '1', name: 'First' }
  const b = { id: '2', name: 'Second' }
  for (const tail of [a, b, { id: '3' }, { id: 1 }, null, undefined, {}, 'bad']) {
    const prev = [a, b, tail]
    for (const first of [a, { ...a }, { ...a, name: 'Changed' }, { id: '1' }, b, null]) {
      for (const middle of [b, a, { ...b, name: 'Changed' }]) {
        for (const last of [tail, a, { ...b, name: 'New' }, { id: '3', name: 'Added' }, { id: '4' }, null]) {
          const next = [first, middle, last]
          assert.deepEqual(changes('issues', prev, next), changes('issues', prev, [...next, null]))
        }
      }
    }
  }
})

test('single-record inserts and deletes match a full projection', () => {
  const a = { id: 'a', title: 'First' }
  const b = { id: 'b', title: 'Second' }
  const c = { id: 'c', title: 'Third' }
  const d = { id: 'd', title: 'Fourth', tags: ['one'] }
  const cases: Array<[readonly unknown[], readonly unknown[]]> = [
    [[], [d]],
    [[a, b, c], [d, a, b, c]],
    [[a, b, c], [a, d, b, c]],
    [[a, b, c], [a, b, c, d]],
    [[a, b, c], [b, c]],
    [[a, b, c], [a, c]],
    [[a, b, c], [a, b]],
    [[a], []],
    [[a, b], [a, b, { id: 'a', title: 'Dup' }]],
    [[a, b, { id: 'a', title: 'Dup' }], [a, b]],
    [[a, b, { id: 'a', title: 'Dup' }], [b, { id: 'a', title: 'Dup' }]],
    [[a, null], [a, null, d]],
  ]
  for (const [prev, next] of cases) {
    assert.deepEqual(changes('issues', prev, next), changes('issues', prev, [...next, null]))
  }
  const inserted = changes('issues', [a, b], [a, d, b])
  d.tags.push('later')
  assert.deepEqual(inserted, [
    { op: 'put', collection: 'issues', id: 'd', data: { id: 'd', title: 'Fourth', tags: ['one'] } },
    { op: 'put', collection: ORDER, id: 'issues', data: { ids: ['a', 'd', 'b'] } },
  ])
})

test('map diffs for activity and drafts match full projection', () => {
  const unchanged = [{ id: 'act-1', issue: 'ISS-1', kind: 'comment', text: 'Keep' }]
  const own = [{ id: 'local-1', kind: 'note', text: 'Local' }]
  const commentA = { id: 'act-2', issue: 'ISS-2', kind: 'comment', text: 'Before' }
  const commentB = { id: 'act-2', issue: 'ISS-2', kind: 'comment', text: 'After' }
  const commentC = { id: 'act-3', issue: 'ISS-2', kind: 'comment', text: 'New' }
  const cross = { id: 'act-4', issue: 'ISS-1', kind: 'comment', text: 'Cross' }
  const prevActivity = { 'ISS-1': unchanged, 'ISS-2': [commentA, ...own], 'ISS-3': own }
  const activityCases: Array<Record<string, unknown>> = [
    { ...prevActivity },
    { ...prevActivity, 'ISS-2': [commentB, ...own] },
    { ...prevActivity, 'ISS-2': [commentA, commentC, ...own] },
    { ...prevActivity, 'ISS-2': [...own] },
    { ...prevActivity, 'ISS-2': [commentA] },
    { ...prevActivity, 'ISS-2': [] },
    { 'ISS-1': unchanged, 'ISS-2': [commentA, ...own] },
    { ...prevActivity, 'ISS-4': [commentC] },
    { ...prevActivity, 'ISS-2': [commentA, cross] },
    { ...prevActivity, 'ISS-2': [{ id: 'ISS-1', issue: 'ISS-2', kind: 'comment', text: 'Collides with key' }] },
  ]
  for (const next of activityCases) {
    const sentinel = { ...next, __ignored: undefined }
    const direct = changes('activity', prevActivity, next)
    const viaFallback = changes('activity', { ...prevActivity, __other: [{ id: '__other', issue: 'mismatch' }] }, { ...sentinel, __other: [{ id: '__other', issue: 'mismatch' }] })
    assert.deepEqual(direct, viaFallback)
  }

  const prevDrafts = { a: { title: 'A' }, b: { title: 'B' }, gone: undefined }
  const nextDrafts = { a: prevDrafts.a, b: { title: 'B2' }, c: { title: 'C' } }
  assert.deepEqual(changes('drafts', prevDrafts, nextDrafts), [
    { op: 'put', collection: 'drafts', id: 'b', data: { value: { title: 'B2' } } },
    { op: 'put', collection: 'drafts', id: 'c', data: { value: { title: 'C' } } },
  ])
  assert.deepEqual(changes('drafts', prevDrafts, { a: prevDrafts.a }), [
    { op: 'delete', collection: 'drafts', id: 'b' },
  ])
})

test('Newest in Triage puts the request that arrived last first, also when the server made the issue', () => {
  const arrived = (id: string, at: string) => ({ collection: 'issues', id, data: { id, team: 'cl', status: 'triage', source: { kind: 'email', from: 'an@example.test', at } } })
  const entries = [
    { collection: ORDER, id: 'issues', data: { ids: ['CL-1'] } },
    arrived('CL-1', '2027-01-11T02:00:00.000Z'), arrived('CL-2', '2027-01-12T02:00:00.000Z'), arrived('CL-3', '2027-01-13T02:00:00.000Z'),
  ]
  const issues = assemble('issues', entries, undefined) as Issue[]
  assert.deepEqual(triageList(issues, 'cl').map(i => i.id), ['CL-3', 'CL-2', 'CL-1'])
  assert.deepEqual(triageList(issues, 'cl', { order: 'old' }).map(i => i.id), ['CL-1', 'CL-2', 'CL-3'])
  const placed = { ...issues[0]!, id: 'CL-4', source: undefined, createdAt: '2027-01-12T12:00:00.000Z' } as unknown as Issue
  assert.deepEqual(triageList([placed, ...issues], 'cl').map(i => i.id), ['CL-3', 'CL-4', 'CL-2', 'CL-1'], 'an issue put there by a person counts from when it was made')
})

test('a conversation that comes without its steps gets an empty list, keeps its identity and is never sent back', () => {
  const colleague = { collection: 'agentSessions', id: 'ses-1', data: { issue: 'ISS-1', createdAt: '2027-01-13T09:00:00.000Z', runs: [{ id: 'r1', state: 'done' }] } }
  const own = { collection: 'agentSessions', id: 'ses-2', data: { title: 'Mine', activities: [{ id: 'a1' }], runs: [] } }
  const shown = assemble('agentSessions', [colleague, own], []) as { id: string; activities: unknown[] }[]
  assert.deepEqual(shown.map(({ id, activities }) => [id, activities.length]), [['ses-1', 0], ['ses-2', 1]])
  const again = assemble('agentSessions', [structuredClone(colleague), structuredClone(own)], shown) as unknown[]
  assert.ok(again.every((one, i) => one === shown[i]))
  assert.deepEqual(changes('agentSessions', shown, again), [])
  assert.equal('activities' in colleague.data, false)
  assert.deepEqual(assemble('issues', [{ collection: 'issues', id: 'ISS-1', data: { title: 'One' } }], []), [{ id: 'ISS-1', title: 'One' }])
})
