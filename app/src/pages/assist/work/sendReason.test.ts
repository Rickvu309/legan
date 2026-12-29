import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sendReason } from './sendReason.ts'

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
