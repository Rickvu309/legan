import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { joinedNote } from './computerFacts.ts'

const MAC = { os: 'macOS 16.2' }
const WINDOWS = { os: 'Windows 11' }
const pausedAt = '2027-01-05T09:00:00.000Z'
const ready = (id: AgentId) => ({ id, ok: true })
const missing = (id: AgentId) => ({ id, ok: false, missing: true })
const PAUSED = 'It’s paused, so nothing new starts there. Turn on Take new work on its page in Router.'

test('one agent that is ready is said to be enough when the other isn’t installed', () => {
  assert.equal(joinedNote(MAC, [ready('claude'), missing('codex')], 'claude'), 'Claude Code is enough to start. You can add Codex later.')
  assert.equal(joinedNote(MAC, [missing('claude'), ready('codex')], 'codex'), 'Codex is enough to start. You can add Claude Code later.')
})

test('an agent that is ready but isn’t the default is not said to be enough', () => {
  assert.equal(joinedNote(MAC, [missing('claude'), ready('codex')], 'claude'), null)
  assert.equal(joinedNote(MAC, [ready('claude'), missing('codex')], 'codex'), null)
  assert.equal(joinedNote(MAC, [ready('claude'), missing('codex')], undefined), null)
})

test('nothing is said to be enough when both are ready or when none is', () => {
  assert.equal(joinedNote(MAC, [ready('claude'), ready('codex')], 'claude'), null)
  assert.equal(joinedNote(MAC, [missing('claude'), missing('codex')], 'claude'), null)
  assert.equal(joinedNote(MAC, [{ id: 'claude', ok: false }, missing('codex')], 'claude'), null)
  assert.equal(joinedNote(MAC, [missing('claude'), missing('codex'), ready('grok')], 'claude'), null)
})

test('a paused computer says only that it is paused and where to change it', () => {
  assert.equal(joinedNote({ ...MAC, pausedAt }, [ready('claude'), ready('codex')], 'claude'), PAUSED)
  assert.equal(joinedNote({ ...MAC, pausedAt }, [ready('claude'), missing('codex')], 'claude'), PAUSED)
  assert.equal(joinedNote({ ...MAC, pausedAt }, [missing('claude'), ready('codex')], 'claude'), PAUSED)
  assert.equal(joinedNote({ ...MAC, pausedAt: null }, [ready('claude'), ready('codex')], 'claude'), null)
})

test('a Windows computer gets neither note, because no work starts there and its page has no switch', () => {
  assert.equal(joinedNote(WINDOWS, [ready('claude'), missing('codex')], 'claude'), null)
  assert.equal(joinedNote({ ...WINDOWS, pausedAt }, [ready('claude'), ready('codex')], 'claude'), null)
})
