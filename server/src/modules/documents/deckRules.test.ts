import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { newDeckRules, openDeckRules, toolDeckRules } from './deckRules.ts'

const print = (text: string) => createHash('sha256').update(text).digest('hex')
const RULES = [newDeckRules('save deck.json.'), toolDeckRules('Write the deck.'), openDeckRules('Pilot').split('\n').slice(0, -1).join('\n')]

test('Claude Code reads the deck rules it has always read, letter for letter', () => {
  assert.deepEqual(RULES.map(print), [
    '9a127c210e66e71a63fdc51e6ec78d26d24dcd7f5ee0cefe00b3e2aea8f6f8eb',
    'e6e672a766a56c7cc6ac0bbde3a61d3dfd1982edcea4b744db0b70cbb7504254',
    '465f6174b0ef85841c9a0f8720ab4cd9411ae83097f8f28f0d10e81f6aa766e2',
  ])
})

test('each set of rules names the tools once, in the words the server puts another agent’s names into', () => {
  for (const text of RULES) assert.equal(text.split('the tools whose names start with mcp__legan__').length, 2)
})

test('who has no deck tools is told which agents can change the slides, and what each needs', () => {
  const last = openDeckRules('Pilot').split('\n').at(-1) ?? ''
  assert.match(last, /with Claude Code or Grok Build on a computer where Legan is up to date/)
  assert.match(last, /Claude Code’s safe mode must be off/)
})
