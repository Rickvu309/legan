import assert from 'node:assert/strict'
import { test } from 'node:test'
import { change, changeError } from '../runs/testing/turns.ts'
import { bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

test('news in every look at the results uses up none of the tries of the person’s message', async () => {
  const s = await bench()
  const { main, session, subs, specs, turns } = await family(s, 1)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'No' }])
  let looks = 0
  const still = async () => {
    if (++looks <= 12) await changeError(s.platform.db, subs[0]!.run, `News ${looks}`)
  }
  const own = await s.runs.start(s.me, { sessionId: session, requestId: 'own', message: 'From the person', startedBy: s.me }, { still })
  assert.ok(looks > 12)
  assert.match((await turns()).find(({ id }) => id === own.id)!.prompt, /News 12/)
})

test('a wake-up that was taken back for a message that never came is started again, after 30 seconds', async () => {
  const s = await bench()
  const { main, session, specs, wakes } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!, { text: 'Result.' })
  await s.drain()
  const [wake] = await wakes()
  await change(s.platform.db, wake!.id, 'withdrawn')
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.changed.subagents', 'look-again', { accountId: s.me, sessionId: session }))
  await s.drain()
  assert.equal((await wakes()).length, 1)
  s.platform.clock.advance(30_000)
  await s.drain()
  assert.equal((await wakes()).length, 2)
  assert.match((await wakes())[1]!.prompt, /Result\./)
})

for (const news of [0, 1, 2]) {
  test(`the person’s message is never refused while a wake-up waits and ${news} results come`, async () => {
    const s = await bench()
    const { main, specs, turns, write } = await family(s, 1 + news)
    await s.done(main)
    await s.report(specs[0]!, [{ type: 'failed', error: 'No' }])
    await s.drain()
    const over = { is: false }
    const looks = (async () => {
      while (!over.is) {
        await s.drain()
        await new Promise(resolve => setTimeout(resolve, 2))
      }
    })()
    const results = specs.slice(1).map(async (spec, i) => {
      await new Promise(resolve => setTimeout(resolve, 10 + i * 15))
      await s.report(spec, [{ type: 'failed', error: `News ${i}` }])
    })
    const own = await write('From the person').finally(() => { over.is = true })
    await Promise.all([looks, ...results])
    await s.drain()
    const all = await turns()
    assert.equal(all.find(({ id }) => id === own.id)?.state, 'queued')
    assert.equal(all.filter(({ state }) => state === 'queued').length, 1)
  })
}
