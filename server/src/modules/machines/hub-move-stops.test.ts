import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MINUTE, setup, usesOnly } from './testing/hubMove.ts'

const PLACES = ['server', 'studio', 'laptop', 'desktop'] as const
const AT_ONCE = 4
const SERVER_EVERY = 12

class Stopped extends Error {}

async function stoppedAfter(s: Awaited<ReturnType<typeof setup>>, who: (typeof PLACES)[number], twice: boolean, nth: number): Promise<number> {
  const world = await s.world()
  const { desktop, laptop, mini, studio, all, callers } = world
  s.twice.on = twice
  await s.move(studio, callers, desktop)
  const steps = { left: nth }
  let stops = 0
  const step = () => {
    if (--steps.left) return
    stops++
    if (who === 'server') steps.left = SERVER_EVERY
    throw new Stopped()
  }
  for (let round = 0; round < 14 && steps.left > 0 && !(await s.plan())?.from?.endedAt; round++) {
    for (const it of all) {
      try {
        await s.beat(it, who === 'server' || it === world[who] ? step : undefined)
      } catch (error) {
        if (!(error instanceof Stopped)) throw error
        if (who === 'server') await s.newServer()
        else for (let i = 0; i < 3; i++) {
          s.away(MINUTE)
          await s.go(all.filter(one => one !== it), 1, () => s.safe(callers))
        }
      }
      await s.safe(callers)
    }
    s.away(1000)
  }
  for (let i = 0; i < 8 && !(await s.plan())?.from?.endedAt; i++) {
    s.away(61_000)
    await s.go(all, 3, () => s.safe(callers))
    if (who === 'studio' && nth <= 4 && (await s.plan())?.hub.state === 'off') {
      assert.equal(studio.on, false, 'a turn-on that the computer took and forgot needs another press, and until then nothing changes')
      assert.equal((await s.press('again', { machine: studio.machineId })).status, 200)
    }
  }
  await s.go(all, 2, () => s.safe(callers))
  await usesOnly(s, studio, [laptop, mini])
  assert.deepEqual([nth, desktop.on, desktop.offs, (await s.plan())?.from?.state], [nth, false, 1, 'off'])
  return stops
}

async function alone<T>(run: (s: Awaited<ReturnType<typeof setup>>) => Promise<T>): Promise<T> {
  const closes: (() => Promise<void>)[] = []
  try {
    return await run(await setup({ after: close => void closes.push(close) }))
  } finally {
    for (const close of closes.toReversed()) await close()
  }
}

for (const who of PLACES) for (const twice of [false, true])
  test(`${who === 'server' ? 'the server' : who} stopped after any step${twice ? ', with every message sent twice' : ''}: the move goes on, and no computer is ever without a hub that worked`, async t => {
    let stops = 0
    for (let first = 1, more = true; more; first += AT_ONCE) {
      const each = await Promise.all(Array.from({ length: AT_ONCE }, (_, i) => alone(s => stoppedAfter(s, who, twice, first + i))))
      stops += each.reduce((all, one) => all + one, 0)
      more = who === 'server' ? first + AT_ONCE <= SERVER_EVERY : each.every(one => one > 0)
      assert.ok(first < 100)
    }
    t.diagnostic(`${stops} stops`)
    assert.ok(stops >= 18, `${stops} stops`)
  })
