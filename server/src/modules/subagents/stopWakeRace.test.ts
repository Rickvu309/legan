import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { clear, settle, sideBySide } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

test('a stop of the whole chat against the wake-up: no turn works afterwards', async t => {
  await sideBySide(t, async (s, other, i) => {
    const { main, session, specs, wakes, turns } = await family(s, 2)
    await s.done(main)
    await s.done(specs[0]!)
    const stop = async () => {
      await sleep((i % 10) * 25)
      return other.subagents.stopAll(s.me, s.me, session)
    }
    await Promise.all([stop(), s.report(specs[1]!, [{ type: 'failed', error: 'No' }]).then(s.drain)])
    await settle(s, other)
    const woken = await wakes()
    assert.deepEqual((await turns()).filter(turn => ['queued', 'running'].includes(turn.state)), [])
    await clear(s, session)
    return woken.length ? 'stopped after it was woken' : 'never woken'
  }, ['never woken', 'stopped after it was woken'])
})
