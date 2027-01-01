import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asker, askRun, office, question } from './testing/asks.ts'
import { PROGRAMS } from './testing/bench.ts'
import { PRICES, TO } from './testing/work.ts'

const LUNA = 'gpt-6-luna'
const ASTRA = 'gpt-6-astra'

const agents = (models: string[]) => PROGRAMS.map(one => ({ ...one, forks: true, ...(one.id === 'codex' && { models }) }))

async function told(isChosen: boolean) {
  const s = await office()
  await s.poll(s.desk, { agents: agents([ASTRA, LUNA]) })
  const old = await s.main({ sessionId: TO, message: 'How much?', pick: { agent: 'codex', model: LUNA, ...(!isChosen && { usualModel: true }) } })
  await s.report(old, [{ type: 'done', text: '700.' }])
  await s.poll(s.desk, { agents: agents([ASTRA]) })
  s.platform.clock.advance(1)
  const sent = question(s, await asker(s), PRICES)
  const answer = sent.told()
  const first = await Promise.race([askRun(s).then(copy => ({ copy })), answer.then(({ text }) => ({ text }))])
  if (!('copy' in first)) return first.text
  await s.done(first.copy, { text: 'It costs 700.' })
  await answer
  return 'answered'
}

test('a question to a chat whose chosen model no computer has is refused, and the refusal names the model', async () => {
  assert.match(await told(true), /That chat uses GPT-6 Luna, and no computer that can answer now has this model\. Read the chat with read_chat\./)
})

test('a question to a chat whose default model is gone is answered', async () => {
  assert.equal(await told(false), 'answered')
})
