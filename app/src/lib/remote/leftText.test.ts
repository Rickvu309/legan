import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { TestResult } from '../../../../shared/index.ts'
import type { DraftStorage } from './drafts.ts'
import { textLeft } from './leftText.ts'

const deviceWith = (saved: Record<string, unknown>): DraftStorage & { box: Map<string, string> } => {
  const box = new Map(Object.entries(saved).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]))
  return { box, get length() { return box.size }, key: i => [...box.keys()][i] ?? null, getItem: key => box.get(key) ?? null, setItem: (key, text) => void box.set(key, text), removeItem: key => void box.delete(key) }
}
const change = (record: string, data: object) => ({ id: `c-${record}`, turn: 1, at: 1, op: 'patch', collection: 'issues', record, data, from: {} })
const issue = { team: 'ENG', status: 'todo', priority: 'high', assignee: null, labels: ['bug'], project: 'p1', due: null, parent: null, title: 'Broken', description: 'It fails', delegate: false, links: ['q1-brief'], subs: ['Find it'] }

test('every text of the account is listed once in words, with where it belongs, and nothing of another account', () => {
  const storage = deviceWith({
    'legan.drafts.acct_1': { issueDrafts: { ENG: issue }, composerDrafts: { 'comment:ENG-1': 'Looks right', 'comment:ENG-2': 'Older' } },
    'legan.drafts.one.acct_1.composerDrafts.reply:c1': { composerDrafts: { 'reply:c1': '{not json' } },
    'legan.drafts.documents.acct_1.1-2-3': { 'doc_1\nreq': { requestId: 'req', baseRev: 1, content: { title: 'Plan', body: [{ id: 'b1', type: 'h', text: 'Goal' }, { id: 'b2', type: 'check', done: true, text: 'Ship' }, { id: 'b3', type: 'table', rows: [['a', 'b']] }] } } },
    'legan.drafts.changes.acct_1.4-5-6': { format: 1, changes: [change('ENG-9', { title: 'Renamed', status: 'done' }), change('ENG-8', { status: 'done' })] },
    'legan.drafts.acct_10': { composerDrafts: { 'comment:ENG-1': 'Someone else’s' } },
    'legan.drafts.documents.acct_2': { doc_2: { requestId: 'r', baseRev: 1, content: { title: 'Someone else’s' } } },
    'legan.drafts.changes.acct_2.1-1-1': { format: 1, changes: [change('ENG-7', { title: 'Someone else’s' })] },
  })
  const before = JSON.stringify([...storage.box])
  assert.deepEqual(textLeft(storage, 'acct_1'), [
    { store: 'issueDrafts', id: 'ENG', text: 'Broken\nIt fails\nFind it' },
    { store: 'composerDrafts', id: 'comment:ENG-1', text: 'Looks right' },
    { store: 'composerDrafts', id: 'comment:ENG-2', text: 'Older' },
    { store: 'composerDrafts', id: 'reply:c1', text: '{not json' },
    { store: 'documents', id: 'doc_1', text: 'Plan\n## Goal\n- [x] Ship\na | b' },
    { store: 'changes', id: 'issues/ENG-9', text: 'Renamed' },
  ])
  assert.equal(JSON.stringify([...storage.box]), before, 'reading changes nothing')
  assert.deepEqual(textLeft(storage, 'acct'), [])
})

test('a linked document is left out by its id, and an older link still shows its title', () => {
  const textOf = (links: string[]) => textLeft(deviceWith({ 'legan.drafts.acct_1': { issueDrafts: { ENG: { ...issue, links } } } }), 'acct_1').map(({ text }) => text)
  assert.deepEqual(textOf(['q1-brief', 'doc_7f3a']), ['Broken\nIt fails\nFind it'])
  assert.deepEqual(textOf(['Tax alert brief']), ['Broken\nIt fails\nTax alert brief\nFind it'])
  assert.deepEqual(textOf(['Brief']), ['Broken\nIt fails\nFind it'], 'a title of one word reads like an id, and what was typed stays')
})

test('a draft that is kept as a form shows its words, not its ids', () => {
  const drafts = {
    'factory:new:requirement:p1': JSON.stringify({ title: 'Login', text: 'By mail', project: 'p1', requestId: 'req-1', extra: { kind: 'functional' } }),
    'factory:review:a1': JSON.stringify({ verdicts: { c1: 'met' }, notes: { c1: 'Slow' }, step: 'changes', note: 'Again', acceptNote: '', lesson: null, change: { kind: 'requirement', of: 'r1', title: 'New', body: [{ id: 'b1', type: 'p', text: 'Words' }], criteria: [{ id: 'k1', text: 'Works' }], why: 'Because' } }),
    'factory:edit:requirements:r1': JSON.stringify({ mine: { title: 'Mine', status: 'draft' }, base: { title: 'Theirs' } }),
    'session:s1:unsent': JSON.stringify([{ id: 'm1', text: 'Hello', at: 3 }]),
    'session:s1:files:unsent': JSON.stringify([{ key: 'k', name: 'my plan.pdf', state: 'ready', fileId: 'f' }]),
    'session:s1:sources': '["a b"]',
  }
  const all = textLeft(deviceWith({ 'legan.drafts.acct_1': { composerDrafts: drafts } }), 'acct_1')
  assert.deepEqual(all.map(({ text }) => text), ['Login\nBy mail', 'Slow\nAgain\nNew\nWords\nWorks\nBecause', 'Mine\ndraft', 'Hello', 'my plan.pdf'])
})

test('text kept from a field shows what the person typed, not what stood there before', () => {
  const composerDrafts = { 'factory:field:projects:p1:name': JSON.stringify({ mine: 'Website', base: 'Their site' }) }
  assert.deepEqual(textLeft(deviceWith({ 'legan.drafts.acct_1': { composerDrafts } }), 'acct_1').map(({ text }) => text), ['Website'])
})

test('a test result that was not sent yet shows its words, not its ids', () => {
  const result: TestResult = { id: 'tsr_1', project: 'p1', run: 'run-1', case: 'case-1', status: 'failed', step: 's1', note: 'The email went out.', files: [{ fileId: 'file_1', name: 'shot.png', size: 9 }], tested: { title: 'No reminder', preconditions: 'One invoice.', steps: [{ id: 's1', action: 'Pay it.', expected: 'It shows as paid.' }] }, recordedAt: '2026-12-25T10:00:00.000Z' }
  const composerDrafts = { 'factory:result-unsent:run-1:case-1:tsr_1': JSON.stringify({ result }) }
  assert.deepEqual(textLeft(deviceWith({ 'legan.drafts.acct_1': { composerDrafts } }), 'acct_1').map(({ text }) => text), ['The email went out.\nshot.png\nNo reminder\nOne invoice.\nPay it.\nIt shows as paid.'])
})

test('a broken value is passed over', () => {
  assert.deepEqual(textLeft(deviceWith({ 'legan.drafts.acct_1': '{', 'legan.drafts.documents.acct_1': '[]', 'legan.drafts.changes.acct_1.1': '{"format":1,"changes":[null,3]}' }), 'acct_1'), [])
})

test('the reader never writes or deletes', () => {
  assert.doesNotMatch(readFileSync(new URL('./leftText.ts', import.meta.url), 'utf8'), /setItem|removeItem/)
})

const textsOf = (saved: Record<string, unknown>) => textLeft(deviceWith(saved), 'acct_1').map(({ text }) => text)

test('what a person typed is shown as typed, also when it reads like data', () => {
  const typed = ['["fix"]', '{"retries":3}', '42', '"x"']
  assert.deepEqual(textsOf({ 'legan.drafts.acct_1': { composerDrafts: Object.fromEntries(typed.map((text, i) => [`comment:${i}`, text])) } }), typed)
})

test('a form without a word we know is shown as it is stored, never left out', () => {
  assert.deepEqual(textsOf({ 'legan.drafts.acct_1': { composerDrafts: { 'factory:edit:requirements:r1': '{"mine":3}', 'start:s1': '{"other":"Refactor"}' } } }), ['{"mine":3}', '{"other":"Refactor"}'])
})

test('a message that was going to start work is shown once, also when it is one word', () => {
  assert.deepEqual(textsOf({ 'legan.drafts.acct_1': { composerDrafts: { 'start:s1': JSON.stringify({ input: { requestId: 'req 1', sessionId: 's1', message: 'Refactor', words: 'Refactor' }, at: '2026-12-24' }) } } }), ['Refactor'])
})

test('changes that wait behind another change are shown too', () => {
  const waiting = { ...change('ENG-1', { title: 'First' }), follow: [{ ...change('ENG-1', { title: 'Later' }), follow: [change('ENG-1', { title: 'Last' })] }] }
  assert.deepEqual(textsOf({ 'legan.drafts.changes.acct_1.1-1-1': { format: 1, changes: [waiting] } }), ['First\nLater\nLast'])
})

test('a painted slide shows the words on it', () => {
  const slides = [{ id: 's1', title: 'Survey', html: '<div data-node="a"><p data-line>My own words</p></div>' }]
  const words = (html: string) => (html.includes('data-line') ? ['My own words'] : [])
  assert.deepEqual(textLeft(deviceWith({ 'legan.drafts.documents.acct_1.1-2-3': { d: { requestId: 'r', baseRev: 1, content: { slides } } } }), 'acct_1', words).map(({ text }) => text), ['Survey\nMy own words'])
})

test('text kept under newer text of the same field is listed too', () => {
  const composerDrafts = { 'factory:field:projects:p1:name': JSON.stringify({ mine: 'Website', base: 'Their site', under: { mine: 'Shop', base: 'Old site' } }) }
  assert.deepEqual(textLeft(deviceWith({ 'legan.drafts.acct_1': { composerDrafts } }), 'acct_1').map(({ text }) => text), ['Website\nShop'])
})
