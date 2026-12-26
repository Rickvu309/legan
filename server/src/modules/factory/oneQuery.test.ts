import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sideBySide } from '../../platform/testing/index.ts'
import { setupAgent } from './testing/agent.ts'

test('a transaction gets one query at a time: a work order suggested from a blueprint with two approved requirements', async t => {
  const f = await setupAgent()
  const second = await f.newRequirement(f.person, { requestId: 'r2', title: 'Log each reminder' })
  const blueprint = await f.blueprint(f.person, [f.requirementId, second.id], { requestId: 'b2', title: 'Reminders with a log' })
  assert.equal((await f.approve(f.person, blueprint.id, 'a2')).status, 200)
  const spec = await f.start()
  const found = sideBySide(t, f.platform)

  const said = await f.use(spec, 'suggest_record', { kind: 'work_order', title: 'Write the log', text: 'Log each reminder.', criteria: ['Each one is logged.'], blueprint: blueprint.key, why: 'One step.' })

  assert.equal(said.refused, false, said.text)
  assert.deepEqual(found, [])
})
