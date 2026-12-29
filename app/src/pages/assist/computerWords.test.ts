import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, Computer, WorkKind } from '../../../../shared/index.ts'
import { noAccountView } from '../../lib/accounts/accountStates.ts'
import { withComputers } from '../../lib/testing/whenAble.test.ts'
import { noAgentBody } from './computerWords.ts'

test('a session names only agents for its work on its own computer', () => {
  const two = 'No agent on this computer can run this yet. Turn on Claude Code or Codex in Router, or fix the one that has a problem.'
  const three = 'No agent on this computer can run this yet. Turn on Claude Code, Codex or Grok Build in Router, or fix the one that has a problem.'
  withComputers((list, documents, builds) => {
    for (const kind of ['build', 'chat', 'document'] as const) {
      const enabled = kind === 'build' ? builds : documents
      assert.deepEqual(list.map(here => noAgentBody(here, kind)), list.map(here => enabled && here.id === 'desk' ? three : two))
      assert.equal(noAgentBody(undefined, kind), two)
    }
  })
})

test('a chosen agent open for documents alone gets the build requirement', () => {
  withComputers((list, documents, builds) => {
    const here = list.find(one => one.id === 'desk')
    const expected = documents && !builds && here ? 'A build needs Claude Code or Codex.' : noAgentBody(here, 'build')
    assert.equal(noAgentBody(here, 'build', 'grok'), expected)
    assert.equal(noAgentBody(here, 'build', 'codex'), noAgentBody(here, 'build'))
  })
})

const reports = (os: string | null, ...agents: { id: string; name: string; problem?: string }[]) => ({ id: 'laptop', name: 'Laptop', os, status: 'online', lastSeenAt: '2026-12-24T10:00:00Z', runnerVersion: '0.3.0', updateAvailable: false, agents: agents.map(agent => ({ version: '1.0.121', model: null, ...agent })) }) as Computer
const QUILL = { id: 'quill', name: 'Quill' }
const GROK = { id: 'grok', name: 'Grok Build' }

test('a Mac that reports an agent the page doesn’t know names neither it nor Grok Build, whatever the work', () => {
  const kinds = ['chat', 'document', 'message', 'thread', 'factory_chat', 'build', 'test', 'delivery', 'checks', 'a-new-kind'] as WorkKind[]
  for (const os of ['macOS 16.2', 'Darwin 24', null]) for (const kind of kinds) for (const chosen of ['quill' as AgentId, undefined, 'grok'] as const) {
    assert.match(noAgentBody(reports(os, QUILL), kind, chosen), /^No agent on this computer can run this yet\. Turn on Claude Code( or Codex)? in Router, or fix the one that has a problem\.$/, `${os} ${kind} ${chosen}`)
  }
  assert.match(noAgentBody(reports('macOS 16.2', GROK), 'chat'), /Turn on Claude Code or Codex in Router/)
})

test('a Mac where an agent the page doesn’t know and Grok Build are both missing asks for Claude Code or Codex', () => {
  const missing = [QUILL, GROK].map(agent => ({ ...agent, problem: 'missing' }))
  for (const os of ['macOS 16.2', 'Darwin 24']) assert.equal(noAccountView(reports(os, ...missing), ['claude', 'codex']).line, 'Get Claude Code or Codex working on Laptop, then sign in there.', os)
})
