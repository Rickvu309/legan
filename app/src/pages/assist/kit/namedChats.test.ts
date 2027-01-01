import assert from 'node:assert/strict'
import test from 'node:test'
import { chatName } from './chatName.ts'
import { chatNamed, splitChats, withTitles } from './namedChats.ts'

const CHATS = [{ id: 'ses_4c1e7f3k2a9b', title: 'Giá cho gói năm' }, { id: 'ses_4c1e2b6t8w4n', title: ' ' }, { id: 'one_4c1e9d8m1x5q', title: 'One' }, { id: 'two_4c1e9d8m1x5q', title: 'Two' }, { id: 's1', title: 'Short' }]

test('a chat has the same short name here as in the tools of an agent', () => {
  assert.equal(chatName('ses_AAAA-1111bbbb'), 'chat-1111bbbb')
  assert.equal(chatName('s1'), 'chat-s1')
})

test('a name in a text is found where the server finds it', () => {
  const names = (text: string) => splitChats(text).filter((_, i) => i % 2)
  assert.deepEqual(names('Xem @chat-7f3k2a9b, (@Chat-2B6T8W4N) và @chat-s1.'), ['chat-7f3k2a9b', 'Chat-2B6T8W4N', 'chat-s1'])
  for (const text of ['chat-7f3k2a9b', 'me@chat-7f3k2a9b', '@@chat-7f3k2a9b', '@chat-7f3k2a9b-old', '@chat-7f3k2a9bc', '@chat-']) assert.deepEqual(splitChats(text), [text])
  assert.deepEqual(splitChats('Use @chat-7f3k2a9b now'), ['Use ', 'chat-7f3k2a9b', ' now'])
})

test('a name becomes the title of the one chat that has it', () => {
  assert.deepEqual(chatNamed(CHATS, 'chat-7f3k2a9b'), { id: 'ses_4c1e7f3k2a9b', title: 'Giá cho gói năm' })
  assert.deepEqual(chatNamed(CHATS, 'CHAT-2B6T8W4N'), { id: 'ses_4c1e2b6t8w4n', title: 'Untitled' })
  assert.deepEqual(chatNamed(CHATS, 'chat-s1'), { id: 's1', title: 'Short' })
})

test('a chat that the page does not have, or that two chats could be, is another chat', () => {
  assert.equal(chatNamed(CHATS, 'chat-1m2n3p4q'), 'another')
  assert.equal(chatNamed(CHATS, 'chat-9d8m1x5q'), 'another')
})

test('words that only look like a name stay as they were written', () => {
  for (const name of ['chat-support', 'chat-platform', 'chat-bot', 'chat-24', 'chat-helpdesk']) assert.equal(chatNamed(CHATS, name), null, name)
})

test('a line without links has the title instead of the short name', () => {
  assert.equal(withTitles('Xem @chat-7f3k2a9b, @chat-1m2n3p4q và @chat-support.', CHATS), 'Xem Giá cho gói năm, another chat và @chat-support.')
  assert.equal(withTitles('No name here', CHATS), 'No name here')
})
