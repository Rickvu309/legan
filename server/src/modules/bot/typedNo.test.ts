import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chat } from './testing/chat.ts'

const HOUR = 60 * 60_000

for (const [words, wanted] of [
  ['No thanks', false], ['No, thanks.', false], ['Not now', false], ['No, leave them', false], ['Leave them.', false], ['Để sau', false], ['Không cần đâu', false],
  ['Go ahead', true], ['Yes, do it', true], ['Not now, but the second one yes', null], ['Leave them for Mara', null],
] as const) test(`“${words}” to “Still want these answered?” ${wanted === null ? 'is a message like any other' : wanted ? 'starts the old messages' : 'leaves the old messages unanswered'}`, async t => {
  const c = await chat(t)
  const mac = await c.computer('Office Mac')
  await c.write('Old question')
  c.at(25 * HOUR)
  await mac.beat()
  assert.equal(await c.next(), null)
  assert.deepEqual((await c.said()).at(-1), 'Still want these answered? Answer yes or no.')
  c.at(1000)
  const id = await c.write(words)
  c.at(1000)
  await mac.beat()
  const asked = (await c.next())?.prompt.split('Answer these now').at(-1) ?? ''
  assert.deepEqual([asked.includes('Old question'), asked.includes(words)], [wanted !== false, wanted === null])
  assert.equal((await c.history()).find(entry => entry.kind === 'question')?.answer, wanted === null ? id : wanted ? 'yes' : 'no')
  assert.deepEqual(await c.said(), wanted === false ? ['All right, I’ll leave them.'] : [])
})
