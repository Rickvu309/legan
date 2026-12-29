import assert from 'node:assert/strict'
import { test } from 'node:test'
import { placeLine } from './placeLine.ts'

const read = (label: string, description?: string) => Object.values(placeLine({ label, description })).filter(Boolean).join(' ')

test('an account and what it costs are two sentences', () => {
  assert.equal(read('Claude Code, API key', 'Charged per use'), 'Claude Code, API key. Charged per use.')
  assert.equal(read('Claude Code, through Mira’s hub', 'Its owner pays'), 'Claude Code, through Mira’s hub. Its owner pays.')
  assert.equal(read('Claude Code, Team gateway', 'Key refused. Charged per use'), 'Claude Code, Team gateway. Key refused. Charged per use.')
})

test('an account with nothing to add stays without a full stop', () => {
  assert.equal(read('Claude Code, API key'), 'Claude Code, API key')
  assert.equal(read('Claude Code, API key', ''), 'Claude Code, API key')
})

test('a sentence that already ends gets no second full stop', () => {
  assert.equal(read('Claude Code, Kestrel Inc.', 'Charged per use.'), 'Claude Code, Kestrel Inc. Charged per use.')
  assert.equal(read('Claude Code, Which one?', 'Charged per use'), 'Claude Code, Which one? Charged per use.')
})
