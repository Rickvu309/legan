import assert from 'node:assert/strict'
import test from 'node:test'
import { documentRun } from './documentRun.ts'

test('a live run works on its own document, else the issue document, else the session document', () => {
  const session = (id: string, run: { id: string; state: string }, extra: { issue?: string; document?: string } = {}) => ({ id, runs: [{ id: run.id, state: run.state }], activities: [], ...extra })
  const state = {
    issues: [{ id: 'ADV-9', document: 'doc-issue' }],
    agentRuns: [{ id: 'r-own', document: 'doc-own' }, { id: 'r-plain', document: null }],
    agentSessions: [
      session('ses-own', { id: 'r-own', state: 'running' }, { document: 'doc-latest' }),
      session('ses-issue', { id: 'r-issue', state: 'queued' }, { issue: 'ADV-9', document: 'doc-other' }),
      session('ses-plain', { id: 'r-plain', state: 'stopping' }, { document: 'doc-session' }),
      session('ses-done', { id: 'r-done', state: 'done' }, { document: 'doc-done' }),
    ],
  }
  assert.equal(documentRun(state, 'doc-own')?.id, 'ses-own')
  assert.equal(documentRun(state, 'doc-latest'), null)
  assert.equal(documentRun(state, 'doc-issue')?.id, 'ses-issue')
  assert.equal(documentRun(state, 'doc-other'), null)
  assert.equal(documentRun(state, 'doc-session')?.id, 'ses-plain')
  assert.equal(documentRun(state, 'doc-done'), null)
  assert.equal(documentRun(state, null), null)
})
