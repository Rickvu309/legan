import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, RunState } from '../../../../../shared/index.ts'
import { unseenResults, workOf } from './documentMadeBy.ts'

type Over = { issue?: string | null; document?: string | null; documents?: string[]; createdAt?: string; activities?: { type: string; at: string }[] }

const session = (id: string, over: Over = {}) => ({ id, title: 'Thread ' + id, issue: null, document: null, documents: [], createdAt: '2026-12-10T09:00:00.000Z', runs: [], activities: [], ...over })
const ISSUES = [{ id: 'ADV-1', title: 'Alert email' }, { id: 'ADV-2', title: 'Kiosk report' }]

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
  const doc = { id: 'doc-1', issue: 'ADV-2' }
  const { items } = workOf(doc, [session('a', { documents: ['doc-1'], issue: 'ADV-1' }), session('b', { documents: ['doc-1'], issue: 'ADV-2' })], ISSUES)
  assert.deepEqual(items.map(i => i.id), ['ADV-2', 'ADV-1'])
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

test('opening a document opens the finished results on it, and nothing that still runs, asks, failed or was seen', () => {
  const END = '2026-12-24T09:00:00.000Z'
  const chat = (id: string, state: RunState, over: Partial<AgentSession> = {}): AgentSession => ({
    id, title: id, issue: null, project: null, document: null, documents: ['doc-1'], agent: 'claude', createdAt: END, sessionId: null, plan: null,
    runs: [{ id: `${id}-run`, state, startedAt: END, agent: 'claude' }], activities: [{ id: `${id}-end`, at: END, type: 'response', body: 'Done.' }], ...over,
  })
  assert.deepEqual(unseenResults('doc-1', [
    chat('new', 'done'), chat('older-look', 'done', { seenAt: '2026-12-24T08:59:59.999Z' }), chat('seen', 'done', { seenAt: END }),
    chat('running', 'running'), chat('asking', 'waiting_input'), chat('failed', 'failed'), chat('elsewhere', 'done', { documents: ['doc-2'] }), chat('its-own', 'done', { documents: [], document: 'doc-1' }),
  ]), ['new', 'older-look', 'its-own'])
})
