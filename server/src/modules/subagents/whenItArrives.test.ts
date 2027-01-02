import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { askRowOf } from '../runs/testing/turns.ts'
import { asker, askRun, asksOf, leaves, office, oldChat, question } from './testing/asks.ts'
import { turn, type Bench } from './testing/bench.ts'
import { agreeing } from './testing/consent.ts'
import { copyOf, points, review, round, TEXT } from './testing/reviews.ts'
import { calm, give, news, newsTurn, PRICES, TASK, TO, turnsOf } from './testing/work.ts'

const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const OFF = 'sub-agents were turned off'

type Change = { says: string; reason: string; costs?: true; act(s: Bench): Promise<unknown> }
const CHANGES: Record<string, Change> = {
  'the person turns sub-agents off': { says: OFF, reason: 'subagents_off', act: s => s.settings({ on: false }) },
  'Legan turns sub-agents off': { says: OFF, reason: 'subagents_off', act: async s => turn(s.platform, 'off') },
  'the person allows only the chats they name': { says: 'the person lets you use only the chats that they name', reason: 'only_named', act: s => s.settings({}, { otherChats: 'named' }) },
  'the person wants to be asked first': { says: 'the person has to agree first now', reason: 'not_agreed', act: s => s.settings({}, { otherChats: 'ask' }) },
  'its AI, which costs money, is no longer the default': { says: 'its AI may cost money', reason: 'costs', costs: true, act: s => s.settings({}) },
}

async function chats({ costs }: Pick<Change, 'costs'> = {}, message = 'Compare them') {
  const s = await office()
  let more = {}
  if (costs) {
    s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
    await s.poll(s.desk, { sources: [KEY] })
    const source = String((await s.records.list(s.me, 'aiSources'))[0]?.data?.['source'])
    await s.settings({ source })
    more = { pick: { source, chosen: true } }
  }
  await oldChat(s, TO, undefined, more)
  return { s, main: await asker(s, { message }), more }
}

async function waiting(s: Bench, main: RunSpec, nth = 0): Promise<RunId> {
  for (let i = 0; i < 200; i++) {
    const row = (await asksOf(s, main))[nth]
    if (row) return row.run
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('the question was not sent')
}

const taken = async (s: Bench) => (await s.poll(s.desk)).filter(({ sessionId }) => sessionId.startsWith('ask-'))

for (const [what, change] of Object.entries(CHANGES)) {
  test(`${what} while a question waits: no computer gets it, and the agent hears why`, async () => {
    const { s, main } = await chats(change)
    const sent = question(s, main, PRICES)
    const told = sent.told()
    const run = await waiting(s, main)
    await change.act(s)
    assert.deepEqual(await taken(s), [])
    const { state, reason, prompt } = await askRowOf(s.platform.db, run)
    assert.deepEqual([state, reason, prompt], ['failed', change.reason, ''])
    const { text } = await told
    assert.match(text, new RegExp(`${PRICES} didn’t get your question, because ${change.says}`))
    assert.equal((await asksOf(s, main)).length, 1, 'it was not sent again')
  })

  test(`${what} while work waits: it never starts`, async () => {
    const { s, main, more } = await chats(change)
    const busy = await asker(s, { sessionId: TO, message: 'Go on', ...more })
    await give(s, main)
    await change.act(s)
    await s.done(busy)
    await calm(s)
    assert.ok((await turnsOf(s)).every(({ message }) => message !== TASK))
    await s.done(main)
    const [first] = await news(s, main)
    if (change.reason !== 'subagents_off') assert.match(first ?? '', new RegExp(`because ${change.says}`))
  })
}

test('an agent whose turn is over hears in its next turn why its question did not arrive', async () => {
  const { s, main } = await chats()
  await leaves(question(s, main, PRICES))
  await waiting(s, main)
  await s.done(main)
  await s.settings({}, { otherChats: 'named' })
  assert.deepEqual(await taken(s), [])
  const [wake, ...more] = await news(s, main)
  assert.match(wake ?? '', /chat-prices00[^]*didn’t get your question, because the person lets you use only the chats that they name with @/)
  assert.doesNotMatch(wake ?? '', /What it said/)
  assert.deepEqual(more, [])
})

test('a question that is still allowed after the change arrives', async () => {
  for (const otherChats of ['named', 'ask']) {
    const { s, main } = await chats({}, `Ask @${PRICES}`)
    const told = question(s, main, PRICES).told()
    await waiting(s, main)
    await s.settings({}, { otherChats })
    await s.done(await askRun(s), { text: 'It is 700.' })
    assert.match((await told).text, /It is 700/)
  }
})

test('a question that the person agreed to arrives, and not after they allow only the chats they name', async () => {
  for (const changes of [false, true]) {
    const t = await agreeing()
    await t.write(t.main, 'ask')
    await t.s.done(t.main)
    await calm(t.s)
    assert.deepEqual(await t.press('yes'), { state: 'sent' })
    if (changes) await t.s.settings({}, { otherChats: 'named' })
    assert.equal((await taken(t.s)).length, changes ? 0 : 1)
  }
})

for (const isTurnOver of [false, true]) test(`a round of a review that waits is checked again too: the agent hears the same reason${isTurnOver ? ' in its next turn' : ''}, and it is no answered round`, async () => {
  const { s, main } = await chats()
  await round(s, main, TEXT, points(1))
  const sent = review(s, main, 'Better')
  const told = isTurnOver ? leaves(sent) : sent.told()
  const run = await waiting(s, main, 1)
  if (isTurnOver) await s.done(main)
  await s.settings({}, { otherChats: 'named' })
  assert.deepEqual(await taken(s), [])
  assert.equal((await askRowOf(s.platform.db, run)).reason, 'only_named')
  const hears = await told
  const text = isTurnOver ? (await news(s, main))[0] : hears?.text
  assert.match(text ?? '', /didn’t get your question, because the person lets you use only the chats that they name/)
  assert.doesNotMatch(text ?? '', /Round \d of 5/)
  await s.settings({})
  const from = isTurnOver ? await newsTurn(s, main) : main
  const next = review(s, from, 'Better still')
  const copy = await copyOf(s)
  assert.match(copy.prompt, /round 2 of 5[^]*1\. Point number 1/)
  await s.done(copy, { text: points(1) })
  assert.match((await next.told()).text, /Round 2 of 5\. Open: 1\. The review is over without agreement, because it left 1 open twice/)
})
