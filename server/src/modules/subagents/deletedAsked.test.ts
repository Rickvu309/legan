import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADDS_TURN, CHANGES_TURN } from '../runs/testing/turns.ts'
import { askRun, asksOf, leaves, question } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { beside, meetAtQuery, settle, type Other } from './testing/sideBySide.ts'
import { calm, news, PRICES, TO, workplace } from './testing/work.ts'

const DELETED = /didn’t answer your question, because that chat was deleted/g
const ANSWER = 'It costs 812.'

const deletes = async ({ records, platform }: Pick<Other, 'records' | 'platform'>, s: Bench) => {
  const [changed] = await records.mutate(s.me, 'browser', [{ mutationId: 'delete-asked', collection: 'agentSessions', id: TO, op: 'delete' }])
  assert.equal(changed!.status, 'applied')
  await platform.outbox.drain()
}
const copies = async (s: Bench) => (await s.poll(s.desk)).filter(({ sessionId }) => sessionId.startsWith('ask-'))

test('a question isn’t written when the asked chat is deleted at that moment on another server', async t => {
  const { s, main } = await workplace()
  const other = await beside(s)
  t.after(() => other.platform.close())
  let told: { text: string; isError: boolean } | null = null
  const race = await meetAtQuery(s, [ADDS_TURN, /insert into subagents_asks/], 0, async () => { told = await question(s, main, PRICES).told() }, () => deletes(other, s))
  await settle(s, other)
  assert.ok(race.isMet)
  assert.ok(told!.isError)
  assert.match(told!.text, /no chat named chat-prices00/)
  assert.deepEqual(await asksOf(s, main), [])
  assert.deepEqual(await copies(s), [])
})

test('a question isn’t given to a computer when the asked chat was deleted before, and the chat that asked hears it once', async () => {
  const { s, main } = await workplace()
  await leaves(question(s, main, PRICES))
  await s.write('agentSessions', TO, null)
  assert.deepEqual(await copies(s), [])
  await s.done(main)
  const told = await news(s, main)
  assert.equal(told.length, 1)
  assert.equal(told[0]!.match(DELETED)?.length, 1)
})

for (const says of ['nothing more', 'that it stopped', 'an answer after all'] as const) test(`the asked chat is deleted while its copy answers, and the computer says ${says}: the chat that asked is woken once`, async () => {
  const { s, main } = await workplace()
  await leaves(question(s, main, PRICES))
  const copy = await askRun(s)
  await s.report(copy, [])
  await s.done(main)
  await calm(s)
  await s.write('agentSessions', TO, null)
  await calm(s)
  const [ask] = await asksOf(s, main)
  assert.equal(ask!.stopped, null)
  if (says !== 'nothing more') await s.call(`/api/runner/runs/${copy.id}/events`, s.desk.token, { leaseToken: copy.leaseToken, events: [{ seq: 2, ...(says === 'that it stopped' ? { type: 'stopped' } : { type: 'done', text: ANSWER }) }] })
  s.platform.clock.advance(31 * 60_000)
  const told = await news(s, main)
  assert.equal(told.length, 1)
  assert.equal(told[0]!.match(DELETED)?.length, 1)
  assert.doesNotMatch(told[0]!, new RegExp(ANSWER))
  assert.equal((await news(s, main)).length, 1)
})

test('a call that still waits hears at once that the asked chat was deleted, and no turn says it again', async () => {
  const { s, main } = await workplace()
  const reply = question(s, main, PRICES).told()
  await s.report(await askRun(s), [])
  await s.write('agentSessions', TO, null)
  await calm(s)
  assert.match((await reply).text, DELETED)
  await s.done(main)
  assert.deepEqual(await news(s, main), [])
})

for (const first of ['answer', 'deletion'] as const) test(`the finished answer and the deletion meet, the ${first} is first: the chat that asked hears one of the two`, async t => {
  const { s, main } = await workplace()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await leaves(question(s, main, PRICES))
  const copy = await askRun(s)
  await s.report(copy, [])
  await s.done(main)
  await calm(s)
  const answers = async ({ app }: Pick<Other, 'app'>) => (await app.request(`/api/runner/runs/${copy.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: copy.leaseToken, events: [{ seq: 2, type: 'done', text: ANSWER }] }) })).status
  const race = first === 'answer'
    ? await meetAtQuery(s, [CHANGES_TURN, /never/], 0, () => answers(s), () => deletes(other, s))
    : await meetAtQuery(other, [/ask is not null and state in \('queued', 'running'\) order by n for update/, /never/], 0, () => deletes(other, s), () => answers(s))
  assert.ok(race.isMet)
  await settle(s, other)
  s.platform.clock.advance(60_000)
  await settle(s, other)
  const told = await news(s, main)
  assert.equal(told.length, 1)
  assert.equal(Number(told[0]!.includes('that chat was deleted')) + Number(told[0]!.includes(ANSWER)), 1, told[0])
})
