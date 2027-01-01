import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentId, Computer, SourcePick } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { changedPick, otherModelLine } from './replyPick.ts'

const desk = { id: 'mach_desk', name: 'Desktop', status: 'online', agents: [{ id: 'claude', version: '2.1.347', model: null }, { id: 'codex', version: '0.177.3', model: null }] } as Computer
const chat = (model?: string, ran: string | null = 'opus') => ({ ...(model && { model }), runs: [{ id: 'run-1', state: 'waiting_input' as const, startedAt: '2027-01-01T00:00:00.000Z', agent: 'claude' as AgentId, ...(ran && { model: ran }) }] })
const state = (record: object = {}) => ({ computers: [desk], computer: null, agentRuns: [{ id: 'run-1', ...record }] }) as unknown as Pick<AppState, 'agentRuns' | 'computers' | 'computer'>
const edit = (pick: SourcePick | null, model?: string, agent?: AgentId) => ({ original: { pick, ...(model && { model }), ...(agent && { agent }) }, problem: null })

test('the line names the model of the reply and the one that worked, when they differ', () => {
  assert.equal(otherModelLine(chat('haiku'), state()), 'Your reply goes to Haiku. Opus did the work so far.')
  assert.equal(otherModelLine(chat('haiku', 'claude-opus-4-8'), state()), 'Your reply goes to Haiku. Opus did the work so far.')
  assert.equal(otherModelLine(chat('haiku', null), state()), 'Your reply goes to Haiku. Claude Code did the work so far.')
  assert.equal(otherModelLine(chat('opus', 'sonnet'), state({ requestedModel: 'haiku' })), 'Your reply goes to Opus. Haiku did the work so far.')
})

test('there is no line when the same model goes on, or when nothing was chosen', () => {
  for (const one of [chat(), chat('opus')]) assert.equal(otherModelLine(one, state()), null)
  assert.equal(otherModelLine({ runs: [] }, state()), null)
})

test('there is no line for a build and for an own address, where the choice doesn’t go along', () => {
  assert.equal(otherModelLine(chat('haiku'), state({ work: { order: 'ORD-1' } })), null)
  assert.equal(otherModelLine(chat('haiku'), state({ choice: { source: 'asrc_one' } })), null)
})

test('an edited message shows its own choice, not the one of the chat', () => {
  assert.equal(otherModelLine(chat(), state(), edit({ agent: 'claude', model: 'haiku' })), 'Your reply goes to Haiku. Opus did the work so far.')
  assert.equal(otherModelLine(chat(), state(), edit(null, 'haiku')), 'Your reply goes to Haiku. Opus did the work so far.')
  assert.equal(otherModelLine(chat('haiku'), state(), edit({ agent: 'claude', model: 'opus' })), null)
  assert.equal(otherModelLine(chat(), state(), edit(null)), null)
  assert.equal(otherModelLine(chat(), state(), edit({ agent: 'codex', model: null })), 'Your reply goes to Codex. Opus did the work so far.')
})

test('an edited message that goes without a model names the default one', () => {
  const chatOfCodex = { runs: [{ id: 'run-1', state: 'waiting_input' as const, startedAt: '2027-01-01T00:00:00.000Z', agent: 'codex' as AgentId }] }
  const line = (asked: string | null, ...choice: Parameters<typeof edit>) => otherModelLine(chatOfCodex, state({ requestedModel: asked }), edit(...choice))
  const goes = 'Your reply goes to the default model of Codex. GPT-6 Astra did the work so far.'
  for (const pick of [{ agent: 'codex', model: null }, { source: 'codex/mark/studio', pickedAccount: true }] as const) {
    assert.equal(line('gpt-6-astra', pick, undefined, 'codex'), goes)
    assert.equal(line(null, pick, undefined, 'codex'), null)
  }
  assert.equal(line('gpt-6-astra', { source: 'asrc_one' }, undefined, 'codex'), null)
  assert.equal(line('gpt-6-astra', null), null)
})

test('an edited message for another AI names it, also when only the message knows which', () => {
  assert.equal(otherModelLine(chat(), state(), edit({ source: 'codex/mark/studio', pickedAccount: true }, undefined, 'codex')), 'Your reply goes to Codex. Opus did the work so far.')
})

test('a chat whose chosen model its computer no longer has goes on with the model that the box shows, and the line says so', () => {
  const chatOfCodex = (model?: string) => ({ ...(model && { model }), runs: [{ id: 'run-1', state: 'done' as const, startedAt: '2027-01-01T00:00:00.000Z', agent: 'codex' as AgentId }] })
  const at = (models: string[] | undefined, more: object = {}) => ({ ...state({ machine: desk.id, requestedModel: 'gpt-6-luna', choice: { source: 'codex/mark/one', modelChosen: true }, ...more }), computers: [{ ...desk, agents: [{ id: 'codex', version: '0.177.3', model: null, ...(models && { models }) }] }] }) as unknown as ReturnType<typeof state>
  assert.deepEqual(changedPick(chatOfCodex(), at(['gpt-6-astra'])), { agent: 'codex', model: 'default', usualModel: true })
  assert.match(otherModelLine(chatOfCodex(), at(['gpt-6-astra'])) ?? '', /^Your reply goes to .*default.* GPT-6 Luna did the work so far\.$/)
  for (const one of [at(['gpt-6-luna']), at(undefined), at(['gpt-6-astra'], { choice: { source: 'codex/mark/one' } }), at(['gpt-6-astra'], { choice: { source: 'asrc_one', modelChosen: true } })]) assert.equal(changedPick(chatOfCodex(), one), null)
  assert.deepEqual(changedPick(chatOfCodex('gpt-6-astra'), at(['gpt-6-astra'])), { agent: 'codex', model: 'gpt-6-astra' })
})

test('after a move to another account with another model the line is still true', () => {
  const moved = state({ requestedModel: 'haiku', choice: { source: 'claude/mark/two' } })
  assert.equal(otherModelLine(chat('haiku', 'haiku'), moved), null)
  assert.equal(otherModelLine(chat('opus', 'haiku'), moved), 'Your reply goes to Opus. Haiku did the work so far.')
  assert.deepEqual(changedPick(chat('opus', 'haiku'), moved), { agent: 'claude', model: 'opus' })
})
