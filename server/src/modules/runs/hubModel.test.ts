import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import { orderBench, WORK, type OrderBench } from './testing/order.ts'

const OPUS: SourcePick = { agent: 'claude', model: 'opus' }

async function joined(order: (s: OrderBench) => { source: string; account?: string }[]) {
  const s = await orderBench()
  await s.join()
  await s.orderIs(...order(s))
  const write = async (pick: SourcePick) => {
    s.platform.clock.advance(1)
    const { id } = await s.start({ sessionId: 'talk', message: 'Next', pick })
    await s.settled()
    const { rows: [row] } = await s.platform.db.query<{ source: string; model: string | null }>('select source, model from runs_runs where id = $1', [id])
    const job = [...await s.beat(s.laptop), ...await s.beat(s.desktop)].find(one => one.id === id)
    return { source: row?.source, model: row?.model, given: job ? job.model ?? null : 'waits' }
  }
  return { s, write }
}

const hub = (s: OrderBench) => ({ source: s.HUB, account: 'acc-2' })

for (const [which, pick, model] of [['the model that the person chose goes along', OPUS, 'opus'], ['a default model stays behind', { ...OPUS, usualModel: true }, null]] as const) {
  test(`an account at its limit moves on to a hub that is next: ${which}`, async () => {
    const { s, write } = await joined(own => [{ source: WORK }, hub(own)])
    const resetsAt = new Date(s.platform.clock.now().getTime() + 3 * 3_600_000).toISOString()
    await s.tell(s.laptop, { more: { left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt, agoMs: 0, reached: true }] } })
    assert.deepEqual(await write(pick), { source: s.HUB, model, given: model })
  })
}

test('a hub that is the only account in the order takes the model that the person chose', async () => {
  const { s, write } = await joined(own => [hub(own)])
  assert.deepEqual(await write(OPUS), { source: s.HUB, model: 'opus', given: 'opus' })
})
