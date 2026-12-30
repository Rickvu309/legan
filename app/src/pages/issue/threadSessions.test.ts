import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ActivityItem, MessageWriter, SessionActivity } from '../../../../shared/index.ts'
import { threadSessions } from './threadSessions.ts'

const ask = (id: string, text: string): ActivityItem => ({ id, kind: 'comment', who: 'me', text })
const entry = (session: string): ActivityItem => ({ id: 'entry-' + session, kind: 'session', who: 'legan', session })
const chat = (id: string, ...questions: string[]) => ({
  id, creator: 'me',
  activities: questions.map((body, i): SessionActivity => ({ id: String(i), at: '', type: 'prompt', body })),
})

test('a chat whose comment was deleted keeps its first question in the feed', () => {
  const threads = threadSessions([ask('a', '@legan Draft it'), entry('b')], [chat('b', 'Review it', 'Draft it')])
  assert.deepEqual(threads.of, {})
  assert.equal(threads.started.size, 0)
})

test('consecutive questions keep their own chats in either order', () => {
  const comments = [ask('a', 'Draft  @legan\nit'), ask('b', '@legan')]
  for (const order of [['one', 'two'], ['two', 'one']]) {
    const threads = threadSessions([...comments, ...order.map(entry)], [chat('one', 'Draft it'), chat('two', '@legan')])
    assert.equal(threads.of['a']?.id, 'one')
    assert.equal(threads.of['b']?.id, 'two')
    assert.equal(threads.started.size, 2)
  }
})

test('a comment sent again keeps the question as sent', () => {
  const comment = { ...ask('a', 'Review  it'), who: null, unsent: null }
  const threads = threadSessions([comment, entry('one')], [chat('one', 'Review  it')])
  assert.equal(threads.of['a']?.id, 'one')
})

test('a missing prompt, another author or an already linked comment leaves the chat separate', () => {
  const comment = ask('a', '@legan Draft it')
  const session = chat('one', 'Draft it')
  assert.equal(threadSessions([comment, entry('one')], [chat('one')]).started.size, 0)
  assert.equal(threadSessions([comment, entry('one')], [{ ...session, creator: 'other' }]).started.size, 0)
  assert.equal(threadSessions([{ ...comment, session: 'two' }, entry('one')], [session]).started.size, 0)
})

test('an edited question keeps its chat and shows the original question after a reload', () => {
  const older = { ...ask('a', '@legan Check it'), edited: true as const }
  const edited = { ...ask('b', '@legan Review it'), edited: true as const }
  const feed = [older, edited, { ...edited, id: 'c', who: 'other' }, entry('one'), entry('two')]
  const sessions = [chat('one', 'Draft it'), chat('two', 'Send it')]
  const threads = threadSessions(feed, sessions)
  assert.equal(threads.of['b']?.id, 'one')
  assert.equal(threads.of['b']?.skipFirstPrompt, false)
  assert.equal(threads.of['a']?.id, 'two')
  assert.deepEqual(threadSessions(feed, sessions), threads)
})

test('a reply joined to the first question stays visible under its comment', () => {
  const comment = ask('a', '@legan Draft it')
  const edited = { ...ask('b', '@legan Check it'), edited: true as const }
  const threads = threadSessions([comment, edited, entry('one')], [chat('one', 'Draft it\n\nKeep it brief')])
  assert.equal(threads.of['a']?.id, 'one')
  assert.equal(threads.of['a']?.skipFirstPrompt, false)
  assert.equal(threadSessions([comment, entry('one')], [chat('one', 'Draft it again')]).started.size, 0)
})

test('a shortened first question stays under the full comment', () => {
  const kept = 'a'.repeat(1999)
  const comment = ask('a', '@legan ' + kept + '🌱'.repeat(100))
  const session = chat('one', kept + '\n\n_This text is shortened here, because the conversation is very long._')
  const edited = { ...ask('b', '@legan Check it'), edited: true as const }
  const threads = threadSessions([comment, edited, entry('one')], [session])
  assert.equal(threads.of['a']?.id, 'one')
  assert.equal(threads.of['a']?.skipFirstPrompt, true)
})

for (const [how, message, skip] of [
  ['on its way', 'Draft it', true],
  ['refused', 'Draft it', true],
  ['refused after a reply', 'Draft it\n\nKeep it brief', false],
] as const) {
  test(`a start ${how} stands under the comment that asked for it`, () => {
    const feed = [ask('a', '@legan Draft it'), ask('b', '@legan Another question'), entry('one')]
    const pending = { one: { input: { message }, error: how === 'on its way' ? null : 'Not ready' } }
    const threads = threadSessions(feed, [], pending)
    assert.equal(threads.of['a']?.id, 'one')
    assert.equal(threads.of['a']?.skipFirstPrompt, skip)
    assert.deepEqual([...threads.started], ['one'])
  })
}

test('a message that Legan or an agent wrote is no question of a comment', () => {
  const written = (by: MessageWriter) => ({ ...chat('one', 'Draft it', 'Review it'), activities: chat('one', 'Draft it', 'Review it').activities.map((a, i) => (i ? a : { ...a, by })) })
  for (const by of [{ by: 'legan' }, { by: 'agent', chat: 'main' }] satisfies MessageWriter[]) {
    const threads = threadSessions([ask('a', 'Draft @legan it'), ask('b', '@legan Review it'), entry('one')], [written(by)])
    assert.deepEqual(Object.keys(threads.of), ['b'])
  }
})
