import assert from 'node:assert/strict'
import { test } from 'node:test'
import { grants } from '../grants/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { actingFor } from './building.ts'
import { bench } from './testing/bench.ts'

test('a connection builds only for its own person and in its own workspace', async t => {
  let acting: ReturnType<typeof actingFor> | undefined
  const { c, connect } = await bench(t, {
    tools(platform, use) {
      acting = actingFor({ platform, records: use(workspace), runs: use(runs), grants: use(grants) })
      return []
    },
  })
  const [owner, mate] = [await c.person(), await c.person('Beside')]
  const beside = await c.join(owner, mate)
  const { id } = await connect(owner)
  const builderOf = async (who: typeof owner) => {
    assert.ok(acting)
    return acting({ ...who, agent: { id, name: 'Given' } }, 'wor_1', async by => (by && by !== 'switched_off' ? [by.workspace, by.person, by.agent] : by))
  }
  assert.deepEqual(await builderOf(owner), [owner.workspace, owner.person, { id, name: 'Stand-in' }])
  assert.equal(await builderOf(beside), null)
  assert.equal(await builderOf({ workspace: mate.workspace, person: owner.person }), null)
})
