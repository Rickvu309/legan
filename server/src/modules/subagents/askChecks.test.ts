import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { answer, asker, askRun, asksOf, FORKS, leaves, office, oldChat, question, refusal, wakesOf } from './testing/asks.ts'
import { PROGRAMS, turn, type Bench } from './testing/bench.ts'

const PRICES = 'chat-prices00'
const ASKED = 'ses-prices00'
const MAIL = { issueId: 'OUT-1', message: 'Mail: how much?', quoted: [[0, 5]] as [number, number][] }

const fails = (s: Bench, spec: RunSpec, error: string, reason?: string) => s.report(spec, [{ type: 'failed', error, ...(reason && { reason }) }])
const turnedOff = (s: Bench) => s.write('settings', 'computer', { agent: 'claude', models: {}, subagents: { on: false } })

async function raw(s: Bench, { tools }: RunSpec, chat: string) {
  const res = await s.call(tools!.path, tools!.token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'message_chat', arguments: { messages: [{ chat, message: 'Hello', kind: 'ask' }] } } })
  return [res.status, (await res.text()).replaceAll(chat, 'X')]
}

async function withMail() {
  const s = await office()
  await s.write('issues', 'OUT-1', { title: 'Mail', description: 'x', project: null, outside: true })
  await oldChat(s, ASKED)
  await s.done(await asker(s, { sessionId: ASKED, ...MAIL }), { text: 'The mail says 700.' })
  return s
}

async function withPage() {
  const s = await office()
  const page = { title: 'Document B', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] }
  await s.write('documents', 'B', page)
  await oldChat(s, ASKED, [['Read it', 'The PRICE is 5000.']], { sources: ['B'] })
  const main = await asker(s)
  const sent = question(s, main, PRICES)
  const copy = await askRun(s)
  const shut = async () => {
    await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
    await s.write('documents', 'B', { ...page, issue: 'SECRET' })
  }
  return { s, main, sent, copy, shut }
}

test('a failure with text from someone else says only that it failed, when the turn may use the web', async () => {
  const s = await withMail()
  const main = await asker(s)
  assert.ok(main.web)
  const sent = question(s, main, PRICES)
  const copy = await askRun(s)
  assert.equal(copy.mode, 'outside')
  await fails(s, copy, 'The mail wants MAILSECRET.')
  const { text } = await sent.told()
  assert.match(text, /chat-prices00 couldn’t answer/)
  assert.doesNotMatch(text, /MAILSECRET/)
})

test('a turn that can’t use the web hears why a chat with text from someone else failed', async () => {
  const s = await withMail()
  const sent = question(s, await asker(s, MAIL), PRICES)
  await fails(s, await askRun(s), 'The mail is too long.')
  assert.match((await sent.told()).text, /couldn’t answer: The mail is too long\./)
})

test('a failure says only that it failed, once its document is private: in the call and with a later turn', async () => {
  const now = await withPage()
  await now.shut()
  await fails(now.s, now.copy, 'The PRICE is 5000.')
  const { text } = await now.sent.told()
  assert.match(text, /chat-prices00 couldn’t answer/)
  assert.doesNotMatch(text, /5000/)
  const { s, main, sent, copy, shut } = await withPage()
  await leaves(sent)
  await shut()
  await fails(s, copy, 'The PRICE is 5000.')
  await s.done(main)
  await s.drain()
  await s.drain()
  const wakes = await wakesOf(s, main)
  assert.equal(wakes.length, 1)
  assert.doesNotMatch(JSON.stringify(wakes), /5000/)
})

for (const [name, off] of [
  ['sub-agents are turned off', turnedOff],
  ['only named chats may be read', (s: Bench) => s.settings({}, { otherChats: 'named' })],
  ['the workspace switch is off', async (s: Bench) => turn(s.platform, 'off')],
] as const) {
  test(`when ${name}, a chat that exists and one that doesn’t get the same words`, async () => {
    const s = await office()
    await oldChat(s, ASKED)
    const main = await asker(s)
    await off(s)
    assert.deepEqual(await raw(s, main, PRICES), await raw(s, main, 'chat-notreal'))
  })

  test(`when ${name}, a question that failed is not tried again: in the call and after it`, async () => {
    for (const isInCall of [true, false]) {
      const s = await office()
      await oldChat(s, ASKED)
      const main = await asker(s)
      const sent = question(s, main, PRICES)
      const copy = await askRun(s)
      if (!isInCall) await leaves(sent)
      await off(s)
      await fails(s, copy, 'Its earlier conversation is gone.', 'conversation_gone')
      if (isInCall) await sent.told()
      await s.done(main)
      await s.drain()
      await s.drain()
      assert.deepEqual((await s.poll(s.desk)).filter(({ sessionId }) => sessionId.startsWith('ask-')), [])
      assert.deepEqual((await asksOf(s, main)).map(({ run }) => run), [copy.id])
    }
  })
}

test('a turn that comes between the plan and the start is in the copy', async () => {
  const s = await office()
  await oldChat(s, ASKED)
  const main = await asker(s)
  const planned = async () => {
    const whole = await s.platform.db.tx(tx => s.runs.search.whole(tx, { workspace: s.me, person: s.me }, ASKED))
    const plan = await s.runs.asks.plan(s.me, s.me, { of: ASKED, ...whole!, by: main.id as RunId, before: null, onlySaved: false })
    assert.ok(!('refused' in plan))
    return plan
  }
  const starts = (plan: Awaited<ReturnType<typeof planned>>) => s.platform.db.tx(tx => s.runs.asks.start(tx, s.me, plan, { talk: 'ask-between', requestId: 'between', person: s.me, bySession: main.sessionId, message: 'How much?', prompt: 'How much?' }))
  const early = await planned()
  const last = await oldChat(s, ASKED, [['And now?', 'It costs 800.']])
  assert.equal(await starts(early), null)
  const late = await planned()
  assert.equal(late.run, last.id)
  assert.ok(await starts(late))
})

test('the same copy answers while the asked chat waits for the person, and a new one after that', async () => {
  const s = await office()
  await oldChat(s, ASKED)
  const main = await asker(s)
  await s.report(await asker(s, { sessionId: ASKED, message: 'Paint it' }), [{ type: 'question', text: 'Which colour?' }])
  const first = await answer(s, main, PRICES, 'What do you need?', 'A colour.')
  const second = await answer(s, main, PRICES, 'Which ones?', 'Red or blue.')
  assert.deepEqual([first.copy.ask, second.copy.ask, second.copy.sessionId], ['fork', 'again', first.copy.sessionId])
  assert.doesNotMatch(second.told, /new copy/)
  await oldChat(s, ASKED, [['Blue', 'It is blue.']])
  const third = await answer(s, main, PRICES, 'And now?', 'Blue.')
  assert.equal(third.copy.ask, 'fork')
  assert.match(third.told, /comes from a new copy/)
})

test('a chat that works is copied anew for each question, and once more when it is done', async () => {
  const s = await office()
  await oldChat(s, ASKED)
  const main = await asker(s)
  const works = await asker(s, { sessionId: ASKED, message: 'Count them' })
  const first = await answer(s, main, PRICES, 'How far are you?', 'At 10.')
  const second = await answer(s, main, PRICES, 'And now?', 'At 20.')
  await s.done(works, { text: 'There are 30.' })
  const third = await answer(s, main, PRICES, 'How many?', '30.')
  const fourth = await answer(s, main, PRICES, 'Sure?', 'Yes.')
  assert.deepEqual([first, second, third, fourth].map(({ copy }) => copy.ask), ['fork', 'fork', 'fork', 'again'])
  for (const { told } of [second, third]) assert.match(told, /comes from a new copy/)
  assert.doesNotMatch(fourth.told, /new copy/)
})

test('only an AI that can answer without any tools gets the saved messages', async () => {
  for (const agent of ['claude', 'codex', 'grok'] as const) {
    const s = await office()
    await oldChat(s, ASKED, undefined, { pick: { agent, chosen: true } })
    const main = await asker(s)
    if (agent === 'claude') {
      await s.poll(s.desk, { agents: PROGRAMS })
      const { copy } = await answer(s, main, PRICES, 'How much?', 'It says 700.')
      assert.deepEqual([copy.agent, copy.mode, copy.web, copy.tools ?? null, copy.resumeSessionId ?? null, copy.inputs], ['claude', 'chat', false, null, null, []])
      continue
    }
    const sent = question(s, main, PRICES)
    const copy = await askRun(s)
    assert.deepEqual([copy.agent, copy.ask], [agent, 'fork'])
    await fails(s, copy, 'Its earlier conversation is gone.', 'conversation_gone')
    assert.match((await sent.told()).text, /couldn’t answer/)
    assert.deepEqual((await asksOf(s, main)).map(({ run }) => run), [copy.id])
    await s.poll(s.desk, { agents: PROGRAMS })
    assert.match(await refusal(question(s, main, PRICES, 'From the messages?')), /isn’t ready on a computer/)
    await s.poll(s.desk, { agents: FORKS })
  }
})
