import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { askRowOf } from '../runs/testing/turns.ts'
import { NotStarted } from './refused.ts'
import { askedWith, roundWith, sendWith, untilAsked, withFiles } from './testing/askFiles.ts'
import type { Bench } from './testing/bench.ts'
import { points } from './testing/reviews.ts'
import { pageOf } from './testing/talks.ts'
import { calm, news } from './testing/work.ts'
import { closed } from './tools.ts'

const UNTIL = '2027-03-05T14:30:00.000Z'
const refusing = (s: Bench, reason: 'not_held' | 'empty' | 'not_ready', text: string) => { s.runs.asks.plan = async () => ({ refused: { reason, text } }) }

async function refusedLater(now: (s: Bench) => unknown) {
  const { s, main, inputs } = await withFiles({ 'plan.md': 'The plan', 'new.md': 'New' })
  await roundWith(s, main, ['plan.md'], points(1))
  const { plan } = s.runs.asks
  const reply = sendWith(s, main, ['new.md'], 'review', 'Look again').told()
  await untilAsked(s, main, 2)
  refusing(s, 'not_ready', 'The computer is away.')
  await s.files.remove(s.me, inputs[0]!.fileId)
  await s.poll(s.desk)
  await reply
  await s.done(main, { text: 'I wait.' })
  s.runs.asks.plan = plan
  await now(s)
  for (let i = 0; i < 2; i++) {
    s.platform.clock.advance(60_000)
    await s.poll(s.desk)
    await calm(s)
  }
  const row = await askRowOf(s.platform.db, (await askedWith(s, main))[1]!.run as RunId)
  return { s, main, row }
}

const CASES = [
  { what: 'its AI can’t take text from someone else', now: (s: Bench) => refusing(s, 'not_held', 'It can’t. Read the chat with read_chat.'), page: 'Its AI can’t take text from someone else yet.' },
  { what: 'nothing in that chat can be read', now: (s: Bench) => refusing(s, 'empty', 'Nothing in that chat can be read now, so it can’t answer. Read the chat with read_chat.'), page: 'Legan couldn’t send it there.' },
  { what: 'sub-agents are off', now: (s: Bench) => s.settings({ on: false }), page: 'Sub-agents were turned off.' },
]
for (const { what, now, page } of CASES) test(`when ${what}, the person reads a sentence for them, not the one for the agent`, async () => {
  const { s, main } = await refusedLater(now)
  const { why } = await pageOf(s).talk(main.sessionId)
  assert.equal(why, page)
  assert.doesNotMatch(why, /read_chat|you can’t ask/)
})

const failsOnce = (s: Bench, error: Error) => {
  const { start } = s.runs.asks
  s.runs.asks.start = async () => {
    s.runs.asks.start = start
    throw error
  }
}

test('when the account of that chat is at its limit, the chat that asked hears when it is back, and the person the limit', async () => {
  const { s, main, row } = await refusedLater(at => failsOnce(at, new NotStarted({ ok: false, reason: 'plan_limit', until: UNTIL, text: 'At its limit.' })))
  assert.equal(row.reason, 'plan_limit')
  assert.equal((await pageOf(s).talk(main.sessionId)).why, 'Its AI account has reached its limit.')
  assert.match((await news(s, main)).at(-1)!, /its AI reached its plan limit\. It can go on at 2027-03-05 14:30 UTC/)
})

test('when the chat that asked may no longer use that chat, the person reads that', async () => {
  const { s, main } = await refusedLater(at => failsOnce(at, closed()))
  assert.equal((await pageOf(s).talk(main.sessionId)).why, 'The chat that asked may no longer use that chat.')
})
