import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Doc, Issue, ProjectFile } from '../../../../shared/index.ts'
import { engagement, type Engagement, type Result } from './projectEngagement.ts'

const doc = (id: string, project: string | null, more: Partial<Doc> = {}): Doc => ({ id, title: id, owner: null, visibility: 'Workspace', project, ...more })
const file = (id: string, usedByLegan = true, more: Partial<ProjectFile> = {}): ProjectFile => ({ id, name: id + '.pdf', kind: 'pdf', size: 1000, addedAt: '2026-12-16', addedBy: 'me', usedByLegan, ...more })
const issue = (id: string, status: string, more: Partial<Issue> = {}): Issue => ({ id, title: id, status, priority: 'none', assignee: null, project: 'p', ...more } as Issue)
const access = { canSee: (d: Doc) => d.visibility !== 'Only you', agentReads: (d: Doc) => d.visibility !== 'Only you' && d.team !== 'closed' }
const files = (n: number) => Array.from({ length: n }, (_, i) => file('f' + i, i % 4 !== 0))

const ids = (deliverables: Engagement['deliverables']) => deliverables.map(d => d.kind === 'doc' ? d.doc.id : d.file.id)
const at = (minute: number) => new Date(Date.UTC(2026, 11, 15, 9, minute)).toISOString()
const result = (kind: Result['kind'], id: string, minute: number, says: string[] = []): Result => ({ kind, id, title: id, at: at(minute), says, kept: false })

const documents = [
  doc('brief', 'p'), doc('deck', 'p', { kind: 'deck', createdBy: 'legan' }), doc('report', 'p', { createdBy: 'legan' }),
  doc('elsewhere', 'other'), doc('notes', 'other'),
]

test('a project with nothing has no deliverables, no work and no sources', () => {
  assert.deepEqual(engagement({ id: 'p' }, [], [], access), { deliverables: [], work: [], sources: [], reads: 0 })
})

test('documents of the project that it does not link are deliverables, in the order given', () => {
  const { deliverables } = engagement({ id: 'p', resources: ['brief', 'notes'] }, documents, [], access)
  assert.deepEqual(ids(deliverables), ['deck', 'report'])
})

test('linked documents come first among sources, even from another project, and Legan reads them', () => {
  const { sources, reads } = engagement({ id: 'p', resources: ['brief', 'notes', 'gone'], files: files(3) }, documents, [], access)
  assert.deepEqual(sources.map(s => s.kind === 'doc' ? s.doc.id : s.file.id), ['brief', 'notes', 'f0', 'f1', 'f2'])
  assert.equal(reads, 2 + 2)
})

test('Legan reads only the files marked used by Legan, at 0, 3 and 40 files', () => {
  assert.equal(engagement({ id: 'p', files: files(0) }, [], [], access).reads, 0)
  assert.equal(engagement({ id: 'p', files: files(3) }, [], [], access).reads, 2)
  const many = engagement({ id: 'p', files: files(40) }, [], [], access)
  assert.equal(many.sources.length, 40)
  assert.equal(many.reads, 30)
})

test('a file Legan sees only the name of does not count as read, a picture and a cut file do', () => {
  const all = [file('a', true, { text: 'failed' }), file('b', true, { text: 'unsupported' }), file('c', true, { text: 'none' }), file('d', true, { text: 'none', kind: 'img' }), file('e', true, { text: 'ok', truncated: true })]
  assert.equal(engagement({ id: 'p', files: all }, [], [], access).reads, 2)
})

test('beside others the number Legan reads is given only when every file in use says how it was read', () => {
  const read = (files: ProjectFile[], isBeside: boolean) => engagement({ id: 'p', resources: ['brief'], files }, documents, [], access, [], isBeside).reads
  assert.equal(read([file('a', true, { text: 'ok' }), file('b')], true), null)
  assert.equal(read([file('a', true, { text: 'ok' }), file('b')], false), 3)
  assert.equal(read([file('a', true, { text: 'ok' }), file('b', true, { text: 'failed' })], true), 2)
  assert.equal(read([file('off', false), file('photo', true, { kind: 'img' })], true), 2)
  assert.equal(read([], true), 1)
})

test('files Legan could not read sort after the ones it reads', () => {
  const { sources } = engagement({ id: 'p', files: [file('broken', true, { text: 'failed' }), file('fine')] }, [], [], access)
  assert.deepEqual(sources.map(s => s.kind === 'file' && s.file.id), ['fine', 'broken'])
})

test('work is the open top-level issues of the project, by status then due date', () => {
  const issues = [
    issue('A-1', 'backlog', { due: 'Jan 10' }),
    issue('A-2', 'todo', { due: 'Jan 20' }),
    issue('A-3', 'todo', { due: 'Jan 12' }),
    issue('A-4', 'in-progress'),
    issue('A-5', 'in-review', { due: 'Jan 30' }),
    issue('A-6', 'done'),
    issue('A-7', 'canceled'),
    issue('A-8', 'todo', { parent: 'A-2' }),
    issue('A-9', 'todo', { project: 'other' }),
    issue('A-10', 'todo'),
  ]
  assert.deepEqual(engagement({ id: 'p' }, [], issues, access).work.map(i => i.id), ['A-5', 'A-4', 'A-3', 'A-2', 'A-10', 'A-1'])
})

test('a document the reader has no access to is not a deliverable and does not count as read', () => {
  const hidden = [doc('mine', 'p', { visibility: 'Only you' }), doc('linked', 'p', { visibility: 'Only you' })]
  const { deliverables, reads } = engagement({ id: 'p', resources: ['linked'] }, hidden, [], access)
  assert.deepEqual(deliverables, [])
  assert.equal(reads, 0)
})

test('a linked document its team keeps from Legan is still listed, but does not count as read', () => {
  const all = [doc('open', 'other'), doc('kept', 'other', { team: 'closed' }), doc('report', 'p', { team: 'closed' })]
  const { deliverables, sources, reads } = engagement({ id: 'p', resources: ['open', 'kept'] }, all, [], access)
  assert.equal(sources.length, 2)
  assert.equal(reads, 1)
  assert.deepEqual(ids(deliverables), ['report'])
})

test('a sample is never a result or a source of a project', () => {
  const samples = [doc('sample-memo', 'p', { sample: true }), doc('sample-deck', null, { sample: true })]
  assert.deepEqual(engagement({ id: 'p', resources: ['sample-deck'] }, samples, [], access), { deliverables: [], work: [], sources: [], reads: 0 })
})

test('the results of the project’s issues join its documents, each once and newest first', () => {
  const all = [doc('memo', 'p', { updatedAt: at(8) }), doc('moved', 'other', { updatedAt: at(4) }), doc('typed', 'p', { updatedAt: at(2) })]
  const results = [result('file', 'late.csv', 9), result('document', 'memo', 7, ['Check not finished']), result('file', 'model.xlsx', 5), result('document', 'moved', 4), result('file', 'first.pdf', 1)]
  const { deliverables } = engagement({ id: 'p' }, all, [], access, results)
  assert.deepEqual(ids(deliverables), ['late.csv', 'memo', 'model.xlsx', 'moved', 'typed', 'first.pdf'])
  assert.deepEqual(deliverables.map(d => d.kind === 'doc' && d.says), [false, ['Check not finished'], false, [], [], false])
})

test('a result the reader may not open and one the project already links are not deliverables', () => {
  const all = [doc('mine', 'p', { visibility: 'Only you' }), doc('linked', 'p')]
  const { deliverables, sources } = engagement({ id: 'p', resources: ['linked'] }, all, [], access, [result('document', 'mine', 3), result('document', 'linked', 2), result('document', 'gone', 1)])
  assert.deepEqual(deliverables, [])
  assert.equal(sources.length, 1)
})

test('the sources count and order use the text each row can read', () => {
  const waiting = (fileId: string) => file(fileId, true, { fileId, text: 'waiting' })
  const project = { id: 'p', files: [waiting('scan'), waiting('brief'), file('list')] }
  const current = new Map([['scan', { text: 'unread' }], ['brief', { text: 'ok' }]])
  const { reads, sources } = engagement(project, [], [], { ...access, current })
  assert.deepEqual([reads, sources.map(s => s.kind === 'file' && s.file.id)], [2, ['brief', 'list', 'scan']])
})

test('a source waiting for text counts as readable once its text arrives', () => {
  const project = { id: 'p', files: [file('brief', true, { fileId: 'brief', text: 'waiting' })] }
  const reads = (text: string) => engagement(project, [], [], { ...access, current: new Map([['brief', { text }]]) }).reads
  assert.equal(engagement(project, [], [], access).reads, 0)
  assert.equal(reads('ok'), 1)
  assert.equal(reads('unread'), 0)
})
