import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { linkBot, OTHER_TOKEN, postUpdate, privateMessage, runner, setup, signIn } from './testing/support.ts'
import { talking } from './testing/talking.ts'

async function working(t: Parameters<typeof talking>[0]) {
  const c = await talking(t)
  await c.write('/new Write a memo')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  return { ...c, run, state: async () => (await c.s.runs.get(c.accountId, run.id))?.state }
}

for (const words of ['/stop', '/stop please', '/stop now', '/stop all work, please', '/stop đi', 'Stop', 'stop, please.', 'Stop it!', 'Dừng', 'dừng lại']) test(`“${words}” stops the work that is going on`, async t => {
  const c = await working(t)
  await c.write(words)
  const said = await c.settle()
  assert.equal(await c.state(), 'stopping')
  assert.match(said.join('\n'), /^Stopped:/)
})

for (const words of ['/stop sending the weekly mail', '/stop now please all work', 'Stop sending the weekly mail', 'Stop?']) test(`“${words}” is a message like any other`, async t => {
  const c = await working(t)
  await c.write(words)
  await c.settle()
  assert.equal(await c.state(), 'running')
  const { prompt } = (await c.turn()).run
  assert.ok(prompt.endsWith(words))
  assert.match(prompt, /You can’t stop work\. If the person asks for that, tell them to send \/stop, which stops all they started here, or to open one piece of work in Legan and stop it there\./)
})

test('“Stop” stops an answer that is being written', async t => {
  const c = await talking(t)
  await c.write('What is due this week?')
  await c.turn()
  await c.write('Stop')
  assert.deepEqual(await c.settle(), ['Stopped:\n• My answer to “What is due this week?”'])
})

test('“Stop” when there is nothing to stop says so and starts nothing', async t => {
  const c = await talking(t)
  await c.write('Stop')
  assert.deepEqual(await c.settle(), ['Nothing I can stop from here was running. Send /now to see all your work.'])
  assert.deepEqual([await c.items(), await c.computer.claim()], [[], []])
})

test('“Stop” as a reply to one message leaves the work going and is answered with what /stop does', async t => {
  const c = await working(t)
  await c.write('Stop', { reply_to_message: { message_id: 101, from: { id: an.id, is_bot: false } } })
  const said = await c.settle()
  assert.equal(await c.state(), 'running')
  assert.equal(said.length, 1)
  assert.match(said[0] ?? '', /^I haven’t stopped anything\. Send \/stop to stop /)
  assert.equal((await c.items()).length, 1)
})

for (const [how, more] of [['forwarded', { forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }], ['with a file', { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'a.txt', file_size: 10 } }]] as const) test(`“Stop” ${how} leaves the work going`, async t => {
  const c = await working(t)
  await c.write('Stop', more)
  await c.settle()
  assert.equal(await c.state(), 'running')
})

test('with the conversation off, “Stop” stops the work and starts nothing', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { text: 'Write a memo' }))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  await postUpdate(s, privateMessage(an, { text: 'Tables too' }))
  await settleAll(s)
  s.telegramCalls.length = 0
  await postUpdate(s, privateMessage(an, { text: 'Stop' }))
  await settleAll(s)
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'stopping')
  assert.match(texts(s).join('\n'), /^Stopped:/)
  await computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'stopped' }])
  await settleAll(s)
  assert.deepEqual(await computer.claim(), [])
})

test('“Stop” stops only the work of the person who writes it', async t => {
  const c = await working(t)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await linkBot(c.s, other.accountId, { id: 7000000002, username: 'binh' }, OTHER_TOKEN)
  await postUpdate(c.s, privateMessage({ id: 7000000002, username: 'binh' }, { text: 'Stop' }), OTHER_TOKEN)
  await c.settle()
  assert.equal(await c.state(), 'running')
})

for (const words of ['/stop this', '/stop it', '/stop that, please']) test(`“${words}” as a reply to one of two works stops neither and says what /stop does`, async t => {
  const c = await working(t)
  await c.write('/new Write the price list')
  await c.settle()
  const [second] = await c.work()
  assert.ok(second)
  await c.write(words, { reply_to_message: { message_id: 101, from: { id: an.id, is_bot: false } } })
  const said = await c.settle()
  assert.deepEqual([await c.state(), (await c.s.runs.get(c.accountId, second.id))?.state], ['running', 'running'])
  assert.equal(said.length, 1)
  assert.match(said[0] ?? '', /^I haven’t stopped anything\. Send \/stop to stop /)
})

for (const words of ['/stop', '/stop please', '/stop all']) test(`“${words}” as a reply stops what the person started`, async t => {
  const c = await working(t)
  await c.write(words, { reply_to_message: { message_id: 101, from: { id: an.id, is_bot: false } } })
  await c.settle()
  assert.equal(await c.state(), 'stopping')
})

const QUESTION = { reply_to_message: { message_id: 4242, from: { id: 1, is_bot: true } } }

function sentAsQuestion(s: Awaited<ReturnType<typeof talking>>['s'], text: string) {
  s.telegramAnswer.next = call => (JSON.stringify(call.body).includes(text) ? { status: 200, body: { ok: true, result: { message_id: 4242, chat: { id: call.body['chat_id'] } } } } : null)
}

async function askedBeside(t: Parameters<typeof talking>[0]) {
  const c = await working(t)
  await c.write('Look at the weekly mail')
  const turn = await c.turn()
  sentAsQuestion(c.s, 'Keep the weekly mail or stop it?')
  assert.equal(await turn.done('LEGAN_ASKS: Keep the weekly mail or stop it?'), 200)
  await c.settle()
  assert.equal((await c.entries()).at(-1)?.kind, 'question')
  assert.equal(c.s.telegramAnswer.next, null)
  return c
}

for (const [how, isReply] of [['', false], [' as a reply', true]] as const) for (const words of ['Stop', 'Stop it']) test(`“${words}”${how} after a question of Legan answers it, and other work goes on`, async t => {
  const c = await askedBeside(t)
  await c.write(words, isReply ? QUESTION : {})
  await c.settle()
  assert.equal(await c.state(), 'running')
  const { prompt } = (await c.turn()).run
  assert.match(prompt, /Keep the weekly mail or stop it\?/)
  assert.ok(prompt.includes(words))
})

test('/stop after a question of Legan stops the work', async t => {
  const c = await askedBeside(t)
  await c.write('/stop')
  await c.settle()
  assert.equal(await c.state(), 'stopping')
})

test('“Stop it” stops the work when Legan has said something after its question', async t => {
  const c = await askedBeside(t)
  await c.write('/now')
  await c.settle()
  await c.write('Stop it')
  await c.settle()
  assert.equal(await c.state(), 'stopping')
})

test('“Stop it” that was written before the question could be seen stops the work', async t => {
  const c = await askedBeside(t)
  await c.write('Stop it', { date: Math.floor(c.s.platform.clock.now().getTime() / 1000) - 60 })
  await c.settle()
  assert.equal(await c.state(), 'stopping')
})

test('“Stop” as a reply to the open question of a work is its answer', async t => {
  const c = await working(t)
  sentAsQuestion(c.s, 'Stop at page two or go on?')
  await c.computer.ask(c.run, 'Stop at page two or go on?')
  await c.settle()
  await c.write('Stop', QUESTION)
  await c.settle()
  const [answered] = await c.work()
  assert.match(answered?.prompt ?? '', /Stop$/m)
})
