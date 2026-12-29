import assert from 'node:assert/strict'
import { test } from 'node:test'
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
