import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/bench.ts'
import { wakesOf } from './testing/asks.ts'
import { family } from './testing/turns.ts'

const HOUR = 3_600_000
const limit = (resetsAt: Date | null) => ({ type: 'failed', error: 'Limit', reason: 'plan_limit', ...(resetsAt && { limit: { window: 'five_hour', resetsAt: resetsAt.toISOString() } }) })
const at = (ms: number) => (now: Date) => limit(new Date(now.getTime() + ms))
const FIXED = new Date('2026-01-01T00:00:00Z')

const ENDS: Record<string, { event: (now: Date) => object; most: number; whileStill: number }> = {
  'done': { event: () => ({ type: 'done', text: 'Read.' }), most: 1, whileStill: 1 },
  'failed': { event: () => ({ type: 'failed', error: 'No network' }), most: 1, whileStill: 1 },
  'asks': { event: () => ({ type: 'question', text: 'Which one?' }), most: 0, whileStill: 0 },
  'stopped by its computer': { event: () => ({ type: 'stopped' }), most: 0, whileStill: 0 },
  'limit without an end': { event: () => limit(null), most: 0, whileStill: 0 },
  'limit with an end long ago': { event: () => limit(FIXED), most: 3, whileStill: 0 },
  'limit that ended a minute ago': { event: at(-60_000), most: 3, whileStill: 0 },
  'limit that ends now': { event: at(0), most: 3, whileStill: 0 },
  'limit that ends in a minute, each time': { event: at(60_000), most: 3, whileStill: 0 },
}

for (const [name, { event, most, whileStill }] of Object.entries(ENDS)) {
  test(`with one result, a main chat whose turns all end the same way (${name}) starts no turn without a later time, and never more than ${most}`, async () => {
    const s = await bench()
    const { main, session, specs, wakes } = await family(s, 1)
    const now = () => s.platform.clock.now()
    await s.report(main, [event(now())])
    await s.done(specs[0]!, { text: 'Result.' })
    const pass = async () => {
      await s.drain()
      const next = (await wakes()).find(({ state }) => state === 'queued')
      if (next) await s.report(await s.works(next.id), [event(now())])
      await s.drain()
    }
    for (let i = 0; i < 4; i++) await pass()
    assert.equal((await wakes()).length, whileStill, 'while the clock stands')
    for (let i = 0; i < 30; i++) {
      s.platform.clock.advance(HOUR / 12)
      await pass()
    }
    assert.equal((await wakes()).length, most)
    if (most === 3) {
      const waits = await s.subagents.waits(s.me, s.me, session)
      assert.deepEqual([waits?.goesOn, waits?.until, waits?.ready], ['with_your_message', null, 1])
      const entry = (await s.records.list(s.me, 'inbox')).find(({ data }) => data?.['session'] === session)
      assert.equal(entry?.data?.['outcome'], 'failed')
      assert.equal(entry?.data?.['line'], 'Legan is at its plan limit. Send a message to go on.')
    }
  })
}

test('a wake-up that failed at the plan limit is said again when the limit ends, with its result', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!, { text: 'Kept.' })
  await s.drain()
  await s.report(await s.works((await wakes())[0]!.id), [at(HOUR)(s.platform.clock.now())])
  await s.drain()
  assert.equal((await wakes()).length, 1)
  assert.deepEqual((await s.records.list(s.me, 'inbox')).filter(({ data }) => data?.['outcome'] === 'failed'), [], 'Legan tries again by itself')
  s.platform.clock.advance(HOUR + 1000)
  await s.drain()
  assert.equal((await wakes()).length, 2)
  assert.match((await wakes())[1]!.prompt, /Kept\./)
})

const opusIsFull = (now: Date) => [{ type: 'failed', error: 'Limit', reason: 'plan_limit', limit: { window: 'seven_day_opus', resetsAt: new Date(now.getTime() + 48 * HOUR).toISOString() } }]
const on = (model: string) => ({ pick: { agent: 'claude' as const, model } })

for (const [model, atOnce] of [['claude-sonnet-5-6', 1], ['claude-opus-5-6', 0]] as const) {
  test(`after a sub-agent reached the weekly limit of Opus, a main chat on ${model} goes on ${atOnce ? 'at once' : 'when the limit ends'}`, async () => {
    const s = await bench()
    const main = await s.main({ pick: { agent: 'claude', model, chosen: true } })
    const full = await s.started(main.id, on('claude-opus-5-6'))
    const spec = await s.works(full.run)
    await s.done(await s.works(main.id))
    s.platform.clock.advance(1)
    await s.report(spec, opusIsFull(s.platform.clock.now()))
    await s.drain()
    assert.equal((await wakesOf(s, main)).length, atOnce)
    s.platform.clock.advance(49 * HOUR)
    await s.drain()
    assert.equal((await wakesOf(s, main)).length, 1)
  })
}

test('the main chat answers a sub-agent on Sonnet after another one reached the weekly limit of Opus', async () => {
  const s = await bench()
  const main = await s.main()
  const [asks, full] = [await s.started(main.id, on('claude-sonnet-5-6')), await s.started(main.id, on('claude-opus-5-6'))]
  await s.report(await s.works(asks.run), [{ type: 'question', text: 'Which shelf?' }])
  s.platform.clock.advance(1)
  await s.report(await s.works(full.run), opusIsFull(s.platform.clock.now()))
  const answered = await s.started(main.id, { to: asks.session, title: 'Part', task: 'The left one.' })
  assert.match((await s.works(answered.run)).prompt, /The left one/)
})
