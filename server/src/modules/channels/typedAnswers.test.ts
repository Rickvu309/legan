import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Entry } from './testing/chatting.ts'
import { talking } from './testing/talking.ts'

type Question = Entry & { answer: string | null }

async function asked(t: TestContext) {
  const c = await talking(t)
  await c.mailed()
  await c.held('Write a memo')
  c.platform.clock.advance(3000)
  const answer = async () => ((await c.entries()).findLast(entry => entry.kind === 'question') as Question).answer
  const idOf = async (text: string) => (await c.entries()).findLast(entry => entry.text === text)?.id
  return { ...c, answer, idOf }
}

for (const words of ['yes', 'Do it', 'do it.', 'Yes, do it', 'Go ahead']) test(`“${words}” typed to “Start …?” starts the work`, async t => {
  const c = await asked(t)
  await c.write(words)
  await c.settle()
  assert.deepEqual([await c.answer(), (await c.work()).length], ['yes', 1])
})

for (const words of ['no', 'Leave it', 'No, thanks', 'Not now.', 'No, leave it', 'Để sau', 'Không cần đâu.']) test(`“${words}” typed to “Start …?” leaves it`, async t => {
  const c = await asked(t)
  await c.write(words)
  assert.deepEqual(await c.settle(), ['All right, I’ll leave it.'])
  assert.deepEqual([await c.answer(), await c.work()], ['no', []])
})

for (const words of ['Do it but shorter', 'Leave it to Mara', 'What does that mean?']) test(`“${words}” typed to “Start …?” is a message like any other, and the question names it as its answer`, async t => {
  const c = await asked(t)
  await c.write(words)
  assert.deepEqual(await c.settle(), [])
  assert.ok((await c.turn()).run.prompt.endsWith(words))
  assert.equal(await c.answer(), await c.idOf(words))
})

test('“Yes, but shorter” to “Start …?” starts nothing of it, and the agent gets the words as an ordinary message', async t => {
  const c = await asked(t)
  const before = await c.items()
  await c.write('Yes, but shorter')
  assert.deepEqual(await c.settle(), [])
  const turn = await c.turn()
  assert.match(turn.run.prompt, /Answer these now[^\n]*\nPerson, [^\n]*:\n  Yes, but shorter$/)
  assert.doesNotMatch(await turn.use('start_work', { messages: turn.ids.slice(-1) }), /what you proposed/)
  await turn.done('How short?\nLEGAN_ASKS: One page?')
  await c.settle()
  assert.deepEqual([await c.work(), await c.items()], [[], before])
  assert.equal(await c.answer(), null)
})

test('/stop closes “Start …?”, and the question keeps /stop as its answer', async t => {
  const c = await asked(t)
  await c.write('/stop')
  assert.match((await c.settle()).join(), /Your waiting messages won’t start:/)
  assert.equal(await c.answer(), await c.idOf('/stop'))
  assert.deepEqual(await c.work(), [])
})

test('“Go ahead” to a question of the agent goes to the agent', async t => {
  const c = await talking(t)
  await c.write('Can you make a memo?')
  const turn = await c.turn()
  await turn.end({ type: 'question', text: 'Shall I start a memo about the lease?' })
  await c.settle()
  c.platform.clock.advance(3000)
  await c.write('Go ahead')
  assert.deepEqual(await c.settle(), [])
  assert.match((await c.turn()).run.prompt, /Answer these now[^]*:\n  Go ahead\b/)
})
