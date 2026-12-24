import { test } from 'node:test'
import assert from 'node:assert/strict'
import { heldStart, sameWork } from './issueWork.ts'

type State = Parameters<typeof heldStart>[0]
const input = { requestId: 'req-1', issueId: 'ADV-1', tool: { id: 'client-memo' } }
const state = (start: object, agentSessions: object[] = []) => ({ agentSessions, composerDrafts: {}, stoppedWork: {}, pendingWork: { 'ses-1': { input, at: '2026-12-24T09:00:00.000Z', ...start } } }) as unknown as State

test('a refused first start of an issue is held, so the next try keeps its conversation', () => {
  assert.equal(heldStart(state({ error: 'Your computer is offline.' }), 'ADV-1')?.[0], 'ses-1')
})

test('a start still on its way, on another issue, or already a conversation is not held', () => {
  assert.equal(heldStart(state({ error: null }), 'ADV-1'), null)
  assert.equal(heldStart(state({ error: 'Your computer is offline.' }), 'ADV-2'), null)
  assert.equal(heldStart(state({ error: 'Your computer is offline.' }, [{ id: 'ses-1' }]), 'ADV-1'), null)
})

test('the same work sent again is the same request, and another text, tool, file, source or chosen program is a new one', () => {
  const before = { message: 'Memo', tool: { id: 'client-memo' }, files: [{ fileId: 'file-1' }], sources: ['doc-1'], pick: { agent: 'claude', model: 'haiku' } } as const
  const next = { ...before, files: [...before.files], sources: [...before.sources] }
  assert.equal(sameWork({ ...next, pick: { model: 'haiku', agent: 'claude' } }, next), true)
  assert.equal(sameWork({ message: 'Memo', tool: { id: 'client-memo' } }, { message: 'Memo', tool: { id: 'client-memo' }, files: [], sources: [], pick: null }), true)
  for (const changed of [{ message: 'Brief' }, { tool: { id: 'proposal', template: 'template-1' } }, { files: [] }, { sources: [] }, { pick: null }, { pick: { agent: 'codex', model: null } }] as const) assert.equal(sameWork(next, { ...next, ...changed } as Parameters<typeof sameWork>[1]), false, JSON.stringify(changed))
})
