import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../shared/index.ts'
import { setupBuilds } from './testing/builds.ts'
import { BOTH, listSays } from './testing/otherAgent.ts'

type Pressed = { press: { started: string[]; waiting: string[]; refused: { order: string; reason: string }[] } }
type Built = { attempt?: WorkAttempt; error?: { code: string } }

async function bench(router: boolean) {
  const s = await setupBuilds({}, { router })
  await s.desk.claim([], BOTH)
  const shown = (await s.records.snapshot(s.person.accountId)).records.find(r => r.collection === 'agentAccounts' && r.data?.['agent'] === 'codex')
  const { method, label } = BOTH.accounts.find(one => one.agent === 'codex')!
  const made = await s.call<{ account: { id: string } }>(s.person, 'POST', `/machines/${s.desk.machineId}/accounts`, { agent: 'codex', method, label, person: shown?.data?.['person'] ?? null })
  assert.equal(made.status, 200)
  const pick = { source: `${made.body.account.id}/1`, machine: s.desk.machineId, model: null }
  const all = async (requestId: string, chosen: boolean) =>
    (await s.settle(s.call<Pressed>(s.person, 'POST', '/factory/presses', { requestId, project: 'portal', orders: [s.id], pick: { ...pick, ...(chosen && { chosen }) } }))).body.press
  const one = async (requestId: string, chosen: boolean) =>
    s.settle(s.call<Built>(s.person, 'POST', `/factory/work-orders/${s.id}/attempts`, { requestId, pick: { ...pick, ...(chosen && { chosen }) } }))
  return { ...s, all, one }
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`${how}: a press for an agent the person never chose starts nothing and says so, and a click on the agent builds`, async t => {
    listSays(t, 'codex', { byChoice: true })
    const s = await bench(router)
    const press = await s.all('all-1', false)
    assert.deepEqual([press.started, press.waiting, press.refused.map(({ order, reason }) => [order, reason])], [[], [], [[s.id, 'agent_not_chosen']]])
    const refused = await s.one('one-1', false)
    assert.deepEqual([refused.status, refused.body.error?.code], [409, 'agent_not_chosen'])
    const built = await s.one('one-2', true)
    assert.deepEqual([built.status, built.body.attempt?.target.agent], [200, 'codex'])
  })

  test(`${how}: a click on the agent in a press for several work orders builds with it`, async t => {
    listSays(t, 'codex', { byChoice: true })
    const s = await bench(router)
    assert.deepEqual((await s.all('all-1', true)).started, [s.id])
    assert.equal((await s.attempt(1)).target.agent, 'codex')
  })
}
