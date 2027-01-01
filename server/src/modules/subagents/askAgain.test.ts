import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { askRowOf } from '../runs/testing/turns.ts'
import type { RunSpec } from '../machines/index.ts'
import { answer, asker, askRun, asksOf, leaves, office, oldChat, question, refusal, wakesOf } from './testing/asks.ts'
import { PROGRAMS, type Bench } from './testing/bench.ts'

const PRICES = 'chat-prices00'

const fails = (s: Bench, spec: RunSpec, reason: string, error = 'It broke.') => s.report(spec, [{ type: 'failed', reason, error }])

async function asked(message = 'What does it cost?') {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const sent = question(s, main, PRICES, message)
  return { s, main, sent, copy: await askRun(s) }
}

for (const reason of ['conversation_gone', 'folder_busy', 'agent_outdated']) test(`a copy that fails with ${reason} is answered from the saved messages, in the same call`, async () => {
  const { s, main, sent, copy } = await asked()
  await fails(s, copy, reason)
  const saved = await askRun(s, [copy.id])
  assert.deepEqual([saved.ask ?? null, saved.mode, saved.web, saved.resumeSessionId ?? null], [null, 'chat', false, null])
  assert.match(saved.prompt, /Legan saved it[\s\S]*How much is it\?[\s\S]*It costs 700\.[\s\S]*What does it cost\?/)
  await s.done(saved, { text: 'It says 700.' })
  assert.match((await sent.told()).text, /It could read only the messages of that chat, not its files\.[\s\S]*It says 700\./)
  assert.deepEqual((await asksOf(s, main)).map(({ tries }) => tries), [2])
})

test('a copy that is gone when the next question comes is made anew', async () => {
  const { s, main, sent, copy } = await asked()
  await s.done(copy, { text: 'It costs 700.' })
  await sent.told()
  const next = question(s, main, PRICES, 'And the tax?')
  const again = await askRun(s, [copy.id])
  assert.equal(again.ask, 'again')
  await fails(s, again, 'not_a_copy')
  const fork = await askRun(s, [copy.id, again.id])
  assert.equal(fork.ask, 'fork')
  assert.match(fork.prompt, /What does it cost\?[\s\S]*And the tax\?/)
  await s.done(fork, { text: 'The tax is 70.' })
  assert.match((await next.told()).text, /new copy of that chat[\s\S]*The tax is 70/)
})

test('a chat that is too large says so, and nothing is tried again', async () => {
  const { s, main, sent, copy } = await asked()
  await fails(s, copy, 'conversation_too_large', 'This chat is too large to copy.')
  const { text, isError } = await sent.told()
  assert.ok(!isError)
  assert.match(text, /chat-prices00 couldn’t answer: This chat is too large to copy\./)
  assert.deepEqual((await asksOf(s, main)).map(({ tries }) => tries), [1])
})

test('a copy that fails after the call is tried again, and its answer comes with the next turn', async () => {
  const { s, main, sent, copy } = await asked()
  await leaves(sent)
  await s.done(main)
  await fails(s, copy, 'conversation_gone')
  await s.drain()
  await s.drain()
  await s.done(await askRun(s, [copy.id]), { text: 'It says 700.' })
  await s.drain()
  await s.drain()
  const [wake, ...more] = await wakesOf(s, main)
  assert.equal(more.length, 0)
  assert.match(wake!.prompt, /has answered your question\. It could read only the messages[\s\S]*It says 700\./)
})

test('without a program that can make a copy, the saved messages answer', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  await s.poll(s.desk, { agents: PROGRAMS })
  const { copy, told } = await answer(s, main, PRICES, 'What does it cost?', 'It says 700.')
  assert.equal(copy.ask, undefined)
  assert.match(told, /only the messages of that chat/)
})

test('stop on the chat that asked stops its question, and nobody is woken', async () => {
  const { s, main, sent } = await asked()
  await leaves(sent)
  await s.runs.stop(s.me, main.id as RunId)
  await s.drain()
  assert.deepEqual((await asksOf(s, main)).map(({ stopped }) => stopped), ['with_main'])
  await s.drain()
  assert.deepEqual(await wakesOf(s, main), [])
})

test('a deleted chat that asked leaves nothing of its questions', async () => {
  const { s, main, sent, copy } = await asked('What about SECRETWORD?')
  await leaves(sent)
  await s.write('agentSessions', main.sessionId, null)
  await s.drain()
  await s.drain()
  assert.deepEqual(await asksOf(s, main), [])
  await s.done(copy, { text: 'The SECRETWORD costs 700.' })
  assert.doesNotMatch((await askRowOf(s.platform.db, copy.id as RunId)).all, /SECRETWORD/)
})

test('a deleted chat that is asked gives no answer', async () => {
  const { s, main, sent, copy } = await asked()
  await leaves(sent)
  await s.write('agentSessions', 'ses-prices00', null)
  await s.drain()
  assert.deepEqual((await asksOf(s, main)).map(({ stopped }) => stopped), ['with_main'])
  await s.report(copy, [{ type: 'done', text: 'It costs 700, plus tax.' }]).catch(() => null)
  await s.done(main)
  await s.drain()
  await s.drain()
  assert.doesNotMatch(JSON.stringify(await wakesOf(s, main)), /plus tax/)
  assert.match(await refusal(question(s, await asker(s, { sessionId: main.sessionId }), PRICES)), /no chat/)
})

test('a question that waited too long for its computer is dropped, and wakes nobody', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const sent = question(s, main, PRICES)
  await leaves(sent)
  await s.done(main)
  s.platform.clock.advance(31 * 60_000)
  assert.deepEqual((await s.poll(s.desk)).map(({ id }) => id), [])
  await s.drain()
  await s.drain()
  const [row] = await asksOf(s, main)
  const { state, reason } = await askRowOf(s.platform.db, row!.run)
  assert.deepEqual([state, reason], ['failed', 'ask_too_late'])
})

for (const isBack of [true, false]) test(`a computer that goes away while it answers and ${isBack ? 'comes back: the saved messages answer' : 'stays away: the chat that asked hears it'}`, async () => {
  const { s, main, sent, copy } = await asked()
  await leaves(sent)
  await s.report(copy, [])
  await s.done(main)
  s.platform.clock.advance(10 * 60_000)
  await s.runs.sweep()
  const { state, reason } = await askRowOf(s.platform.db, copy.id as RunId)
  assert.deepEqual([state, reason], ['failed', 'ask_lost'])
  if (isBack) await s.poll(s.desk)
  await s.drain()
  await s.drain()
  if (isBack) {
    await s.done(await askRun(s, [copy.id]), { text: 'It says 700.' })
    await s.drain()
    await s.drain()
  }
  const [wake, ...more] = await wakesOf(s, main)
  assert.equal(more.length, 0)
  assert.match(wake!.prompt, isBack ? /only the messages of that chat[\s\S]*It says 700/ : /chat-prices00 couldn’t answer\.[\s\S]*lost contact/)
})

test('a newest turn that was hidden at the plan and can be read again before the start is the one that answers', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const late = await oldChat(s, 'ses-prices00', [['And now?', 'Now 900.']])
  const deleted = new Set<string>([late.id])
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  const main = await asker(s)
  const { asks } = s.runs
  const { plan } = asks
  const plans: (readonly RunId[])[] = []
  asks.plan = async (accountId, person, where) => {
    const made = await plan(accountId, person, where)
    plans.push(where.hidden)
    deleted.clear()
    return made
  }
  const { copy } = await answer(s, main, 'chat-prices00', 'What is it now?', 'It is 900.')
  assert.deepEqual(plans, [[late.id], []])
  assert.equal(copy.resumeSessionId, `agent-${late.id.replace('_', '-')}`)
})
