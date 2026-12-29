import { test } from 'node:test'
import { whenAble } from '../../lib/testing/whenAble.test.ts'
import * as words from './computerWords.ts'

test('a session with no ready agent names the choices in Router', () => {
  whenAble(() => words.noAgentBody(),
    'No agent on this computer can run this yet. Turn on Claude Code or Codex in Router, or fix the one that has a problem.',
    'No agent on this computer can run this yet. Turn on Claude Code, Codex or Grok Build in Router, or fix the one that has a problem.')
})
