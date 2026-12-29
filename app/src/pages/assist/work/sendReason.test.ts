import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, Computer, ThisComputer } from '../../../../../shared/index.ts'
import { workTarget } from '../../../lib/agent/computer.ts'
import { saidOnPage, sendReason, unreadyAgent } from './sendReason.ts'

const STUDIO = { id: 'studio', name: 'Studio Mac', status: 'online' }
const THINKPAD = { id: 'thinkpad', name: 'ThinkPad', status: 'offline' }
const hosted = (extra: Parameters<typeof sendReason>[0]) => sendReason({ remote: true, chosen: STUDIO, computers: [STUDIO], ...extra })

test('with no computer, Legan says it needs one and offers to add it', () => {
  assert.deepEqual(sendReason({ remote: true, chosen: null, computers: [] }), { text: 'Add a computer so Legan can start.', action: 'add', blocked: true })
})

test('an offline computer offers another one when one is online', () => {
  assert.deepEqual(sendReason({ remote: true, chosen: THINKPAD, computers: [THINKPAD, STUDIO] }), { text: '“ThinkPad” is offline. Choose another computer.', action: 'choose', blocked: true })
})

test('an offline computer with no other online says how to bring it back and opens Computers', () => {
  assert.deepEqual(sendReason({ remote: true, chosen: THINKPAD, computers: [THINKPAD] }), { text: 'Your computer is offline. Wake it, or start Legan on it again.', action: 'computers', blocked: true })
})

test('a failed upload blocks sending until it is removed', () => {
  assert.deepEqual(hosted({ files: [{ state: 'failed' }, { state: 'ready' }] }), { text: '1 file couldn’t upload. Remove it to send.', blocked: true })
  assert.deepEqual(hosted({ files: [{ state: 'failed' }, { state: 'failed' }] }), { text: '2 files couldn’t upload. Remove them to send.', blocked: true })
})

test('uploads in flight block sending and are counted', () => {
  assert.deepEqual(hosted({ files: [{ state: 'uploading' }, { state: 'uploading' }, { state: 'ready' }] }), { text: 'Uploading 2 files…', blocked: true })
  assert.deepEqual(hosted({ files: [{ state: 'uploading' }] }), { text: 'Uploading 1 file…', blocked: true })
})

test('work the server won’t start is blocked with its reason, and work that waits says why and can be sent', () => {
  assert.deepEqual(hosted({ will: { waiting: null, refused: { text: 'That computer can’t use this account.' } } }), { text: 'That computer can’t use this account.', action: 'choose', blocked: true })
  assert.deepEqual(hosted({ will: { waiting: { text: 'Studio Mac is paused.' }, refused: null } }), { text: 'Studio Mac is paused.', blocked: false })
})

test('a failed upload is named before uploads in flight', () => {
  assert.equal(hosted({ files: [{ state: 'uploading' }, { state: 'failed' }] })!.text, '1 file couldn’t upload. Remove it to send.')
})

test('a busy issue explains itself but never blocks opening it', () => {
  const issue = { id: 'ADV-84' }
  assert.deepEqual(sendReason({ busy: true, issue, remote: true }), { text: 'Legan is working on ADV-84. Open it to follow along.', blocked: false })
  assert.deepEqual(sendReason({ busy: true, issue, waiting: { label: 'Waiting for a computer' } }), { text: 'ADV-84 is waiting for a computer. Open it to see what it needs.', blocked: false })
})

test('ready to send, and a local chat, show nothing', () => {
  assert.equal(hosted({ files: [{ state: 'ready' }] }), null)
  assert.equal(sendReason({ remote: false, chosen: null }), null)
  assert.equal(sendReason({ code: true, chosen: STUDIO, computers: [STUDIO] }), null)
})

test('Code with no computer asks for one, even in the local app', () => {
  assert.deepEqual(sendReason({ code: true, chosen: null, computers: [] }), { text: 'Add a computer so Legan can start.', action: 'add', blocked: true })
})

test('work with outside text stays blocked for an account choice instead of opening Computers', () => {
  const reason = (reason: string) => hosted({ will: { waiting: null, refused: { reason, text: 'Choose another agent.' } } })
  assert.deepEqual([reason('not_held')?.action, reason('not_held')?.blocked], ['outside', true])
  assert.deepEqual(reason('agent_not_chosen'), { text: 'Choose another agent.', action: 'agent', blocked: true })
  assert.deepEqual(reason('other'), { text: 'Choose another agent.', action: 'choose', blocked: true })
})

test('a message with outside text that isn’t sent yet says to choose an agent and send it', () => {
  const refused = { reason: 'not_held', text: 'Choose Claude Code for this work, then run it again.' }
  assert.equal(hosted({ will: { waiting: null, refused } })?.text, 'This work includes a file or text from someone else, and Legan gives such work only to Claude Code for now. Choose Claude Code for this work, then send it.')
})

const CODEX_GONE = { reason: 'machine_unknown', text: 'That computer can’t use this account. Choose another computer, then send it again.' }
const CODEX_WAITS = { text: 'Codex is signed out on “Studio Mac”. Run ~/.legan/bin/legan account login codex there, and the work begins.' }
const studio = (agents: Computer['agents'], more: Partial<Computer> = {}) => ({ id: 'studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-29T08:00:00.000Z', agents, ...more }) as Computer
const CLAUDE_THERE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null } as Computer['agents'][number]
const GROK_THERE = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null } as Computer['agents'][number]
const CODEX_SIGNED_OUT = { id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'signed_out' } as Computer['agents'][number]
const OTHER = studio([], { id: 'desk', name: 'Desk' })
const beforeSend = (computer: Computer, will: Pick<Parameters<typeof unreadyAgent>[1], 'waiting' | 'refused'>, needs?: 'factoryChat', besides: Computer[] = [OTHER], agent: AgentId = 'codex') => {
  const found = workTarget({ agent: 'claude', agents: {}, enabled: {}, models: {}, machine: computer.id } as unknown as ThisComputer, [computer, ...besides])
  return unreadyAgent(agent, { ...found, ready: found.agentIds, ...will }, needs)
}

test('a chat for an agent the picked computer doesn’t have says so before Send and offers the agents that are ready there', () => {
  assert.deepEqual(beforeSend(studio([CLAUDE_THERE]), { waiting: null, refused: CODEX_GONE }), { text: 'Codex isn’t installed on “Studio Mac”.', blocked: true, others: ['claude'] })
  assert.deepEqual(beforeSend(studio([CLAUDE_THERE, GROK_THERE]), { waiting: null, refused: CODEX_GONE })?.others, ['claude', 'grok'])
  assert.deepEqual(beforeSend(studio([CLAUDE_THERE, GROK_THERE]), { waiting: null, refused: CODEX_GONE }, 'factoryChat')?.others, ['claude'])
  assert.deepEqual(beforeSend(studio([]), { waiting: null, refused: CODEX_GONE }), { text: 'Codex isn’t installed on “Studio Mac”.', blocked: true, others: [] })
  assert.equal(beforeSend(studio([CLAUDE_THERE]), { waiting: null, refused: CODEX_GONE }, undefined, [])?.text, 'Codex isn’t installed on your computer.')
})

test('a chat for an agent that is signed out there says what the server says and can still be sent', () => {
  assert.deepEqual(beforeSend(studio([CLAUDE_THERE, CODEX_SIGNED_OUT]), { waiting: CODEX_WAITS, refused: null }), { text: CODEX_WAITS.text, blocked: false, others: ['claude'] })
})

test('a computer that hasn’t reported its agents yet is not said to lack one', () => {
  assert.equal(beforeSend(studio([], { lastSeenAt: null }), { waiting: null, refused: CODEX_GONE })?.text, CODEX_GONE.text)
})

test('Grok Build picked for a computer it can’t work on says that Legan works with it only on Linux', () => {
  const grokOn = (computer: Computer) => beforeSend(computer, { waiting: null, refused: CODEX_GONE }, undefined, [OTHER], 'grok')
  const only = { text: 'Legan works with Grok Build only on Linux.', blocked: true, others: ['claude'] }
  assert.deepEqual(grokOn(studio([CLAUDE_THERE, { ...GROK_THERE, problem: 'not_on_mac' }])), only)
  assert.deepEqual(grokOn(studio([CLAUDE_THERE], { os: 'Windows 11' })), only)
  assert.equal(grokOn(studio([CLAUDE_THERE], { os: 'Ubuntu 24.04' }))?.text, 'Grok Build isn’t installed on “Studio Mac”.')
  assert.equal(beforeSend(studio([CLAUDE_THERE]), { waiting: null, refused: CODEX_GONE })?.text, 'Codex isn’t installed on “Studio Mac”.')
})

test('an offline computer offers no other agent, because none can start there', () => {
  assert.deepEqual(beforeSend(studio([CLAUDE_THERE], { status: 'offline' }), { waiting: null, refused: CODEX_GONE })?.others, [])
})

test('nothing is said about the agent while it is ready, while nobody knows, or when the work itself is held back', () => {
  const ready = studio([CLAUDE_THERE, { ...CODEX_SIGNED_OUT, problem: undefined } as Computer['agents'][number]])
  assert.equal(beforeSend(ready, { waiting: { text: 'Waiting for “Studio Mac”.' }, refused: null }), null)
  assert.equal(beforeSend(studio([CLAUDE_THERE]), { waiting: null, refused: null }), null)
  assert.equal(beforeSend(studio([CLAUDE_THERE]), { waiting: null, refused: { reason: 'not_held', text: 'Choose Claude Code for this work, then run it again.' } }), null)
})

const onStudio = (computer: Computer, will: Pick<Parameters<typeof unreadyAgent>[1], 'waiting' | 'refused'>) =>
  sendReason({ remote: true, chosen: computer, computers: [computer, OTHER], will: { ...will, unready: beforeSend(computer, will) } })

test('a new chat for an agent that isn’t ready on the computer says that, and Send opens the agents that are', () => {
  assert.deepEqual(onStudio(studio([CLAUDE_THERE]), { waiting: null, refused: CODEX_GONE }), { text: 'Codex isn’t installed on “Studio Mac”.', action: 'agent', blocked: true, agents: true })
  assert.deepEqual(onStudio(studio([CLAUDE_THERE, CODEX_SIGNED_OUT]), { waiting: null, refused: CODEX_GONE }), { text: 'Codex isn’t ready on “Studio Mac”.', action: 'agent', blocked: true, agents: true })
  assert.deepEqual(onStudio(studio([CLAUDE_THERE, CODEX_SIGNED_OUT]), { waiting: CODEX_WAITS, refused: null }), { text: CODEX_WAITS.text, blocked: false, agents: true })
})

test('a new chat on a computer where no agent is ready says why and sends the person to another computer', () => {
  assert.deepEqual(onStudio(studio([]), { waiting: null, refused: CODEX_GONE }), { text: 'Codex isn’t installed on “Studio Mac”.', action: 'choose', blocked: true })
})

test('an agent that is still being checked there keeps the server’s words', () => {
  const checked = studio([CLAUDE_THERE, { ...CODEX_SIGNED_OUT, problem: 'unchecked' }])
  assert.equal(onStudio(checked, { waiting: null, refused: CODEX_GONE })?.text, CODEX_GONE.text)
})

test('a file that is uploading is said on the file and not on the page', () => {
  const files = [{ state: 'uploading' }]
  assert.equal(saidOnPage(hosted({ files }), { files }), null)
  assert.equal(saidOnPage(hosted({ files, chosen: THINKPAD, computers: [THINKPAD] }), { files }), 'Your computer is offline. Wake it, or start Legan on it again.')
})

test('the page says why Send is held, and stays quiet when Send opens the chat that is running', () => {
  const issue = { id: 'ADV-84' }
  const held = [
    { chosen: null, computers: [] },
    { chosen: THINKPAD, computers: [THINKPAD, STUDIO] },
    { files: [{ state: 'failed' }] },
    { will: { waiting: null, refused: CODEX_GONE } },
    { will: { waiting: CODEX_WAITS, refused: null } },
  ]
  for (const work of held) assert.equal(saidOnPage(hosted(work), work), hosted(work)!.text)
  assert.equal(saidOnPage(hosted({ busy: true, issue }), { busy: true }), null)
  assert.equal(saidOnPage(hosted({})), null)
})
