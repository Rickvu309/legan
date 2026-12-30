import assert from 'node:assert/strict'
import test from 'node:test'
import { getState } from '../../lib/store.ts'
import { chatPlace, takesQuote, talkFor, withWords } from './talkPlace.ts'

const nothing = { item: false, type: undefined, quoted: false }

test('a page with no work of its own shows the conversation, once the server says that it is on', () => {
  assert.equal(talkFor(nothing, true, true), 'on')
  assert.equal(talkFor({ ...nothing, type: 'team' }, true, true), 'on')
  assert.equal(talkFor(nothing, undefined, true), 'asking')
  assert.equal(talkFor(nothing, false, true), null)
  assert.equal(talkFor(nothing, undefined, false), null)
})

test('an item, a quote and work from the new-issue dialog keep a chat of their own', () => {
  assert.equal(talkFor({ ...nothing, item: true }, true, true), null)
  assert.equal(talkFor({ ...nothing, quoted: true }, true, true), null)
  for (const type of ['compose', 'document', 'project']) assert.equal(talkFor({ ...nothing, type }, true, true), null)
})

test('a quote joins the open chat of its page, and never the conversation', () => {
  assert.equal(takesQuote({ path: '/doc/memo' }, '/doc/memo'), true)
  assert.equal(takesQuote({ path: '/doc/other' }, '/doc/memo'), false)
  for (const talk of ['on', 'asking'] as const) assert.equal(takesQuote({ path: '/doc/memo', talk }, '/doc/memo'), false)
})

test('words that arrive go below the draft, and the cursor moves with them', () => {
  assert.deepEqual(withWords(undefined, 'Hello', { from: 2, to: 4 }), { text: 'Hello', from: 2, to: 4 })
  assert.deepEqual(withWords('Kept text\n', 'Hello', { from: 2, to: 4 }), { text: 'Kept text\nHello', from: 12, to: 14 })
  assert.deepEqual(withWords('Hello', 'Hello'), { text: 'Hello', from: 5, to: 5 })
  assert.deepEqual(withWords('Kept text', ''), { text: 'Kept text', from: 9, to: 9 })
})

for (const page of ['agents', 'requirements']) {
  test(`a new project gets its own chat on the Factory ${page} page`, () => {
    const path = '/factory/current/' + page
    const place = { project: 'current', record: null, title: page, icon: 'project', to: path, chat: 'existing', chats: '/factory/current/agents', starts: [] }
    const factory = { place: (at: string) => at === path ? place : null }
    assert.equal(chatPlace('compose', path, getState(), factory), place)
    assert.equal(chatPlace('new-project', path, getState(), factory), null)
    assert.equal(talkFor({ ...nothing, type: 'new-project' }, true, true), null)
  })
}
