import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { saveDraft } from '../../lib/drafts.ts'
import { getState, reset, update } from '../../lib/store.ts'
import type { Message } from './conversation.ts'
import { createOutbox, KEEP_TRYING_MS } from './outbox.ts'
import { written } from './words.ts'

const START = Date.parse('2026-05-21T10:00:00Z')
const settle = () => new Promise(resolve => setTimeout(resolve, 5))
const refusal = (status: number, message: string) => Object.assign(new Error(message), { status })

beforeEach(() => reset())

function box(answer: (message: Message) => Promise<{ stored: boolean }>, refresh?: () => void) {
  const sent: Message[] = []
  const waits: Array<() => void> = []
  let at = START
  let n = 0
  let repeats = 0
  const outbox = createOutbox({
    send: message => {
      sent.push(message)
      return answer(message)
    },
    newId: () => `msg-${++n}`,
    onRepeat: () => { repeats++; refresh?.() },
    now: () => at++,
    wait: () => new Promise<void>(resolve => waits.push(resolve)),
  })
  return { outbox, sent, repeats: () => repeats, later: (ms: number) => { at += ms }, retry: async () => { waits.shift()?.(); await settle() }, states: () => outbox.get().map(({ id, state }) => `${id} ${state}`) }
}

const kept = () => Object.keys(getState().composerDrafts).filter(key => key.startsWith('bot:'))

test('messages go one at a time in the order they were written, and stay until they are in the conversation', async () => {
  const { outbox, sent, states } = box(() => Promise.resolve({ stored: true }))
  outbox.start()
  outbox.send('One', [], 'e-1')
  outbox.send('Two', [{ fileId: 'f-1', name: 'Plan.pdf', size: 3, text: '', lineCount: null, truncated: false }], 'e-1')
  assert.deepEqual(kept(), ['bot:msg-1', 'bot:msg-2'])
  await settle()
  assert.deepEqual(sent, [{ id: 'msg-1', text: 'One', files: [], seen: 'e-1' }, { id: 'msg-2', text: 'Two', files: ['f-1'], seen: 'e-1' }])
  assert.deepEqual([states(), kept()], [['msg-1 sent', 'msg-2 sent'], []])
  outbox.arrived(new Set(['msg-1']))
  assert.deepEqual(states(), ['msg-2 sent'])
})

test('a lost connection sends the same message again under the same id', async () => {
  let fails = 2
  const { outbox, sent, states, retry, repeats } = box(() => (fails-- > 0 ? Promise.reject(new TypeError('offline')) : Promise.resolve({ stored: false })))
  outbox.start()
  outbox.send('One', [], null)
  await settle()
  assert.deepEqual(states(), ['msg-1 late'])
  await retry()
  await retry()
  assert.deepEqual(sent.map(one => one.id), ['msg-1', 'msg-1', 'msg-1'])
  assert.deepEqual([states(), repeats(), kept()], [[], 1, []])
})

test('a message that is too long, or has too many files, says how much fits', async () => {
  const { outbox } = box(() => Promise.reject(Object.assign(refusal(400, 'That didn’t work.'), { code: 'invalid_request' })))
  outbox.start()
  outbox.send('One', [], null)
  await settle()
  assert.equal(outbox.get()[0]!.why, 'A message can have up to 20,000 characters and 10 files. Edit it, then send it again.')
})

test('a refused message says why, does not hold up the next one, and goes when asked', async () => {
  let refuse = true
  const { outbox, states, sent } = box(({ text }) => (refuse && text === 'One' ? Promise.reject(refusal(404, 'A file is gone.')) : Promise.resolve({ stored: true })))
  outbox.start()
  outbox.send('One', [], null)
  outbox.send('Two', [], null)
  await settle()
  assert.deepEqual(states(), ['msg-1 unsent', 'msg-2 sent'])
  assert.equal(outbox.get()[0]!.why, 'A file is gone.')
  refuse = false
  outbox.again(outbox.get()[0]!)
  await settle()
  assert.deepEqual(sent.map(one => one.id), ['msg-1', 'msg-2', 'msg-1'])
  assert.deepEqual(kept(), [])
})

test('after a reload a recent message goes by itself and an older one waits for the person', async () => {
  const saved = (text: string, ago: number) => JSON.stringify({ text, files: [], seen: null, at: new Date(START - ago).toISOString() })
  saveDraft('bot:msg-old', saved('Old', KEEP_TRYING_MS + 1000))
  saveDraft('bot:msg-new', saved('New', 1000))
  saveDraft('bot:files:unsent', '[]')
  const { outbox, sent, states } = box(() => Promise.resolve({ stored: true }))
  outbox.start()
  await settle()
  assert.deepEqual(sent.map(one => one.text), ['New'])
  assert.deepEqual(states(), ['msg-old unsent', 'msg-new sent'])
  outbox.remove('msg-old')
  assert.deepEqual(states(), ['msg-new sent'])
})

test('trying stops after five minutes, and a message that did arrive leaves the box', async () => {
  const { outbox, states, later, retry } = box(() => Promise.reject(new TypeError('offline')))
  outbox.start()
  outbox.send('One', [], null)
  await settle()
  later(KEEP_TRYING_MS + 1)
  await retry()
  assert.deepEqual(states(), ['msg-1 unsent'])
  outbox.arrived(new Set(['msg-1']))
  assert.deepEqual([states(), kept()], [[], []])
})

test('an answer to a question keeps what it answers, also when it is sent again', async () => {
  let fails = 1
  const { outbox, sent, retry } = box(() => (fails-- > 0 ? Promise.reject(new TypeError('offline')) : Promise.resolve({ stored: true })))
  outbox.start()
  outbox.send('Do it', [], 'e-9', { to: 'e-7', is: 'yes' })
  await settle()
  await retry()
  assert.deepEqual(sent.map(one => one.answer), [{ to: 'e-7', is: 'yes' }, { to: 'e-7', is: 'yes' }])
})

test('a closed page sends nothing more', async () => {
  const { outbox, sent, retry } = box(() => Promise.reject(new TypeError('offline')))
  const close = outbox.start()
  outbox.send('One', [], null)
  await settle()
  close()
  await retry()
  assert.equal(sent.length, 1)
  assert.deepEqual(kept(), ['bot:msg-1'])
})

test('the text being written is the newest block, and a whole block replaces its parts', () => {
  assert.equal(written([{ type: 'started' }, { type: 'textDelta', id: 'a', text: 'Let me ' }, { type: 'textDelta', id: 'a', text: 'look' }]), 'Let me look')
  assert.equal(written([{ type: 'textDelta', id: 'a', text: 'Let me look' }, { type: 'text', id: 'a', text: 'Let me look.' }, { type: 'textDelta', id: 'b', text: 'It is' }, { type: 'textDelta', id: 'b', text: ' noon' }]), 'It is noon')
})

test('the word that marks a question is never shown while an answer is written', () => {
  const at = (text: string) => written([{ type: 'textDelta', id: 'a', text }])
  assert.deepEqual(['LEG', 'LEGAN_ASKS:', 'LEGAN_ASKS: Which', '**LEGAN_ASKS:** Which'].map(at), ['', '', 'Which', 'Which'])
  assert.equal(at('I would cut:\n**LEGAN_A'), 'I would cut:\n')
  assert.equal(at('I would cut:\nLEGAN_ASKS: Is that fine?'), 'I would cut:\nIs that fine?')
  assert.equal(at('Legan is ready'), 'Legan is ready')
})

test('Undo keeps a deleted message and its files unsent even after reopening the conversation', async () => {
  const { outbox, sent } = box(() => Promise.reject(refusal(404, 'Attach it again.')))
  const close = outbox.start()
  outbox.send('One', [{ fileId: 'f-1', name: 'Plan.pdf', size: 3, text: '', lineCount: null, truncated: false }], 'e-1')
  await settle()
  const before = outbox.get()[0]!
  const undo = outbox.remove(before.id)
  assert.deepEqual(kept(), [])
  close()
  undo!()
  const reopened = box(async () => ({ stored: true }))
  reopened.outbox.start()
  assert.deepEqual(reopened.outbox.get(), [before])
  assert.equal(sent.length, 1)
  assert.equal(reopened.sent.length, 0)
  reopened.outbox.remove(before.id)
  undo!()
  assert.deepEqual(kept(), [])
})

test('Undo leaves a deleted message out if it arrived or the account changed', () => {
  const { outbox } = box(async () => ({ stored: true }))
  outbox.send('One', [], null)
  const undo = outbox.remove('msg-1')
  const reopened = box(async () => ({ stored: true }))
  reopened.outbox.arrived(new Set(['msg-1']))
  reopened.outbox.arrived(new Set())
  undo!()
  assert.deepEqual(kept(), [])
  outbox.send('Two', [], null)
  const again = outbox.remove('msg-2')
  update(s => ({ session: { ...s.session, me: 'another' } }))
  again!()
  assert.deepEqual(kept(), [])
})

test('Undo restores the words left in the box once and keeps newer text', () => {
  const { outbox } = box(async () => ({ stored: true }))
  saveDraft('bot', 'One')
  const undo = outbox.remove()
  assert.equal(getState().composerDrafts['bot'], undefined)
  saveDraft('bot', 'Two')
  undo!()
  undo!()
  assert.equal(getState().composerDrafts['bot'], 'One\n\nTwo')
})

test('a reply that outlasts the retry window waits for Send when the connection returns', async () => {
  const { outbox, states, sent, later, retry } = box(() => sent.length === 1 ? Promise.reject(new TypeError('offline')) : Promise.resolve({ stored: true }))
  outbox.start()
  outbox.send('Yes, do exactly that.', [], 'e-1')
  await settle()
  later(10 * 60_000)
  await retry()
  assert.equal(sent.length, 1)
  assert.deepEqual(states(), ['msg-1 unsent'])
  assert.deepEqual(kept(), ['bot:msg-1'])
  outbox.again(outbox.get()[0]!)
  await settle()
  assert.deepEqual(sent, [sent[0], sent[0]])
  assert.deepEqual(states(), ['msg-1 sent'])
})

test('an expired reply leaves the outbox when a fresh read finds it in the conversation', async () => {
  const stored = new Set<string>()
  const { outbox, sent, later, retry, repeats } = box(({ id }) => {
    stored.add(id)
    return Promise.reject(new TypeError('lost response'))
  }, () => outbox.arrived(stored))
  outbox.start()
  outbox.send('Yes', [], 'e-1')
  await settle()
  later(KEEP_TRYING_MS + 1)
  await retry()
  assert.equal(sent.length, 1)
  assert.deepEqual([outbox.get(), kept()], [[], []])
  assert.equal(repeats(), 1)
})
