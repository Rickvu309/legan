import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toolsNamedFor } from './toolWords.ts'

const RULES = 'If you have the tools whose names start with mcp__legan__airdesign, use them.\nThe deck is open in the tools whose names start with mcp__legan__airdesign.'

test('an agent that knows Legan’s tools by other names reads those names, and every other word is the same', () => {
  assert.equal(toolsNamedFor(RULES, 'legan__'), RULES.replaceAll('mcp__legan__', 'legan__'))
})

test('an agent whose names the rules are written in reads them letter for letter', () => {
  assert.equal(toolsNamedFor(RULES, 'mcp__legan__'), RULES)
})

test('a tool that the person names stays as they wrote it', () => {
  const asked = 'What does mcp__legan__airdesign_execute do?'
  assert.equal(toolsNamedFor(asked, 'legan__'), asked)
})
