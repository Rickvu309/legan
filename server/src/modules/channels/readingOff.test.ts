import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, buttonsOn, history, texts } from './testing/chatting.ts'
import { postUpdate, type Setup } from './testing/support.ts'
import { talking } from './testing/talking.ts'
import { atWork } from './testing/working.ts'

async function working(t: TestContext) {
  const work = await atWork(t, { thread: 'on' })
  const { s, claimed, computer, drain, patch, write } = work
  assert.deepEqual((await patch({ mayRead: false })).body['reads'], { on: false, lastAt: null })
  const asks = async (text: string) => {
    await write(text)
    s.platform.clock.advance(2000)
    await s.conversation.look()
    const run = await claimed()
    assert.equal(run.mode, 'chat')
    await computer.finish(run, 'All right.')
    await drain()
    return run.prompt
  }
  return { ...work, asks }
}

const press = async (s: Setup, data: string) => {
  const { rows } = await s.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  await postUpdate(s, { update_id: 9001, callback_query: { id: 'press', from: { id: an.id, is_bot: false }, message: { message_id: Number(rows[0]?.id), chat: { id: an.id, type: 'private' }, date: 0 }, data } })
  return s.telegramCalls.find(call => call.method === 'answerCallbackQuery')?.body['text']
}

test('with reading off the daily note still names the work, and the next answer gets none of it', async t => {
  const c = await working(t)
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'due', collection: 'issues', id: 'ABC-13', op: 'put', data: { title: 'Send the bill', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [], dueDate: '2026-12-17' } }])
  await c.patch({ note: '08:00' })
  await c.at('2026-12-17T08:00:00Z')
  assert.match(texts(c.s).at(-1) ?? '', /^Legan: your daily note\.[\s\S]*ABC-13 Send the bill/)
  await c.write('/now')
  assert.match(texts(c.s).at(-1) ?? '', /ABC-13 Send the bill/)
  await c.computer.claim()
  assert.doesNotMatch(await c.asks('What is new?'), /ABC-1|Send the bill|Client memo/)
})

test('with reading off “Try again” starts the work, which reads its own issue, and the next answer gets none of it', async t => {
  const c = await working(t)
  await c.begins()
  await c.computer.fail(await c.claimed(), 'The disk is full.')
  await c.drain()
  const again = buttonsOn(c.s.telegramCalls.findLast(call => call.method === 'sendMessage')).find(button => button.text === 'Try again')
  assert.equal(await press(c.s, again?.callback_data ?? ''), 'All right, I’ll try again.')
  const run = await c.claimed()
  assert.match(run.prompt, /Client memo/)
  await c.computer.finish(run, 'The total is 4100.')
  await c.drain()
  assert.doesNotMatch(await c.asks('What is new?'), /ABC-1|Client memo|disk is full|4100/)
})

async function switchedOff(t: TestContext) {
  const c = await talking(t)
  const off = async () => assert.equal((await c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mayRead: false }) })).status, 200)
  const prompt = async (text: string) => {
    await c.write(text)
    const turn = await c.turn()
    await turn.done()
    await c.settle()
    return turn.run.prompt
  }
  return { ...c, off, prompt }
}

test('with reading off a result comes back whole, and the next answer gets only the title and state of its issue', async t => {
  const c = await switchedOff(t)
  await c.off()
  await c.asked('Write the client memo')
  await c.settle()
  const [run] = await c.work()
  assert.match(run?.prompt ?? '', /Write the client memo/)
  assert.ok(run)
  await c.computer.finish(run, 'The total is 4100.')
  assert.match((await c.settle()).join(), /The total is 4100/)
  const next = await c.prompt('And now?')
  assert.match(next, /ISS-1 \| \w+ \| Write the client memo/)
  assert.doesNotMatch(next, /The total is|\b4100\b/)
})

test('with reading off “Not this” takes the work back, and the next answer gets none of what Legan said about it', async t => {
  const c = await switchedOff(t)
  await c.off()
  await c.asked('Write the client memo')
  await c.platform.outbox.drain()
  c.platform.clock.advance(1000)
  const pick = c.telegramCalls.map(buttonsOn).flat().find(button => button.text === 'Not this')
  assert.equal(await press(c.s, pick?.callback_data ?? ''), 'All right.')
  assert.match((await c.settle()).join(), /Send it again the way you meant it/)
  assert.doesNotMatch(await c.prompt('And now?'), /Send it again the way you meant it/)
})

test('with reading off the next answer does not get the title of an issue that came from a forwarded message', async t => {
  const c = await switchedOff(t)
  await c.off()
  c.platform.clock.advance(1000)
  await c.write('Staff plan for the spring', { forward_origin: { type: 'hidden_user', sender_user_name: 'Binh', date: 1 } })
  await c.settle()
  const said = (await history(c.s, c.headers)).filter(entry => entry.author === 'legan')
  assert.match(JSON.stringify(said), /ISS-1[^"]*Staff plan/)
  assert.doesNotMatch(await c.prompt('And now?'), /ISS-1|Staff plan/)
})
