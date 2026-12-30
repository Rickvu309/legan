import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { clear, lookerOf, settle, sideBySide } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

const count = (text: string, part: string) => text.split(part).length - 1

test('the last two sub-agents end at one moment and two servers look at once: one turn with both', async t => {
  await sideBySide(t, async (s, other) => {
    const { main, session, specs, wakes } = await family(s, 2)
    await s.done(main)
    await Promise.all(specs.map((spec, i) => s.done(spec, { text: `Answer ${i}.` })))
    const [here, there] = [lookerOf(s), lookerOf(other)]
    await Promise.all([here(s.me, session), there(s.me, session), here(s.me, session), there(s.me, session), other.platform.outbox.drain()])
    await settle(s, other)
    const found = await wakes()
    assert.equal(found.length, 1)
    for (const words of ['Answer 0.', 'Answer 1.']) assert.equal(count(found[0]!.prompt, words), 1)
    await clear(s, session)
    return 'one turn'
  }, ['one turn'])
})

test('one ends while the other server wakes the chat for the first: each answer comes once, in one turn or in the next', async t => {
  await sideBySide(t, async (s, other, i) => {
    const { main, session, specs, wakes } = await family(s, 2)
    await s.done(main)
    await s.report(specs[0]!, [{ type: 'failed', error: 'Broken one.' }])
    const late = async () => {
      await sleep((i % 10) * 12)
      await s.done(specs[1]!, { text: 'Late answer.' })
      await s.drain()
    }
    await Promise.all([other.platform.outbox.drain(), late()])
    await settle(s, other)
    const all = await wakes()
    const [turn, ...rest] = all.filter(one => one.state === 'queued')
    assert.deepEqual([rest.length, count(turn!.prompt, 'Broken one.')], [0, 1])
    const isWithIt = count(turn!.prompt, 'Late answer.') === 1
    await s.done(await s.works(turn!.id))
    await settle(s, other)
    const next = (await wakes()).slice(all.length)
    assert.deepEqual(next.map(one => [count(one.prompt.split('About your sub-agents.').at(-1)!, 'Late answer.'), count(one.prompt.split('About your sub-agents.').at(-1)!, 'Broken one.')]), isWithIt ? [] : [[1, 0]])
    await clear(s, session)
    return isWithIt ? 'with it' : 'in the next turn'
  }, ['with it', 'in the next turn'])
})
