import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beforeItLooks, clear, firstThen, settle, sideBySide, writesTurn } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

const count = (text: string, part: string) => text.split(part).length - 1

test('an answer to the main chat’s question against the end of its sub-agent: one turn, and the result is never lost or told twice', async t => {
  await sideBySide(t, ['with the answer', 'in the next turn'], async (s, other, want) => {
    const { main, session, specs, turns } = await family(s, 1)
    await s.report(main, [{ type: 'question', text: 'Which year?' }])
    const end = () => s.done(specs[0]!, { text: 'The answer.' })
    const answer = () => other.runs.answer(s.me, main.id, { text: '2026', requestId: `answer-${session}`, startedBy: s.me })
    const own = want === 'with the answer' ? await beforeItLooks(s, session, answer, end) : (await firstThen(other, await writesTurn(s, session), answer, end))[0]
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
  })
})
