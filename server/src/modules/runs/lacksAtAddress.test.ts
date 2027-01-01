import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceAnswer } from '../../../../shared/index.ts'
import { orderBench } from './testing/order.ts'
import { REPO } from './testing/router.ts'

test('an own address that lacks the chosen model refuses a build and says why, and takes a model that is picked with it', async () => {
  const s = await orderBench()
  const source = await s.keySource()
  assert.equal(await s.save({ claude: [{ source, paid: { at: '2026-12-01T00:00:00.000Z', rev: 1 } }] }), 'applied')
  const build = async (pick: object) => {
    const { body } = await s.post('/api/runs/resolve', { kind: 'build', sessionId: 'wo-1', repository: REPO, pick })
    const { chosen, refused } = body as unknown as SourceAnswer
    return [chosen?.source, chosen?.model, refused?.text]
  }
  assert.deepEqual(await build({ agent: 'claude', model: 'opus' }), [undefined, undefined, '“DeepSeek” doesn’t have Opus. Choose another model or another account.'])
  assert.deepEqual(await build({ source, model: 'opus' }), [source, 'opus', undefined])
  assert.deepEqual(await build({ source, model: 'opus', usualModel: true }), [source, 'big-model', undefined])
})
