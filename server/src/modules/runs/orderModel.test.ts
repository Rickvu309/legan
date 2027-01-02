import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import type { RunView } from './index.ts'
import { HOME, orderBench, WORK, type OrderBench } from './testing/order.ts'

const BY_HAND: SourcePick = { source: WORK, pickedAccount: true }
const HAIKU: SourcePick = { agent: 'claude', model: 'haiku' }

const reachesLimit = (s: OrderBench) => s.tell(s.laptop, { more: { left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt: new Date(s.platform.clock.now().getTime() + 3 * 60 * 60_000).toISOString(), agoMs: 0, reached: true }] } })

async function write(s: OrderBench, pick: SourcePick | null): Promise<RunView> {
  s.platform.clock.advance(1)
  const run = await s.start({ sessionId: 'talk', message: 'Next', pick })
  await s.settled()
  return run
}

async function finish(s: OrderBench, { id }: Pick<RunView, 'id'>) {
  for (const on of [s.laptop, s.desktop]) {
    const job = (await s.beat(on)).find(one => one.id === id)
    if (job) return s.finish(on, id, job.leaseToken, { type: 'done', text: 'Done.' })
  }
  assert.fail('no computer took the job')
}

const at = async (s: OrderBench, { id }: Pick<RunView, 'id'>) => {
  const { choice, requestedModel } = await s.run(id)
  return [choice?.source, requestedModel]
}

test('a message with another model moves to the next account while the first rests, and keeps the model', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  await finish(s, await write(s, null))
  await reachesLimit(s)
  assert.deepEqual(await at(s, await write(s, HAIKU)), [HOME, 'haiku'])
})

test('a chat whose model was changed once still moves with its later messages', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  await finish(s, await write(s, null))
  const changed = await write(s, HAIKU)
  assert.deepEqual(await at(s, changed), [WORK, 'haiku'])
  await finish(s, changed)
  await reachesLimit(s)
  assert.deepEqual(await at(s, await write(s, null)), [HOME, 'haiku'])
})

test('a chat whose account was picked by hand stays there with another model, and with the message after it', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  await finish(s, await write(s, BY_HAND))
  await reachesLimit(s)
  const changed = await write(s, HAIKU)
  assert.deepEqual(await at(s, changed), [WORK, 'haiku'])
  await s.runs.stop(s.person.accountId, changed.id)
  assert.deepEqual(await at(s, await write(s, null)), [WORK, 'haiku'])
})

test('an account of a hub that was picked by hand stays picked with another model', async () => {
  const s = await orderBench()
  await s.join()
  const picked = { source: s.HUB, account: 'acc-1' }
  await finish(s, await write(s, { ...picked, pickedAccount: true }))
  const { id } = await write(s, HAIKU)
  const { rows } = await s.platform.db.query<{ source: string; account: string; picked_account: unknown; model: string }>(`select source, bound->>'account' as account, picked_account, model from runs_runs where id = $1`, [id])
  assert.deepEqual(rows, [{ ...picked, picked_account: picked, model: 'haiku' }])
})
