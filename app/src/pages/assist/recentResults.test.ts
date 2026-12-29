import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionRun } from '../../../../shared/index.ts'
import { recentResults } from './recentResults.ts'

const run = (state: SessionRun['state'], endedAt?: string): SessionRun => ({ id: 'r', state, startedAt: '2026-12-01T08:00:00Z', agent: 'claude', ...(endedAt && { endedAt }) })
const session = (id: string, documents: string[], last: SessionRun) => ({ id, document: null, documents, runs: [last], activities: [] })
const docs = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id.toUpperCase(), owner: 'me', ...(id === 'b' && { kind: 'deck' as const }) }))

const me = { me: 'me', alone: false }

test('lists finished documents and decks, newest first, three at most', () => {
  const list = recentResults([
    session('s1', ['a'], run('done', '2026-12-01T09:00:00Z')),
    session('s2', ['b'], run('done', '2026-12-03T09:00:00Z')),
    session('s3', ['c'], run('done', '2026-12-02T09:00:00Z')),
    session('s4', ['d'], run('done', '2026-11-30T09:00:00Z')),
  ], docs, me)
  assert.deepEqual(list.map(x => [x.id, x.kind, x.session]), [['b', 'deck', 's2'], ['c', 'document', 's3'], ['a', 'document', 's1']])
})

test('shows a document once, from the session that finished it last', () => {
  const list = recentResults([session('s1', ['a'], run('done', '2026-12-01T09:00:00Z')), session('s2', ['a'], run('done', '2026-12-02T09:00:00Z'))], docs, me)
  assert.deepEqual(list.map(x => x.session), ['s2'])
})

test('leaves out work that is running, failed, has no document or waits for an answer', () => {
  assert.deepEqual(recentResults([
    session('s1', ['a'], run('running')),
    session('s2', ['b'], run('failed', '2026-12-02T09:00:00Z')),
    session('s3', ['gone'], run('done', '2026-12-02T09:00:00Z')),
    session('s4', [], run('done', '2026-12-02T09:00:00Z')),
    { ...session('s5', ['d'], run('done', '2026-12-02T09:00:00Z')), activities: [{ id: 'q', runId: 'r', at: '2026-12-02T09:00:00Z', type: 'elicitation' as const, body: 'Which date?' }] },
  ], docs, me), [])
})

test('leaves out a document the person can no longer open, and the next one takes its place', () => {
  const sessions = [
    session('s1', ['a'], run('done', '2026-12-04T09:00:00Z')),
    session('s2', ['b'], run('done', '2026-12-03T09:00:00Z')),
    session('s3', ['c'], run('done', '2026-12-02T09:00:00Z')),
    session('s4', ['d'], run('done', '2026-12-01T09:00:00Z')),
  ]
  const shut = docs.map(doc => (doc.id === 'b' ? { ...doc, owner: 'someone', access: [], visibility: 'Only you' } : doc))
  assert.deepEqual(recentResults(sessions, docs, me).map(x => x.id), ['a', 'b', 'c'])
  assert.deepEqual(recentResults(sessions, shut, me).map(x => x.id), ['a', 'c', 'd'])
})

test('leaves out a sample, because no run made it', () => {
  const sessions = [session('s1', ['a'], run('done', '2026-12-04T09:00:00Z')), session('s2', ['b'], run('done', '2026-12-03T09:00:00Z'))]
  assert.deepEqual(recentResults(sessions, docs.map(doc => (doc.id === 'a' ? { ...doc, sample: true as const } : doc)), me).map(x => x.id), ['b'])
})
