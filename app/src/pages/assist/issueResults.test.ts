import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ActivityItem, Doc, DocumentVersion } from '../../../../shared/index.ts'
import { issueResults } from './issueResults.ts'

const ME = 'u-mai'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 15, 9, minute)).toISOString()
const doc = (id: string, more: Partial<Doc> = {}): Doc => ({ id, title: id, owner: null, visibility: 'Workspace', ...more })
const version = (document: string, n: number, run: string | null, more: Partial<DocumentVersion> = {}): DocumentVersion => ({
  id: `ver_${document}_${n}`, document, n, kind: 'document', reason: 'agent', by: 'legan', run, restoredFrom: null, rev: n, applied: true, kept: false, title: document, bytes: 10, at: at(n), ...more,
})
const by = (run: string, minute: number, more: Partial<ActivityItem>): ActivityItem => ({ id: `act-${run}-${minute}`, kind: 'comment', who: 'legan', at: at(minute), session: 'ses-1', run, attach: [], ...more })
const file = (fileId: string, path: string) => ({ fileId, path, name: path.split('/').at(-1)! })

const results = (issues: Record<string, ActivityItem[]>, { documents = [], versions = [] }: { documents?: Doc[]; versions?: DocumentVersion[] } = {}) =>
  issueResults(Object.keys(issues), { activity: issues, documents, documentVersions: versions, session: { me: ME, alone: false } })

test('an issue without a finished run has no results', () => {
  assert.deepEqual(results({ 'CL-1': [] }), [])
  assert.deepEqual(issueResults(['CL-1'], { activity: {}, documents: [], documentVersions: undefined, session: { me: ME, alone: false } }), [])
})

test('the documents, decks and files its runs made are the results, newest first', () => {
  const found = results({
    'CL-1': [
      by('run-1', 1, { attach: [file('f-model', 'out/model.xlsx')] }),
      by('run-1', 2, { document: 'memo', version: 1 }),
      by('run-2', 3, { document: 'pitch', version: 1 }),
    ],
  }, { documents: [doc('memo'), doc('pitch', { kind: 'deck' })], versions: [version('memo', 1, 'run-1'), version('pitch', 1, 'run-2')] })
  assert.deepEqual(found, [
    { kind: 'deck', id: 'pitch', title: 'pitch', at: at(3), says: [], kept: false },
    { kind: 'document', id: 'memo', title: 'memo', at: at(2), says: [], kept: false },
    { kind: 'file', id: 'f-model', title: 'model.xlsx', at: at(1), says: [], kept: false },
  ])
})

test('what a person attached, a delivery and a working copy are not results', () => {
  const found = results({
    'CL-1': [
      { id: 'mail', kind: 'event', who: null, at: at(0), attach: [file('f-notes', 'inputs/notes.pdf')] },
      { id: 'said', kind: 'comment', who: ME, at: at(1), attach: [file('f-mine', 'mine.pdf')] },
      by('run-1', 2, { attach: [file('f-report', 'report.md'), file('f-deck', 'deck.json'), file('f-template', 'template.json'), file('f-kept', 'appendix/report.md')] }),
      { id: 'reply', kind: 'event', who: null, at: at(3), attach: [file('f-word', 'Memo.docx')] },
    ],
  })
  assert.deepEqual(found.map(r => r.id), ['f-kept'])
})

test('changes that never became a version leave the document out', () => {
  assert.deepEqual(results({ 'CL-1': [by('run-1', 1, { document: 'brief', attach: [file('f-report', 'report.md')] })] }, { documents: [doc('brief')] }), [])
})

test('a document or a file worked on again is one result, at its latest', () => {
  const found = results({
    'CL-1': [
      by('run-1', 1, { attach: [file('f-1', 'model.xlsx')] }),
      by('run-1', 2, { document: 'memo', version: 1 }),
      by('run-2', 3, { attach: [file('f-2', 'model.xlsx')] }),
      by('run-2', 4, { document: 'memo', version: 2 }),
      by('run-3', 5, { attach: [file('f-3', 'model.xlsx')], session: 'ses-2' }),
    ],
  }, { documents: [doc('memo')], versions: [version('memo', 1, 'run-1'), version('memo', 2, 'run-2')] })
  assert.deepEqual(found.map(r => [r.id, r.at]), [['f-3', at(5)], ['memo', at(4)], ['f-2', at(3)]])
})

test('an unfinished check and a version that was not applied are said in the words of the result card', () => {
  const says = (more: Partial<DocumentVersion>, rest: DocumentVersion[] = []) =>
    results({ 'CL-1': [by('run-1', 1, { document: 'memo', version: 2 })] }, { documents: [doc('memo')], versions: [version('memo', 1, null), version('memo', 2, 'run-1', more), ...rest] }).map(r => [r.says, r.kept])
  assert.deepEqual(says({ unchecked: true }), [[['Check not finished'], false]])
  assert.deepEqual(says({ applied: false, why: 'It was edited while Legan worked' }), [[['Kept as version 2', 'Not applied'], true]])
  assert.deepEqual(says({ applied: false, unchecked: true }), [[['Kept as version 2', 'Not applied', 'Check not finished'], true]])
  assert.deepEqual(says({ applied: false }, [version('memo', 3, null, { reason: 'restore', restoredFrom: 2, by: ME })]), [[[], false]])
})

test('a document the person may not open, a deleted one and a sample are left out', () => {
  const entries = ['private', 'gone', 'sample', 'shared'].map((id, i) => by('run-' + i, i, { document: id, version: 1 }))
  const documents = [doc('private', { owner: 'u-an', visibility: 'Only you' }), doc('sample', { sample: true }), doc('shared', { visibility: 'Only you', owner: 'u-an', access: [{ person: ME, role: 'Can view' }] })]
  assert.deepEqual(results({ 'CL-1': entries }, { documents }).map(r => r.id), ['shared'])
})

test('several issues give one list, each result once and newest first', () => {
  const found = results({
    'CL-1': [by('run-1', 1, { document: 'memo', version: 1 }), by('run-1', 5, { attach: [file('f-late', 'late.csv')] })],
    'CL-2': [by('run-2', 3, { document: 'memo', version: 2, session: 'ses-2' })],
  }, { documents: [doc('memo')] })
  assert.deepEqual(found.map(r => r.id), ['f-late', 'memo'])
})
