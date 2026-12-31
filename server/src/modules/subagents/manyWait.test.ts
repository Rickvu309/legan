import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { asker, askRun, asksOf, office, oldChat, send } from './testing/asks.ts'

const ASKERS = 4
const ASKED = Array.from({ length: 13 }, (_, i) => `look${String(i).padStart(4, '0')}`)
const EACH_CALL = 5
const ALL = ASKERS * ASKED.length
const CONNECTIONS = 20

const wordsOf = (main: RunSpec, chat: string) => `What did ${chat} find for ${main.sessionId}?`
const answerOf = (question: string) => `Answer to: ${question}`

test('50 questions that wait at the same time hold no database connection, and each gets its own answer', async () => {
  const s = await office()
  for (const chat of ASKED) await oldChat(s, `ses-${chat}`)
  const mains: RunSpec[] = []
  for (let i = 0; i < ASKERS; i++) mains.push(await asker(s))
  const calls = mains.flatMap(main => [0, 1, 2].map(part => {
    const chats = ASKED.slice(part * EACH_CALL, (part + 1) * EACH_CALL)
    const sent = send(s, main, 'message_chat', { messages: chats.map(chat => ({ chat: `chat-${chat}`, message: wordsOf(main, chat), kind: 'ask' })) })
    return { main, chats, told: sent.told(), isOver: false }
  }))
  for (const call of calls) void call.told.finally(() => { call.isOver = true })

  const count = async () => (await Promise.all(mains.map(main => asksOf(s, main)))).flat().length
  for (let i = 0; i < 1000 && await count() < ALL; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(await count(), ALL)

  let holding = 0
  const all = Promise.withResolvers<void>()
  await Promise.all(Array.from({ length: CONNECTIONS }, () => s.platform.db.tx(async tx => {
    await tx.query('select 1')
    if (++holding === CONNECTIONS) all.resolve()
    await all.promise
  })))
  assert.ok(calls.every(({ isOver }) => !isOver), 'all of them still wait')

  const seen: string[] = []
  for (let i = 0; i < ALL; i++) {
    const copy = await askRun(s, seen)
    seen.push(copy.id)
    const [question] = /What did look\d+ find for main-\d+\?/.exec(copy.prompt) ?? []
    await s.done(copy, { text: answerOf(question ?? 'nothing') })
  }
  for (const { main, chats, told } of calls) {
    const { text, isError } = await told
    assert.ok(!isError, text)
    assert.deepEqual(text.match(/Answer to: .*\?/g), chats.map(chat => answerOf(wordsOf(main, chat))))
  }
})
