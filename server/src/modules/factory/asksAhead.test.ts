import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pullRequest } from './testing/deliveries.ts'
import { BOTH, listSays } from './testing/otherAgent.ts'
import { setupPresses } from './testing/presses.ts'

const ASKS = ['agent_not_chosen', 'Codex works only for people who chose it themselves. Choose Codex to use it here, or choose another agent.']
const CLOSED = ['agent_not_open', 'Codex isn’t open to you yet. Choose another agent.']

async function bench(router: boolean) {
  const s = await setupPresses()
  s.platform.config.router = router
  const delivery = await s.open()
  await s.desk.claim([], BOTH)
  const shown = (await s.records.snapshot(s.person.accountId)).records.find(r => r.collection === 'agentAccounts' && r.data?.['agent'] === 'codex')
  const { method, label } = BOTH.accounts.find(one => one.agent === 'codex')!
  const made = await s.call<{ account: { id: string } }>(s.person, 'POST', `/machines/${s.desk.machineId}/accounts`, { agent: 'codex', method, label, person: shown?.data?.['person'] ?? null })
  assert.equal(made.status, 200)
  const accounts = { claude: s.desk.account, codex: made.body.account.id }
  const pressed = async (orders: string[], agent: keyof typeof accounts, clicked = false) => {
    const { body: { press } } = await s.pressAll(orders, { pick: { source: `${accounts[agent]}/1`, machine: s.desk.machineId, model: null, ...(clicked && { chosen: true }) } })
    return { started: press.started, waiting: press.waiting, refused: press.refused.map(({ order, reason, text }) => [order, reason, text]) }
  }
  const merge = async (told: Record<string, unknown> = BOTH) => {
    assert.equal((await s.post(`/factory/deliveries/${delivery}/refresh`)).status, 200)
    const [seen] = await s.desk.claim([], told)
    assert.ok(seen)
    s.platform.clock.advance(1000)
    assert.equal(await s.desk.report(seen, [{ seq: 1, type: 'done', text: 'Seen.', pullRequest: pullRequest({ state: 'merged', seenAt: s.platform.clock.now().toISOString() }) }]), 200)
  }
  return { ...s, merge, pressed }
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`${how}: a press for a work order that waits for another asks at once whether the person chose the agent, and joins no line`, async t => {
    listSays(t, 'codex', { byChoice: true })
    const s = await bench(router)
    const waits = await s.add([s.id])
    assert.deepEqual([await s.pressed([waits], 'codex'), await s.why(waits)], [{ started: [], waiting: [], refused: [[waits, ...ASKS]] }, null])
    assert.deepEqual(await s.pressed([waits], 'codex', true), { started: [], waiting: [waits], refused: [] })
  })

  test(`${how}: a press for several work orders asks the same for the one that starts and the one that waits`, async t => {
    listSays(t, 'codex', { byChoice: true })
    const s = await bench(router)
    const [free, waits] = [await s.add(), await s.add([s.id])]
    assert.deepEqual(await s.pressed([free, waits], 'codex'), { started: [], waiting: [], refused: [[free, ...ASKS], [waits, ...ASKS]] })
    assert.deepEqual(await s.pressed([free, waits], 'codex', true), { started: [free], waiting: [waits], refused: [] })
  })

  test(`${how}: an agent that isn’t open is said at the press, before an agent that nobody chose`, async t => {
    listSays(t, 'codex', { byChoice: true })
    const s = await bench(router)
    s.platform.config.openAgents = async () => agent => agent !== 'codex'
    const [free, waits] = [await s.add(), await s.add([s.id])]
    for (const clicked of [false, true]) {
      assert.deepEqual((await s.pressed([waits], 'codex', clicked)).refused, [[waits, ...CLOSED]])
      assert.deepEqual((await s.pressed([free, waits], 'codex', clicked)).refused, [[free, ...CLOSED], [waits, ...CLOSED]])
    }
  })

  test(`${how}: a work order in line whose agent closes meanwhile is refused at its turn`, async t => {
    listSays(t, 'codex', { byChoice: true })
    const s = await bench(router)
    const waits = await s.add([s.id])
    assert.deepEqual((await s.pressed([waits], 'codex', true)).waiting, [waits])
    s.platform.config.openAgents = async () => agent => agent !== 'codex'
    await s.merge()
    const [reason, text] = CLOSED
    assert.deepEqual([await s.why(waits), await s.attemptOf(waits)], [{ kind: 'refused', reason, text }, undefined])
    const free = await s.add()
    assert.deepEqual((await s.pressed([free], 'codex', true)).refused, [[free, ...CLOSED]])
  })

  test(`${how}: a work order in line whose open agent is no longer installed is refused at its turn with the computer to install it on`, async t => {
    listSays(t, 'codex', { byChoice: true })
    const s = await bench(router)
    const waits = await s.add([s.id])
    assert.deepEqual((await s.pressed([waits], 'codex', true)).waiting, [waits])
    await s.merge({ ...BOTH, agents: BOTH.agents.filter(({ id }) => id !== 'codex') })
    assert.deepEqual([await s.why(waits), await s.attemptOf(waits)], [{ kind: 'refused', reason: 'agent_missing', text: 'Codex isn’t installed on Desk. Install it there.' }, undefined])
  })

  test(`${how}: a press with Claude Code or Codex asks nothing, and a work order that waits joins the line`, async t => {
    const s = await bench(router)
    for (const agent of ['claude', 'codex'] as const) {
      const [free, one, two] = [await s.add(), await s.add([s.id]), await s.add([s.id])]
      const single = await s.countQueries(async () => assert.deepEqual(await s.pressed([one], agent), { started: [], waiting: [one], refused: [] }))
      const several = await s.countQueries(async () => assert.deepEqual(await s.pressed([free, two], agent), { started: [free], waiting: [two], refused: [] }))
      const next = await s.add()
      const started = await s.countQueries(async () => assert.deepEqual(await s.pressed([next], agent), { started: [next], waiting: [], refused: [] }))
      t.diagnostic(`queries of a press with ${agent}: one that waits ${single}, several ${several}, one that starts ${started}`)
    }
  })
}

test('with ROUTER=off: a build that starts at once says first what its account needs, as before', async t => {
  listSays(t, 'codex', { byChoice: true })
  const s = await bench(false)
  await s.desk.claim([], { ...BOTH, agents: BOTH.agents.map(agent => (agent.id === 'codex' ? { ...agent, problem: 'signed_out' } : agent)) })
  const free = await s.add()
  assert.deepEqual((await s.pressed([free], 'codex')).refused.map(([order, reason]) => [order, reason]), [[free, 'account_signed_out']])
})
