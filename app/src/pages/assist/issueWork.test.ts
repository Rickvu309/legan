import { test } from 'node:test'
import assert from 'node:assert/strict'
import { goingOn, heldStart, sameWork, shownStart } from './issueWork.ts'
import { setElsewhere } from './pendingWork.ts'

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

type Going = Parameters<typeof goingOn>[0]
const going = (more: object) => goingOn({ agentSessions: [], composerDrafts: {}, stoppedWork: {}, pendingWork: {}, pendingReplies: {}, ...more } as unknown as Going, 'ADV-1')
const chat = (state: string, more: object = {}) => ({ id: 'ses-1', issue: 'ADV-1', activities: [], runs: [{ id: 'run-1', state }], ...more })

test('work goes on while a run waits in line or runs, and not once it stops, ends or waits for an answer', () => {
  for (const state of ['queued', 'running']) assert.deepEqual(going({ agentSessions: [chat(state)] }), ['ses-1'], state)
  for (const state of ['stopping', 'stopped', 'done', 'failed', 'waiting_input']) assert.deepEqual(going({ agentSessions: [chat(state)] }), [], state)
  assert.deepEqual(going({ agentSessions: [chat('running', { issue: 'ADV-2' })] }), [])
})

test('work goes on while its first message is on its way, and not once that failed or was stopped', () => {
  const start = { input, at: '2026-12-24T09:00:00.000Z' }
  assert.deepEqual(going({ pendingWork: { 'ses-1': start } }), ['ses-1'])
  assert.deepEqual(going({ pendingWork: { 'ses-1': { ...start, error: 'Your computer is offline.' } } }), [])
  assert.deepEqual(going({ stoppedWork: { 'ses-1': { ...start, stopping: true } } }), [])
  assert.deepEqual(going({ stoppedWork: { 'ses-1': { ...start, stoppedAt: start.at } } }), [])
})

test('work goes on while a reply is on its way, from this tab or another one', () => {
  const reply = { requestId: 'req-2', text: 'Shorter', at: '2026-12-24T09:00:00.000Z' }
  const agentSessions = [chat('done')]
  assert.deepEqual(going({ agentSessions, pendingReplies: { 'ses-1': { ...reply, state: 'sending' } } }), ['ses-1'])
  assert.deepEqual(going({ agentSessions, pendingReplies: { 'ses-1': { ...reply, state: 'failed' } } }), [])
  const composerDrafts = { 'session:ses-1:unsent': JSON.stringify(reply) }
  assert.deepEqual(going({ agentSessions, composerDrafts }), [])
  setElsewhere('req-2', true)
  assert.deepEqual(going({ agentSessions, composerDrafts }), ['ses-1'])
  setElsewhere('req-2', false)
})

test('of several starts on an issue the page follows the one on its way, then a refused tool, then the first', () => {
  const at = '2026-12-24T09:00:00.000Z', error = 'Your computer is offline.'
  const start = (more: object, tool?: object) => ({ input: { requestId: 'req-1', issueId: 'ADV-1', ...(tool && { tool }) }, at, ...more })
  const shown = (pendingWork: object) => shownStart({ agentSessions: [], composerDrafts: {}, stoppedWork: {}, pendingWork } as unknown as State, 'ADV-1')?.[0]
  const question = start({ error }), memo = { id: 'client-memo' }
  assert.equal(shown({ question, build: start({}) }), 'build')
  assert.equal(shown({ question, tool: start({ error }, memo), build: start({}) }), 'build')
  assert.equal(shown({ question, tool: start({ error }, memo) }), 'tool')
  assert.equal(shown({ question, build: start({ error }) }), 'question')
})
