import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runDocuments, sessionDocuments, unversionedDocuments } from './sessionDocuments.ts'

type Docs = Parameters<typeof unversionedDocuments>[0]
type Session = Parameters<typeof unversionedDocuments>[1]

const report = { id: 'doc-a', title: 'Q1 review', kind: 'document' }
const deck = { id: 'deck-b', title: 'Q1 deck', kind: 'deck' }
const other = { id: 'doc-c', title: 'Price list' }
const documents = [deck, other, report]

test('lists the session documents in their order, oldest first', () => {
  const docs = sessionDocuments({ documents: ['doc-a', 'deck-b'], document: 'deck-b' }, documents)
  assert.deepEqual(docs.map(d => d.id), ['doc-a', 'deck-b'])
})

test('reads an older record that only has document', () => {
  assert.deepEqual(sessionDocuments({ document: 'doc-a' }, documents).map(d => d.id), ['doc-a'])
  assert.deepEqual(sessionDocuments({ document: 'doc-a', documents: [] }, documents).map(d => d.id), ['doc-a'])
  assert.deepEqual(sessionDocuments({ document: null }, documents), [])
})

test('skips a deleted document and a repeated id', () => {
  const docs = sessionDocuments({ documents: ['doc-gone', 'doc-a', 'doc-a'], document: 'doc-a' }, documents)
  assert.deepEqual(docs.map(d => d.id), ['doc-a'])
})

test('places each document in the run that made or changed it', () => {
  const versions = [
    { document: 'doc-a', n: 1, run: 'run-1', applied: true },
    { document: 'doc-a', n: 2, run: null, applied: true },
    { document: 'doc-a', n: 3, run: 'run-2', applied: true },
    { document: 'deck-b', n: 1, run: 'run-2', applied: true },
    { document: 'doc-c', n: 1, run: 'run-2', applied: true },
  ]
  const byRun = runDocuments([report, deck], versions)
  assert.deepEqual(byRun.get('run-1'), [{ id: 'doc-a', title: 'Q1 review', kind: 'document', n: 1, created: true, applied: true }])
  assert.deepEqual(byRun.get('run-2')!.map(x => [x.id, x.kind, x.n, x.created]), [['doc-a', 'document', 3, false], ['deck-b', 'deck', 1, true]])
})

test('only version 1 of a document was created, also when the list begins later', () => {
  const made = (n: number) => runDocuments([report], [{ document: 'doc-a', n, run: 'run-1' }, { document: 'doc-a', n: 4, run: null }]).get('run-1')![0]!.created
  assert.deepEqual([made(1), made(2)], [true, false])
})

test('says when Legan kept its result as a separate version', () => {
  const byRun = runDocuments([report], [{ document: 'doc-a', n: 4, run: 'run-3', applied: false }, { document: 'doc-a', n: 2, run: null }])
  assert.deepEqual(byRun.get('run-3'), [{ id: 'doc-a', title: 'Q1 review', kind: 'document', n: 4, created: false, applied: false }])
})

test('groups interleaved versions in document order and keeps restores with their document', () => {
  const byRun = runDocuments([report, deck, report], [
    { document: deck.id, n: 2, run: 'shared', applied: false },
    { document: report.id, n: 1, run: 'shared' },
    { document: deck.id, n: 1 },
    { document: report.id, n: 2, run: 'shared' },
    { document: report.id, n: 2, run: 'shared', applied: false },
    { document: deck.id, n: 6, reason: 'restore', restoredFrom: 2, by: 'later' },
    { document: deck.id, n: 4, reason: 'restore', restoredFrom: 2, by: 'first' },
    { document: report.id, n: 5, reason: 'restore', restoredFrom: 1, by: 'last' },
    { document: report.id, n: 3, reason: 'restore', restoredFrom: 2 },
  ])
  assert.deepEqual(byRun.get('shared'), [
    { ...report, n: 2, created: true, applied: true, restored: { from: 1, by: 'last' } },
    { ...deck, n: 2, created: false, applied: false, used: { by: 'first' } },
  ])
})

test('reads unrelated versions once and ignores missing or invalid history', () => {
  let reads = 0
  const unrelated = {
    get document() {
      reads++
      return other.id
    },
    n: 1,
    run: 'other',
  }
  const byRun = runDocuments([report, deck], [
    unrelated, null, undefined, { n: 1 }, { document: report.id, run: 'missing' },
    { document: report.id, n: 0.5, run: 'fraction' },
    { document: report.id, n: 1, run: 'first' },
    { document: report.id, n: 2, run: 'next' },
  ])
  assert.equal(reads, 1)
  assert.deepEqual([...byRun.keys()], ['first', 'next'])
  assert.equal(byRun.get('first')![0]!.created, true)
  assert.equal(runDocuments([report], null).size, 0)
  assert.equal(runDocuments([report], undefined).size, 0)
})

test('marks a run version that a later restore of an older version replaced', () => {
  const versions = [
    { document: 'doc-a', n: 1, run: null, applied: true, reason: 'edit' },
    { document: 'doc-a', n: 2, run: 'run-1', applied: true, reason: 'agent' },
    { document: 'doc-a', n: 3, run: 'run-2', applied: true, reason: 'agent' },
    { document: 'doc-a', n: 4, run: null, applied: true, reason: 'restore', restoredFrom: 2, by: 'u-mai' },
  ]
  const byRun = runDocuments([report], versions)
  assert.deepEqual(byRun.get('run-2')![0]!.restored, { from: 2, by: 'u-mai' })
  assert.equal(byRun.get('run-1')![0]!.restored, undefined)
  const back = runDocuments([report], [...versions, { document: 'doc-a', n: 5, run: null, applied: true, reason: 'restore', restoredFrom: 4, by: 'u-mai' }])
  assert.equal(back.get('run-2')![0]!.restored, undefined)
  const unknown = runDocuments([report], [...versions.slice(0, 3), { document: 'doc-a', n: 4, reason: 'restore', restoredFrom: null }])
  assert.equal(unknown.get('run-2')![0]!.restored, undefined)
  const kept = runDocuments([report], [{ document: 'doc-a', n: 2, run: 'run-3', applied: false }, { document: 'doc-a', n: 3, reason: 'restore', restoredFrom: 1 }])
  assert.equal(kept.get('run-3')![0]!.restored, undefined)
})

test('carries the server’s reason a kept version was not applied, and nothing when it has none', () => {
  const why = '“Q1 review” was edited while Legan worked, so this version was not applied.'
  const byRun = runDocuments([report], [{ document: 'doc-a', n: 4, run: 'run-3', applied: false, why }, { document: 'doc-a', n: 3, run: 'run-2', applied: false, why: null }, { document: 'doc-a', n: 2, run: null }])
  assert.equal(byRun.get('run-3')![0]!.why, why)
  assert.equal('why' in byRun.get('run-2')![0]!, false)
})

const runs = [
  { id: 'run-1', startedAt: '2026-12-16T09:00:00.000Z', endedAt: '2026-12-16T09:10:00.000Z' },
  { id: 'run-2', startedAt: '2026-12-16T10:00:00.000Z', endedAt: '2026-12-16T10:10:00.000Z' },
]
const act = (runId: string, tool: string, label: string, state = 'done') => ({ type: 'action', runId, action: { tool, label, state } })
const did = (docs: Docs, session: Session) => {
  const { byRun, loose } = unversionedDocuments(docs, session)
  return { byRun: Object.fromEntries([...byRun].map(([run, items]) => [run, items.map(x => `${x.id} ${x.did}`)])), loose: loose.map(x => x.id) }
}

test('a document with no version goes to the run whose steps name it, with what that step did', () => {
  const session = { runs, activities: [act('run-1', 'Read', 'Read Q1 review'), act('run-2', 'Edit', 'Edit q1 review'), act('run-2', 'Read', 'Read Q1 deck')] }
  assert.deepEqual(did([report, deck], session), { byRun: { 'run-2': ['doc-a Updated', 'deck-b Read'] }, loose: [] })
})

test('a failed step or a step of another session does not place a document', () => {
  const session = { runs, activities: [act('run-1', 'Write', 'Write Q1 review'), act('run-9', 'Write', 'Write Q1 review'), act('run-2', 'Write', 'Write Q1 review', 'failed')] }
  assert.deepEqual(did([report], session).byRun, { 'run-1': ['doc-a Created'] })
})

test('a document the agent saved during a run goes to that run', () => {
  const saved = { ...report, createdBy: 'legan', updatedBy: 'legan', updatedAt: '2026-12-16T10:05:00.000Z' }
  assert.deepEqual(did([saved], { runs, activities: [] }).byRun, { 'run-2': ['doc-a Updated'] })
  assert.deepEqual(did([{ ...saved, updatedAt: '2026-12-16T09:05:00.000Z' }], { runs, activities: [] }).byRun, { 'run-1': ['doc-a Created'] })
})

test('a document nothing in the session touched is linked to the first run, and stays loose with no run', () => {
  const edited = { ...report, updatedBy: 'mv', updatedAt: '2026-12-16T10:05:00.000Z' }
  assert.deepEqual(did([edited], { runs, activities: [] }), { byRun: { 'run-1': ['doc-a Linked'] }, loose: [] })
  assert.deepEqual(did([edited], { runs: [], activities: [] }), { byRun: {}, loose: ['doc-a'] })
})

test('beside others a document of a run the page isn’t told about is not called linked', () => {
  const said = (doc: Docs[number], versions: Parameters<typeof runDocuments>[1], isBeside = true) => unversionedDocuments([doc], { runs, activities: [] }, versions, isBeside).byRun.get('run-1')![0]!.did
  const made = { ...report, createdBy: 'legan' }
  const changed = [{ document: 'doc-a', n: 2, run: null, reason: 'agent' }]
  assert.deepEqual([said(made, []), said(report, changed), said(made, [{ document: 'doc-a', n: 1, run: 'run-9', reason: 'agent' }]), said(report, [])], [undefined, undefined, 'Linked', 'Linked'])
  assert.deepEqual([said(made, [], false), said(report, changed, false)], ['Linked', 'Linked'])
})

test('a version put back from one that isn’t in the list still names its number', () => {
  const byRun = runDocuments([report], [{ document: 'doc-a', n: 4, run: 'run-1' }, { document: 'doc-a', n: 5, run: null, reason: 'restore', restoredFrom: 3, by: 'td' }])
  assert.deepEqual(byRun.get('run-1')![0]!.restored, { from: 3, by: 'td' })
})

test('a kept version is marked used once a later restore brings it back', () => {
  const kept = { document: 'doc-a', n: 2, run: 'run-3', applied: false, why: 'edited' }
  const used = runDocuments([report], [kept, { document: 'doc-a', n: 3, run: null, applied: true, reason: 'restore', restoredFrom: 2, by: 'u-mai' }])
  assert.deepEqual(used.get('run-3')![0]!.used, { by: 'u-mai' })
  const other = runDocuments([report], [kept, { document: 'doc-a', n: 3, run: null, applied: true, reason: 'restore', restoredFrom: 1, by: 'u-mai' }])
  assert.equal(other.get('run-3')![0]!.used, undefined)
  const applied = runDocuments([report], [{ ...kept, applied: true }, { document: 'doc-a', n: 3, reason: 'restore', restoredFrom: 2 }])
  assert.equal(applied.get('run-3')![0]!.used, undefined)
})

test('a result carries the check list of its own version, and none when it has none', () => {
  const checks = { ran: true as const, entries: [{ says: 'Confirm the date.', where: '', source: 'Page 3', quote: '' }] }
  const byRun = runDocuments([report], [
    { document: 'doc-a', n: 1, run: 'run-1', applied: true, checks },
    { document: 'doc-a', n: 2, run: 'run-2', applied: true, checks: null },
  ])
  assert.deepEqual(byRun.get('run-1')![0]!.checks, checks)
  assert.equal('checks' in byRun.get('run-2')![0]!, false)
})

test('the proposed issues of a run come with its version, and an empty list is left out', () => {
  const proposals = [{ id: 'p1', title: 'Call the builder', description: '', owner: '', date: '', decision: null }]
  const byRun = runDocuments([{ id: 'doc-a', title: 'Record' }], [
    { document: 'doc-a', n: 1, run: 'run-1', applied: true, proposals },
    { document: 'doc-a', n: 2, run: 'run-2', applied: true, proposals: null },
  ])
  assert.equal(byRun.get('run-1')![0]!.proposals, proposals)
  assert.equal('proposals' in byRun.get('run-2')![0]!, false)
})
