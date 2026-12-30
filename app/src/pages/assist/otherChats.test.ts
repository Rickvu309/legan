import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentSession } from '../../../../shared/index.ts'
import { beside, chatName, findChats } from './otherChats.ts'

const chat = (id: string, title: string, at: string, rest: Partial<AgentSession> = {}): AgentSession => ({
  id, title, createdAt: at, issue: null, document: null, project: null, agent: 'claude', activities: [], plan: null, sessionId: null, creator: 'me',
  runs: [{ id: `run-${id}`, state: 'done' }], ...rest,
} as AgentSession)

const CHATS = [
  chat('ses_AAAA-1111bbbb', 'Đặt giá cho gói năm', '2026-12-01T00:00:00Z'),
  chat('ses_2222cccc', 'Price of the yearly plan', '2026-12-03T00:00:00Z'),
  chat('ses_3333dddd', 'Price for a partner', '2026-12-02T00:00:00Z', { creator: 'someone' }),
  chat('ses_4444eeee', 'Price not sent yet', '2026-12-02T00:00:00Z', { runs: [] }),
]
const titles = (words: string, current: string | null = null) => findChats(CHATS, 'me', current, words).map(one => one.title)

test('a chat has the same short name here as in the tools of an agent', () => {
  assert.equal(chatName('ses_AAAA-1111bbbb'), 'chat-1111bbbb')
  assert.equal(chatName('s1'), 'chat-s1')
})

test('the list has the chats of this person that were sent, the newest first, without the open one', () => {
  assert.deepEqual(titles(''), ['Price of the yearly plan', 'Đặt giá cho gói năm'])
  assert.deepEqual(titles('', 'ses_2222cccc'), ['Đặt giá cho gói năm'])
})

test('a chat is found by any words of its title, without accents, and by its short name', () => {
  assert.deepEqual(titles('plan price'), ['Price of the yearly plan'])
  assert.deepEqual(titles('dat gia'), ['Đặt giá cho gói năm'])
  assert.deepEqual(titles('chat-2222'), ['Price of the yearly plan'])
})

test('a whole short name closes the list, so Enter sends the message', () => {
  assert.deepEqual(titles('chat-2222cccc'), [])
  assert.deepEqual(titles('chat-2222cccc price'), [])
})

test('two chats with one title show when they were used last, and other chats do not', () => {
  const twins = [chat('ses_5555ffff', 'Notes', '2025-03-04T10:00:00Z'), chat('ses_6666aaaa', 'Notes', '2025-05-06T10:00:00Z'), chat('ses_7777bbbb', 'Notes too', '2025-05-07T10:00:00Z')]
  assert.deepEqual(findChats(twins, 'me', null, 'notes').map(one => [one.title, one.when?.split(',')[0]]), [['Notes too', undefined], ['Notes', 'May 6'], ['Notes', 'Mar 4']])
})

test('beside records there is room for two chats, and a message that names a record is sent', () => {
  const records = Array.from({ length: 12 }, (_, i) => ({ key: `REQ-${i + 1}`, title: `Login ${i + 1}`, icon: 'requirement' }))
  const find = (words: string) => records.filter(one => words.toLowerCase().split(/\s+/).filter(Boolean).every(word => `${one.key} ${one.title}`.toLowerCase().includes(word)))
  const chats = [chat('ses_8888cccc', 'REQ-1 need a login', '2026-12-01T00:00:00Z'), chat('ses_9999dddd', 'Login talk', '2026-12-02T00:00:00Z'), chat('ses_0000eeee', 'Lunch', '2026-12-03T00:00:00Z')]
  const listed = (words: string, all = chats) => beside(find, asked => findChats(all, 'me', null, asked))(words).slice(0, 8).map(one => one.key)
  assert.deepEqual(listed('').slice(-3), ['REQ-6', '@chat-0000eeee', '@chat-9999dddd'])
  assert.deepEqual(listed('', chats.slice(0, 1)).slice(-2), ['REQ-7', '@chat-8888cccc'])
  assert.equal(listed('', []).length, 8)
  assert.deepEqual([listed('REQ-1 need'), listed('req-1 login 1')[0]], [[], 'REQ-1'])
  assert.deepEqual(beside(find, null)('REQ-12').map(one => one.key), ['REQ-12'])
  assert.deepEqual(listed('login talk'), ['@chat-9999dddd'])
})
