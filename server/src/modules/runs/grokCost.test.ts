import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/router.ts'

const COUNTS = { fresh: 60, cached: 40, written: 0, output: 20 }
const TOTAL = { tokens: { total: { 'grok-build-1': COUNTS } } }

test('each run of Grok Build in a conversation has its own cost and count, and one that names no cost has none', async () => {
  const s = await bench()
  await s.platform.db.query('alter table runs_runs drop constraint if exists runs_runs_agent_check')
  const desk = await s.computer('Desk')
  const costs: (number | null)[] = []
  for (const more of [TOTAL, { ...TOTAL, costUsd: 0.02 }, TOTAL, { ...TOTAL, costUsd: 0.05 }, { ...TOTAL, costUsd: 0.03 }]) {
    const { id } = await s.start({ sessionId: 'talk' })
    const [spec] = await s.claim(desk)
    assert.equal(spec?.id, id)
    await s.platform.db.query("update runs_runs set agent = 'grok' where id = $1", [id])
    await s.finish(desk, id, spec!.leaseToken, { type: 'done', text: 'Done.', ...more })
    const { costUsd, tokens } = await s.run(id)
    costs.push(costUsd)
    assert.deepEqual(tokens, [{ model: 'grok-build-1', ...COUNTS }])
    await s.platform.db.query("update runs_runs set agent = 'claude' where id = $1", [id])
  }
  assert.deepEqual(costs, [null, 0.02, null, 0.05, 0.03])
})
