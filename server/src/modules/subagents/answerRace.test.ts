import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { clear, settle, sideBySide } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

const count = (text: string, part: string) => text.split(part).length - 1

test('an answer to the main chat’s question against the end of its sub-agent: one turn, and the result is never lost or told twice', async t => {
  await sideBySide(t, async (s, other, i) => {
    const { main, session, specs, turns } = await family(s, 1)
    await s.report(main, [{ type: 'question', text: 'Which year?' }])
    const answer = async () => {
      await sleep((i % 10) * 6)
      return other.runs.answer(s.me, main.id, { text: '2026', requestId: `answer-${session}`, startedBy: s.me })
    }
    const [own] = await Promise.all([answer(), s.done(specs[0]!, { text: 'The answer.' }).then(s.drain)])
    await settle(s, other)
    const [, first, ...early] = await turns()
    assert.deepEqual([first!.id, early.length], [own.id, 0])
    const isWithIt = count(first!.prompt, 'The answer.') === 1
    await s.done(await s.works(own.id))
    await settle(s, other)
    const later = (await turns()).slice(2)
    assert.equal(later.length, isWithIt ? 0 : 1)
    if (!isWithIt) assert.equal(count(later[0]!.prompt, 'The answer.'), 1)
    await clear(s, session)
    return isWithIt ? 'with the answer' : 'in the next turn'
  }, ['with the answer', 'in the next turn'])
})
