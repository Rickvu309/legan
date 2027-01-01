import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { oldChat } from './testing/asks.ts'
import { hands } from './testing/consent.ts'
import { pageOf } from './testing/talks.ts'
import { calm, give, TO, turnsOf, working, workplace } from './testing/work.ts'

function snapshot(s: Parameters<typeof pageOf>[0], main: string) {
  const page = pageOf(s)
  return async () => {
    const [sign] = await page.signs(main)
    assert.ok(sign)
    assert.equal((await page.signs(TO))[0]?.rev, sign.rev)
    return { state: (await page.talk(main)).state, rev: sign.rev }
  }
}

for (const state of ['failed', 'stopped'] as const) test(`a card cannot hide that work ${state}`, async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-notes000')
  await give(s, main)
  const spec = await working(s)
  await s.settings({}, { otherChats: 'ask' })
  await s.report(spec, [])
  await hands(s, TO).read(spec, 'chat-notes000')
  await s.report(spec, [{ type: state, ...(state === 'failed' && { error: 'It broke.' }) }])
  await calm(s)
  const talk = await pageOf(s).talk(main.sessionId)
  assert.equal(talk.state, state)
  if (state === 'failed') assert.equal(talk.why, 'It broke.')
})

test('question in the first work, and a second work in line', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const spec = await working(s)
  await s.report(spec, [{ type: 'question', text: 'Which client?' }])
  await calm(s)
  const page = pageOf(s)
  const one = (await page.talk(main.sessionId)).state
  await give(s, main, 'And a summary')
  await calm(s)
  const two = (await page.talk(main.sessionId)).state
  await s.runs.answer(s.me, spec.id as RunId, { text: 'B', startedBy: s.me })
  await calm(s)
  const three = (await page.talk(main.sessionId)).state
  assert.deepEqual([one, two, three], ['waits', 'waits_for_chat', 'waits_for_chat'])
})

test('sign after the answer to a question, step by step', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const spec = await working(s)
  await calm(s)
  const at = snapshot(s, main.sessionId)
  const steps = [await at()]
  await s.report(spec, [{ type: 'question', text: 'Which client?' }])
  await calm(s)
  steps.push(await at())
  await s.runs.answer(s.me, spec.id as RunId, { text: 'B', startedBy: s.me })
  await calm(s)
  steps.push(await at())
  const next = await working(s, 'B')
  await calm(s)
  steps.push(await at())
  await s.report(next, [])
  await calm(s)
  steps.push(await at())
  await s.done(next, { text: 'Ready' })
  await calm(s)
  steps.push(await at())
  assert.deepEqual(steps.map(step => step.state), ['works', 'waits', 'works', 'works', 'works', 'done'])
  assert.notEqual(steps[1]!.rev, steps[2]!.rev)
  assert.equal(steps[2]!.rev, steps[4]!.rev)
})

test('sign: a card is shown, answered with yes, and the turn goes on', async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-notes000')
  await give(s, main)
  const spec = await working(s)
  await s.settings({}, { otherChats: 'ask' })
  await s.report(spec, [])
  await calm(s)
  const at = snapshot(s, main.sessionId)
  const steps = [await at()]
  const h = hands(s, TO)
  await h.read(spec, 'chat-notes000')
  await calm(s)
  steps.push(await at())
  await h.press('yes')
  await calm(s)
  steps.push(await at())
  await h.write(spec, 'work', 'Notes too', 'chat-notes000')
  await calm(s)
  steps.push(await at())
  await s.settings({}, { otherChats: 'named' })
  await calm(s)
  steps.push(await at())
  assert.deepEqual(steps.map(step => step.state), ['works', 'waits', 'works', 'waits', 'waits'])
  assert.notEqual(steps[1]!.rev, steps[2]!.rev)
})

test('card of an earlier turn of the same work, and another turn runs and ends', async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-notes000')
  await give(s, main)
  const spec = await working(s)
  await s.settings({}, { otherChats: 'ask' })
  const sub = await s.started(spec.id)
  const h = hands(s, TO)
  await h.read(spec, 'chat-notes000')
  await s.done(spec, { text: 'Waiting for your yes' })
  await calm(s)
  const at = snapshot(s, main.sessionId)
  const steps = [await at()]
  await s.done(await s.works((await turnsOf(s, sub.session)).at(-1)!.id), { text: 'Sub ready' })
  await calm(s)
  steps.push(await at())
  const last = (await turnsOf(s)).at(-1)!
  const wake = await s.works(last.id)
  await s.report(wake, [])
  await calm(s)
  steps.push(await at())
  await s.done(wake, { text: 'Still waiting' })
  await calm(s)
  steps.push(await at())
  assert.deepEqual(steps.map(step => step.state), ['waits', 'waits', 'waits', 'waits'])
})
