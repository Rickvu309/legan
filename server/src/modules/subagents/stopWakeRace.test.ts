import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clear, firstThen, holdsIt, settle, sideBySide, writesTurn } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

test('a stop of the whole chat against the wake-up: no turn works afterwards', async t => {
  await sideBySide(t, ['never woken', 'stopped after it was woken'], async (s, other, want) => {
    const { main, session, specs, wakes, turns } = await family(s, 2)
    await s.done(main)
    await s.done(specs[0]!)
    await s.report(specs[1]!, [{ type: 'failed', error: 'No' }])
    if (want === 'never woken') await firstThen(other, holdsIt(s, session), () => other.subagents.stopAll(s.me, s.me, session), s.drain)
    else await firstThen(other, await writesTurn(s, session), () => other.platform.outbox.drain(), () => s.subagents.stopAll(s.me, s.me, session))
    await settle(s, other)
    const woken = await wakes()
    assert.deepEqual((await turns()).filter(turn => ['queued', 'running'].includes(turn.state)), [])
    await clear(s, session)
    return woken.length ? 'stopped after it was woken' : 'never woken'
  })
})
