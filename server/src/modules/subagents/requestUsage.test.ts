import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { MESSAGES_PER_REQUEST, PER_REQUEST } from './limits.ts'
import { messagesOf, ofRequest } from './requestUsage.ts'
import { asker, leaves, office, oldChat, send } from './testing/asks.ts'
import { hands } from './testing/consent.ts'
import { sentBefore } from './testing/messagesBefore.ts'
import { beside, deadlocksIn, meetAtQuery, meetAtWrite } from './testing/sideBySide.ts'
import { sayAs } from './testing/waiting.ts'
import { calm, give, TO, working } from './testing/work.ts'

const THIRD = 'ses-third000'
const FOURTH = 'ses-fourth00'
const COUNT = /from subagents_starts where account_id = \$1 and request_run = \$2 and is_next/

async function together(t: TestContext) {
  const s = await office()
  for (const session of [TO, THIRD, FOURTH]) await oldChat(s, session)
  const main = await asker(s)
  await give(s, main)
  const peer = await working(s)
  await s.report(peer, [])
  const other = await beside(s)
  t.after(() => other.platform.close())
  const starts = () => ofRequest(s.platform.db, s.me, main.id, false)
  const messages = () => messagesOf(s.platform.db, s.runs.line, s.me, main.id)
  const work = () => sayAs(other, peer, 'a', 'message_chat', { messages: [{ chat: s.runs.search.nameOf(FOURTH), message: 'Other task', kind: 'work' }] })
  return { s, main, peer, other, starts, messages, work }
}

test('two chats on two servers share the last start of one request', async t => {
  const { s, main, peer, other, starts } = await together(t)
  for (let n = 1; n < PER_REQUEST; n++) await s.done(await s.works((await s.started(main.id)).run))
  const [first, second] = await meetAtWrite(s, /insert into subagents_starts/, () => s.start(main.id), () => other.subagents.start(s.me, { run: peer.id as RunId, key: 'part', title: 'Part', task: 'Read' }))
  assert.ok(first.ok)
  assert.ok(!second.ok && second.reason === 'too_many_for_request')
  assert.equal(await starts(), PER_REQUEST)
})

test('two chats on two servers share the last message of one request', async t => {
  const { s, main, work, messages } = await together(t)
  await sentBefore(s, main, MESSAGES_PER_REQUEST - 2)
  const [, second] = await meetAtWrite(s, COUNT, () => give(s, main, 'Another task', s.runs.search.nameOf(THIRD)), work)
  assert.match(second, /already sent 20 messages/)
  assert.equal(await messages(), MESSAGES_PER_REQUEST)
})

for (const kind of ['ask', 'review', 'work'] as const) for (const approved of [false, true]) {
  test(`a message of kind ${kind}${approved ? ' approved by the person' : ''} and a message to a busy sub-agent compete for one place`, async t => {
    const { s, main, peer, other, messages } = await together(t)
    const sub = await s.started(peer.id)
    const one = () => send(s, main, 'message_chat', { messages: [{ chat: s.runs.search.nameOf(THIRD), message: 'Compare', kind }] })
    const person = hands(s, main.sessionId)
    if (approved) {
      await s.settings({}, { otherChats: 'ask' })
      assert.match((await one().told()).text, /has to agree first/)
    }
    await sentBefore(s, main, MESSAGES_PER_REQUEST - 2)
    assert.equal(await messages(), MESSAGES_PER_REQUEST - 1)
    const next = () => other.subagents.start(s.me, { run: peer.id as RunId, key: 'last', title: 'Part', task: 'One more', to: sub.session })
    const [, second] = await meetAtWrite(s, /insert into subagents_asks/, async () => {
      if (approved) assert.equal((await person.press('yes')).state, 'sent')
      else if (kind === 'work') assert.equal((await one().told()).isError, false)
      else await leaves(one())
    }, next)
    assert.ok(!second.ok && second.reason === 'too_many_messages', JSON.stringify(second))
    assert.equal(await messages(), MESSAGES_PER_REQUEST)
  })
}

test('a refused start spends nothing and a completed start still counts after deletion', async () => {
  const s = await office()
  const main = await asker(s)
  await s.refused(main.id, { task: '' })
  for (let n = 0; n < PER_REQUEST; n++) {
    const sub = await s.started(main.id)
    await s.done(await s.works(sub.run))
    if (n === 0) {
      await s.write('agentSessions', sub.session, null)
      await calm(s)
    }
  }
  assert.equal((await s.refused(main.id)).reason, 'too_many_for_request')
})

test('two sub-agents of one request are deleted one after the other, and both starts still count', async t => {
  const { s, main, starts } = await together(t)
  const subs = [await s.started(main.id), await s.started(main.id)]
  for (const { session } of subs) {
    await s.write('agentSessions', session, null)
    await calm(s)
    assert.equal(await starts(), 2)
  }
})

test('deleting the chat that gave work preserves its counts for the chat that received it', async t => {
  const { s, main, peer, other, starts, messages, work } = await together(t)
  const sub = await s.started(main.id)
  const busy = await s.works(sub.run)
  const next = await send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'Read more' }] }).told()
  assert.equal(next.isError, false)
  await s.done(busy)
  await calm(s)
  const [line] = (await s.runs.line.of(s.platform.db, s.me, main.sessionId)).filter(row => row.session === sub.session)
  assert.equal(line?.state, 'started')
  await s.done(await s.works(line.run!))
  assert.ok((await s.start(main.id, { to: sub.session, task: 'One last thing' })).ok)
  await sentBefore(s, main, MESSAGES_PER_REQUEST - 3)
  assert.deepEqual([await starts(), await messages()], [1, MESSAGES_PER_REQUEST])
  const deadlocks = deadlocksIn(s, other)
  const count = () => other.platform.db.tx(tx => messagesOf(tx, other.runs.line, s.me, main.id))
  const race = await meetAtQuery(other, [COUNT, /insert into subagents_spent/], 0, count, async () => {
    await s.write('agentSessions', main.sessionId, null)
    await calm(s)
  })
  assert.deepEqual(race, { isMet: true, wasFirst: true, answer: MESSAGES_PER_REQUEST })
  assert.deepEqual(deadlocks, [])
  assert.deepEqual([await starts(), await messages()], [1, MESSAGES_PER_REQUEST])
  assert.equal((await s.run(peer.id)).state, 'running')
  assert.match(await work(), /already sent 20 messages/)
})
