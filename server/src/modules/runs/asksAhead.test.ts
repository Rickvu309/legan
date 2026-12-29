import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId, SourceAnswer } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { account, bench, MARK, REPO } from './testing/router.ts'

const BOTH = [account('claude', MARK), account('codex', null)]
const NOTHING = { chosen: null, waiting: null, refused: null }
const ASKS = { reason: 'agent_not_chosen', text: 'Codex works only for people who chose it themselves. Choose Codex to use it here, or choose another agent.' }
const CLOSED = { reason: 'agent_not_open', text: 'Codex isn’t open to you yet. Choose another agent.', machine: null, account: null }

function codexByChoice(t: TestContext) {
  t.after(() => Object.assign(LIST.codex, { byChoice: false }))
  Object.assign(LIST.codex, { byChoice: true })
}

async function world(router: boolean) {
  const s = await bench({ router })
  const mine = await s.computer('Mine', BOTH)
  const pickOf = async (agent: AgentId) => {
    const { id } = await s.keyOf(mine, agent)
    return { id, pick: { source: `${id}/1`, machine: mine.machineId, model: null } }
  }
  const preview = async (pick: object | null, kind = 'build') => {
    const res = await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind, repository: REPO, pick } })
    assert.equal(res.status, 200)
    return (await res.json()) as SourceAnswer
  }
  return { s, mine, pickOf, preview }
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`${how}: the page hears before a build that its agent has to be chosen first, with the computer and the account`, async t => {
    codexByChoice(t)
    const { s, mine, pickOf, preview } = await world(router)
    const { id, pick } = await pickOf('codex')
    assert.deepEqual(await preview(pick), { ...NOTHING, refused: { ...ASKS, machine: mine.machineId, account: id } })
    assert.equal((await preview({ ...pick, chosen: true })).refused, null)
    await s.set({ agent: 'codex' })
    assert.equal((await preview(pick)).refused, null)
  })

  test(`${how}: the page hears before a build that its agent isn’t open, also when the person chose it`, async t => {
    codexByChoice(t)
    const { s, pickOf, preview } = await world(router)
    s.platform.config.openAgents = async () => agent => agent !== 'codex'
    const { pick } = await pickOf('codex')
    for (const asked of [pick, { ...pick, chosen: true }]) assert.deepEqual(await preview(asked), { ...NOTHING, refused: CLOSED })
  })
}

test('with ROUTER=off: the page hears nothing else before a build, whatever it asks about', async t => {
  const { s, pickOf, preview } = await world(false)
  const [claude, codex] = [(await pickOf('claude')).pick, (await pickOf('codex')).pick]
  for (const pick of [null, claude, codex, { agent: 'claude' }, { agent: 'codex' }]) assert.deepEqual(await preview(pick), NOTHING)
  codexByChoice(t)
  for (const pick of [null, claude, { agent: 'claude' }, { source: 'gone/1' }, { ...codex, chosen: true }]) assert.deepEqual(await preview(pick), NOTHING)
  await s.set({ agent: 'codex' })
  for (const pick of [null, codex]) assert.deepEqual(await preview(pick), NOTHING)
})

test('with ROUTER=off: a message gets no answer before it is sent, because an agent that is named in it counts as chosen', async t => {
  codexByChoice(t)
  const { pickOf, preview } = await world(false)
  const { pick } = await pickOf('codex')
  for (const kind of ['chat', 'document']) assert.deepEqual(await preview(pick, kind), NOTHING, kind)
})

test('with ROUTER=off: an agent test gets no answer before it starts, because its start asks', async t => {
  codexByChoice(t)
  const { pickOf, preview } = await world(false)
  assert.deepEqual(await preview((await pickOf('codex')).pick, 'test'), NOTHING)
})
