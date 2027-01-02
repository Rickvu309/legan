import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentSession, RunState, SubagentsChat } from '../../../../shared/index.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { startStore, update } = await import('../../lib/store.ts')
const { messagesUsedLine, usedHere, wroteToChats } = await import('./messagesUsed.ts')

startStore([])
update({ subagentsHere: true })

const at = '2026-12-18T09:00:00.000Z'
const chat = (state: RunState, fields: Partial<AgentSession> = {}): AgentSession => ({
  id: 'main', title: 'Plan the trip', issue: null, document: null, project: null, creator: 'me', createdAt: at, agent: 'codex', sessionId: 'main', plan: null,
  runs: [{ id: 'run', state, startedAt: at, agent: 'codex' }],
  activities: [{ id: 'ask', runId: 'run', at, type: 'prompt', body: 'Plan it' }, ...(state === 'done' ? [{ id: 'end', runId: 'run', at, type: 'response' as const, body: 'Not all is done.' }] : [])],
  ...fields,
})
const read = (run = 'run'): SubagentsChat => ({ messagesUsed: { run, messages: 20 } })
const step = (tool: string, folded?: Record<string, number>): AgentSession['activities'][number] => ({ id: 'step', runId: 'run', at, type: 'action', action: { tool, label: '', detail: '', state: 'done', ...(folded && { folded: { tools: folded, failed: 0 } }) } })

test('the notice stands only after the last turn it was counted for, and not while a question is open', () => {
  assert.deepEqual(usedHere(chat('done'), read()), { run: 'run', messages: 20 })
  assert.equal(usedHere(chat('done'), read('before')), null)
  assert.equal(usedHere(chat('done'), null), null)
  assert.equal(usedHere(chat('done'), { wishes: [] }), null)
  assert.equal(usedHere(chat('running'), read()), null)
  assert.equal(usedHere(chat('stopped'), read()), null)
  assert.equal(usedHere(chat('failed'), read()), null)
  assert.equal(usedHere(chat('done', { wishes: ['a'] }), read()), null)
  assert.equal(messagesUsedLine({ run: 'run', messages: 20 }), 'This request has used its 20 messages to other chats. Let Legan go on if it isn’t done yet.')
})

test('a chat is asked about its messages once it wrote to another chat, also when its steps are folded', () => {
  assert.equal(wroteToChats(chat('done')), false)
  assert.equal(wroteToChats(chat('done', { activities: [step('mcp__legan__read_chat')] })), false)
  assert.equal(wroteToChats(chat('done', { activities: [step('mcp__legan__message_chat')] })), true)
  assert.equal(wroteToChats(chat('done', { activities: [step('', { Read: 3, mcp__legan__message_chat: 1 })] })), true)
})

test('in a shared workspace only the person whose chat it is sees it', () => {
  update(s => ({ workspace: { ...s.workspace, isShared: true } }))
  try {
    const activities = [step('mcp__legan__message_chat')]
    assert.deepEqual([usedHere(chat('done'), read()), wroteToChats(chat('done', { activities }))], [null, false])
    const own = { ...chat('done'), mine: true }
    assert.deepEqual([usedHere(own, read())?.messages, wroteToChats({ ...own, activities })], [20, true])
  } finally {
    update(s => ({ workspace: { ...s.workspace, isShared: false } }))
  }
})
