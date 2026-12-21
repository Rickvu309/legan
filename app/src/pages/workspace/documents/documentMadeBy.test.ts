import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workOf } from './documentMadeBy.ts'

type Over = { issue?: string | null; document?: string | null; documents?: string[]; createdAt?: string; activities?: { type: string; at: string }[] }

const session = (id: string, over: Over = {}) => ({ id, title: 'Thread ' + id, issue: null, document: null, documents: [], createdAt: '2026-12-10T09:00:00.000Z', runs: [], activities: [], ...over })
const ISSUES = [{ id: 'MKT-1', title: 'Launch email' }, { id: 'MKT-2', title: 'Kiosk report' }]

test('a document made from Work, with no issue, lists the thread that made it', () => {
  const doc = { id: 'doc-1', issue: null }
  const { threads, items } = workOf(doc, [session('a', { documents: ['doc-1'] }), session('b', { documents: ['doc-2'] })], ISSUES)
  assert.deepEqual(threads.map(t => t.id), ['a'])
  assert.deepEqual(items, [])
})

test('threads that changed a document are listed newest first, by their latest activity', () => {
  const doc = { id: 'doc-1', issue: null }
  const old = session('old', { document: 'doc-1', activities: [{ type: 'response', at: '2026-12-11T09:00:00.000Z' }] })
  const recent = session('recent', { documents: ['doc-1'], createdAt: '2026-12-09T09:00:00.000Z', activities: [{ type: 'response', at: '2026-12-15T09:00:00.000Z' }] })
  assert.deepEqual(workOf(doc, [old, recent], ISSUES).threads.map(t => t.id), ['recent', 'old'])
})

test('work items are the document issue, then each thread issue, once each', () => {
  const doc = { id: 'doc-1', issue: 'MKT-2' }
  const { items } = workOf(doc, [session('a', { documents: ['doc-1'], issue: 'MKT-1' }), session('b', { documents: ['doc-1'], issue: 'MKT-2' })], ISSUES)
  assert.deepEqual(items.map(i => i.id), ['MKT-2', 'MKT-1'])
})

test('a document no work touched lists nothing', () => {
  assert.deepEqual(workOf({ id: 'doc-9', issue: null }, [session('a', { documents: ['doc-1'] })], ISSUES), { threads: [], items: [], chat: null })
})

test('the chat of a document is the one whose own document it is', () => {
  const doc = { id: 'doc-1', issue: null }
  const reader = session('reader', { documents: ['doc-1'], createdAt: '2026-12-01T09:00:00.000Z' })
  const maker = session('maker', { document: 'doc-1', createdAt: '2026-12-05T09:00:00.000Z' })
  assert.equal(workOf(doc, [reader, maker], ISSUES).chat?.id, 'maker')
})

test('otherwise the chat of a document is the one created first, and a new message does not move it', () => {
  const doc = { id: 'doc-1', issue: null }
  const first = session('first', { documents: ['doc-1'], createdAt: '2026-12-01T09:00:00.000Z' })
  const second = session('second', { documents: ['doc-1'], createdAt: '2026-12-05T09:00:00.000Z' })
  assert.equal(workOf(doc, [second, first], ISSUES).chat?.id, 'first')
  const answered = { ...first, activities: [{ type: 'prompt', at: '2026-12-18T09:00:00.000Z' }] }
  assert.equal(workOf(doc, [second, answered], ISSUES).chat?.id, 'first')
})
