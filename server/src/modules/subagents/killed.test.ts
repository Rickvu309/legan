import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/bench.ts'
import { beside } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

const count = (text: string, part: string) => text.split(part).length - 1
const LANES = 4
const MOST_STEPS = 56

test('a server that is killed before or after any step leaves one turn with the answer, once', async t => {
  const steps: Record<string, number> = {}
  await Promise.all(Array.from({ length: LANES }, async (_, lane) => {
    const s = await bench()
    for (let i = lane; i < MOST_STEPS; i += LANES) {
      const [step, isAfter] = [Math.floor(i / 2) + 1, i % 2 === 1]
      const { main, specs, wakes } = await family(s, 1)
      await s.done(main)
      await s.done(specs[0]!, { text: 'Only answer.' })
      const dying = await beside(s)
      const { db } = dying.platform
      const tx = db.tx
      let n = 0
      db.tx = async <T>(...given: Parameters<typeof tx<T>>) => {
        n++
        if (n > step || (n === step && !isAfter)) throw new Error('killed')
        const answer = await tx(...given)
        if (n === step) throw new Error('killed')
        return answer
      }
      await dying.platform.outbox.drain().catch(() => undefined)
      await dying.platform.close()
      const where = n < step ? 'after the last step' : (await wakes()).length ? 'after the start' : 'before the start'
      steps[where] = (steps[where] ?? 0) + 1
      for (let pass = 0; pass < 12; pass++) {
        await s.drain()
        s.platform.clock.advance(30_000)
      }
      const found = await wakes()
      assert.equal(found.length, 1, `killed ${isAfter ? 'after' : 'before'} step ${step}`)
      assert.equal(count(found[0]!.prompt, 'Only answer.'), 1)
      await s.done(await s.works(found[0]!.id))
      await s.drain()
      assert.equal((await wakes()).length, 1)
    }
  }))
  t.diagnostic(JSON.stringify(steps))
  for (const where of ['before the start', 'after the start', 'after the last step']) assert.ok(steps[where], `${where}: ${JSON.stringify(steps)}`)
})
