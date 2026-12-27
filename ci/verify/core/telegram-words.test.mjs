import assert from 'node:assert/strict'
import { test } from 'node:test'
import { botMessageWith, inChat, telegramWords } from './telegram-words.mjs'

const RICH = { chat_id: 1, rich_message: { blocks: [
  { type: 'paragraph', text: ['The ', { type: 'bold', text: ['memo'] }, ' waits for you.'] },
  { type: 'list', items: [{ blocks: [{ type: 'paragraph', text: 'ISS-1' }] }, { blocks: [{ type: 'paragraph', text: 'ISS-2' }] }] },
  { type: 'table', cells: [[{ text: 'Item' }, { text: 'Due' }]], is_bordered: true },
] } }

test('the words of a bot message are read from plain text, a caption, a file name and rich blocks', () => {
  assert.equal(telegramWords({ text: 'Got it.' }), 'Got it.')
  assert.equal(telegramWords({ caption: 'Shorter' }), 'Shorter')
  assert.equal(telegramWords({ filename: 'Memo.docx' }), 'Memo.docx')
  assert.equal(telegramWords(RICH), 'The memo waits for you.\nISS-1 ISS-2\nItem Due')
  assert.equal(telegramWords({}), '')
})

test('a reply goes to the newest message the bot sent with those words, never to an edit or another call', () => {
  const calls = [
    { method: 'sendMessage', body: { text: 'The memo is ready.' }, result: { message_id: 1 } },
    { method: 'sendRichMessage', body: RICH, result: { message_id: 2 } },
    { method: 'editMessageText', body: { text: 'The memo waits for you.' }, result: { message_id: 3 } },
    { method: 'sendChatAction', body: {}, result: true },
  ]
  assert.equal(botMessageWith(calls, 'memo').result.message_id, 2)
  assert.equal(botMessageWith(calls, 'is ready').result.message_id, 1)
  assert.equal(botMessageWith(calls, 'nothing like it'), null)
})

test('a message to another person is never taken, also when it is newer and holds the same words', () => {
  const calls = [
    { method: 'sendMessage', body: { chat_id: 1, text: 'The memo is ready.' }, result: { message_id: 1 } },
    { method: 'sendDocument', body: { chat_id: '1', caption: 'Shorter' }, result: { message_id: 2 } },
    { method: 'sendMessage', body: { chat_id: 2, text: 'The memo is ready.' }, result: { message_id: 3 } },
    { method: 'getMe', body: {}, result: {} },
  ]
  assert.equal(botMessageWith(inChat(calls, 1), 'memo').result.message_id, 1)
  assert.equal(botMessageWith(inChat(calls, 1), 'Shorter').result.message_id, 2)
  assert.equal(botMessageWith(inChat(calls, 3), 'memo'), null)
})
