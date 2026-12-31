import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { asker, askRuns, asksOf, office, oldChat, send } from './testing/asks.ts'
import { sendEach } from './several.ts'
import { turnsOf, working } from './testing/work.ts'

async function chats(...sessions: string[]) {
  const s = await office()
  for (const session of sessions) await oldChat(s, session)
  return { s, main: await asker(s), names: sessions.map(session => s.runs.search.nameOf(session)) }
}

test('one call asks two chats, gives work to a third and starts nothing in a chat that is not there', async () => {
  const { s, main, names: [prices, dates, offer] } = await chats('ses-prices00', 'ses-dates000', 'ses-offer000')
  const sent = send(s, main, 'message_chat', { messages: [
    { chat: prices, message: 'What does it cost?', kind: 'ask' }, { chat: 'chat-nothere0', message: 'Hello?', kind: 'ask' },
    { chat: offer, message: 'Write the offer', kind: 'work' }, { chat: dates, message: 'When is it?', kind: 'ask' },
  ] }).told()
  for (const copy of (await askRuns(s, 2)).toReversed()) await s.done(copy, { text: `${copy.prompt.includes('What does it cost?') ? 'It costs 700.' : 'In May.'} ${'x'.repeat(20_000)}` })
  const { text, isError } = await sent
  assert.equal(isError, false, text)
  const parts = text.split(/\n\n(?=\d\. To )/)
  assert.deepEqual(parts.map(part => part.split('\n')[0]), [`1. To ${prices}:`, '2. To chat-nothere0, refused:', `3. To ${offer}:`, `4. To ${dates}:`])
  assert.match(parts[0]!, /It costs 700\.[\s\S]*Cut here/)
  assert.match(parts[2]!, /has the work\. It starts now/)
  assert.match(parts[3]!, /In May\.[\s\S]*Cut here/)
  assert.ok(text.length < 26_000, `${text.length}`)
  await working(s, 'Write the offer', 'ses-offer000')
})

test('a call that names a chat twice, or more than five chats, sends nothing', async () => {
  const { s, main, names: [prices, dates] } = await chats('ses-prices00', 'ses-dates000')
  for (const [messages, why] of [
    [[prices, dates, `@${prices}`], /is in this call more than once\. [\s\S]*Nothing was sent/],
    [Array.from({ length: 6 }, (_, i) => `chat-number${i}0`), /at most 5 messages, and this call sent nothing/],
  ] as const) {
    const { text, isError } = await send(s, main, 'message_chat', { messages: messages.map(chat => ({ chat, message: 'Do it', kind: 'work' })) }).told()
    assert.ok(isError)
    assert.match(text, why)
  }
  assert.equal((await turnsOf(s)).length, 1)
  assert.deepEqual(await asksOf(s, main), [])
})

test('a call with more messages than the request has left sends only as many as are left, and says so for each of the others', async () => {
  const { s, main, names } = await chats('ses-prices00', 'ses-dates000', 'ses-offer000', 'ses-place000')
  await s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select $1, 'main-x', 'k' || i, $1, $2, $2, 'x', 'ask-x', 'run_x' || i, now() from generate_series(1, 18) i`, [s.me, main.id])
  const [prices, dates, offer, place] = names
  const sent = send(s, main, 'message_chat', { messages: [{ chat: prices, message: 'How much?', kind: 'ask' }, { chat: dates, message: 'When?', kind: 'ask' }, { chat: place, message: 'Where?', kind: 'ask' }, { chat: offer, message: 'Write the offer', kind: 'work' }] }).told()
  const [copy] = await askRuns(s, 1)
  await s.done(copy!, { text: 'I know it.' })
  const { text, isError } = await sent
  assert.equal(isError, false, text)
  assert.equal(text.match(/already sent 20 messages/g)?.length, 2)
  assert.equal(text.match(/, refused:/g)?.length, 2)
  assert.match(text, /I know it\./)
  assert.match(text, /chat-offer000 has the work/)
})

test('the same call again sends nothing twice', async () => {
  const { s, main, names } = await chats('ses-prices00', 'ses-dates000')
  const call = () => send(s, main, 'message_chat', { messages: names.map(chat => ({ chat, message: 'Write the offer', kind: 'work' })) }).told()
  await call()
  assert.equal((await call()).text.match(/has this work already/g)?.length, 2)
})

test('a call whose every message is refused is an error, and a closed turn ends the whole call', async () => {
  const two = [{ chat: 'A1', message: 'Go' }, { chat: 'A2', message: 'Go' }]
  await assert.rejects(sendEach(two, async ({ chat }) => { throw new HttpError(409, 'busy', `${chat} is busy.`) }), /1\. To A1, refused:\nA1 is busy\.\n\n2\. To A2, refused:\nA2 is busy\./)
  await assert.rejects(sendEach(two, async ({ chat }) => { throw new HttpError(chat === 'A1' ? 401 : 409, 'tools_closed', 'Closed.') }), { status: 401 })
})
