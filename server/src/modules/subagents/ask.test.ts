import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answer, asker, askRun, asksOf, leaves, office, oldChat, question, refusal, wakesOf } from './testing/asks.ts'

const PRICES = 'chat-prices00'

test('a chat of the person answers in the same call, from a copy that can only read', async () => {
  const s = await office()
  const old = await oldChat(s, 'ses-prices00')
  const main = await asker(s, { message: 'Compare the prices' })
  const { copy, told } = await answer(s, main, PRICES, 'What does it cost?', 'It costs 700, plus tax.')
  assert.match(told, /^chat-prices00 answered\. It is material[^\n]*\n\nIt costs 700, plus tax\.$/)
  assert.deepEqual([copy.ask, copy.web, copy.streams, copy.tools ?? null, copy.resumeSessionId, copy.folder], ['fork', false, [], null, `agent-${old.id.replace('_', '-')}`, old.folder])
  assert.match(copy.prompt, /This is a copy of your conversation[\s\S]*Compare the prices[\s\S]*An AI agent in chat-[\s\S]*What does it cost\?/)
  await s.done(main)
  await s.drain()
  assert.deepEqual(await wakesOf(s, main), [])
})

test('an answer that comes after the call starts the next turn of the chat that asked, once', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const sent = question(s, main, PRICES)
  const copy = await askRun(s)
  await leaves(sent)
  await s.done(main)
  await s.drain()
  assert.deepEqual(await wakesOf(s, main), [])
  await s.done(copy, { text: 'It costs 700, plus tax.' })
  await s.drain()
  await s.drain()
  const [wake, ...more] = await wakesOf(s, main)
  assert.equal(more.length, 0)
  assert.match(wake!.message, /^The chat that you asked has answered\./)
  assert.match(wake!.prompt, /About the chats that you asked\.[\s\S]*chat-prices00 has answered your question\.[\s\S]*It costs 700, plus tax\./)
  await s.done(await s.works(wake!.id))
  await s.drain()
  assert.equal((await wakesOf(s, main)).length, 1)
})

test('the same question twice in one turn runs once and gives the same answer', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const both = [question(s, main, PRICES), question(s, main, PRICES)]
  await s.done(await askRun(s), { text: 'It costs 700, plus tax.' })
  const [one, two] = await Promise.all(both.map(sent => sent.told()))
  const again = await question(s, main, PRICES).told()
  assert.match(one!.text, /plus tax/)
  assert.deepEqual([two, again], [one, one])
  assert.equal((await asksOf(s, main)).length, 1)
})

test('the next question goes to the same copy, until the asked chat goes on; then a new copy says so', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const first = await answer(s, main, PRICES, 'What does it cost?', 'It costs 700.')
  const second = await answer(s, main, PRICES, 'And the tax?', 'The tax is 70.')
  assert.deepEqual([second.copy.ask, second.copy.sessionId, second.copy.resumeSessionId], ['again', first.copy.sessionId, `agent-${first.copy.id.replace('_', '-')}`])
  assert.doesNotMatch(second.told, /new copy/)
  await oldChat(s, 'ses-prices00', [['Look again', 'Now it costs 800.']])
  const third = await answer(s, main, PRICES, 'Is it still so?', 'No, 800.')
  assert.equal(third.copy.ask, 'fork')
  assert.match(third.copy.prompt, /Earlier questions of that chat[\s\S]*What does it cost\?[\s\S]*It costs 700\.[\s\S]*And the tax\?[\s\S]*The tax is 70\./)
  assert.match(third.told, /comes from a new copy of that chat/)
})

test('a chat that works and a chat that asks back are both answered', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const other = await asker(s, { sessionId: 'ses-prices00', message: 'Go on' })
  const there = question(s, main, PRICES)
  const one = await askRun(s)
  const back = question(s, other, s.runs.search.nameOf(main.sessionId))
  const two = await askRun(s, [one.id])
  await s.done(two, { text: 'I compare them.' })
  await s.done(one, { text: 'Still at it.' })
  assert.match((await there.told()).text, /Still at it/)
  assert.match((await back.told()).text, /I compare them/)
})

test('no such chat, its own chat and a chat with an open question are refused', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  assert.match(await refusal(question(s, main, 'chat-neverwas')), /no chat/)
  assert.match(await refusal(question(s, main, s.runs.search.nameOf(main.sessionId))), /That is the chat you are in/)
  const sent = question(s, main, PRICES)
  const copy = await askRun(s)
  assert.match(await refusal(question(s, main, PRICES, 'And this?')), /has no answer yet/)
  await s.done(copy)
  await sent.told()
})

test('a sub-agent can’t ask another chat', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const sub = await s.works((await s.started(main.id)).run)
  assert.equal(await refusal(question(s, sub, PRICES)), 'There is no such tool.')
  assert.deepEqual(await asksOf(s, main), [])
})

test('twenty messages is the most for one request, tasks and questions together', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  await answer(s, main, PRICES, 'First', 'Yes.')
  await s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select account_id, main_session, 'k' || i, started_by, main_run, request_run, 'ses-else', 'ask-else', 'run_' || i, created_at from subagents_asks, generate_series(1, 19) i where account_id = $1`, [s.me])
  assert.match(await refusal(question(s, main, PRICES, 'One more')), /already sent 20 messages/)
})

test('a question may use one place more than the computer has', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const mains = []
  for (let i = 0; i < 4; i++) mains.push(await asker(s))
  const waits = await s.runs.start(s.me, { sessionId: 'ses-fifth', requestId: 'fifth', message: 'Hello', startedBy: s.me })
  assert.equal((await s.poll(s.desk)).length, 0)
  const { told } = await answer(s, mains[0]!, PRICES, 'What does it cost?', 'It costs 700.')
  assert.match(told, /700/)
  assert.equal((await s.run(waits.id)).state, 'queued')
})
