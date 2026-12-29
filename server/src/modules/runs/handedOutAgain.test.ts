import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { account, AGENTS as REPORTED, bench, MARK } from './testing/router.ts'

const BOTH = [account('claude', MARK), account('codex', null)]
const CHECKING = REPORTED.map(agent => (agent.id === 'codex' ? { ...agent, version: null, problem: 'unchecked' } : agent))
const NO_HUB = 'Codex can’t use a hub yet. Choose another account for it, then send this again.'

async function world(router: boolean) {
  const s = await bench({ router })
  const desk = await s.computer('Desk', BOTH)
  const given = async (accounts: unknown[], agents: unknown[] = REPORTED) => (await s.poll(desk, accounts, [], agents)).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
  const handedOut = async () => {
    const run = await s.start(router ? { pick: { agent: 'codex' } } : { agent: 'codex' })
    assert.deepEqual(await given(BOTH), [run.id])
    s.platform.clock.advance(60_000)
    return run.id
  }
  const ended = async (id: Parameters<typeof s.run>[0]) => {
    const { state, reason, error } = await s.run(id)
    return [state, reason, error]
  }
  return { ...s, desk, given, handedOut, ended }
}

const neverOnAHub = (t: TestContext) => t.mock.property(AGENTS.codex, 'protocol', 'openai-chat')

for (const router of [true, false]) {
  const said = router ? 'with the router' : 'without the router'

  test(`${said}, a run handed out just before goes back in line while its agent is still being checked, and starts once it is ready`, async t => {
    t.mock.property(AGENTS.codex, 'needsFingerprint', true)
    const s = await world(router)
    const id = await s.handedOut()
    assert.deepEqual(await s.given([BOTH[0]], CHECKING), [])
    await s.platform.outbox.drain()
    assert.deepEqual([(await s.run(id)).state, (await s.run(id)).agent], ['queued', 'codex'])
    assert.deepEqual(await s.given(BOTH), [id])
  })

  test(`${said}, a run handed out just before is given again while its agent is checked when the agent needs no name of its account`, async () => {
    const s = await world(router)
    const id = await s.handedOut()
    assert.deepEqual(await s.given([BOTH[0]], CHECKING), [id])
  })

  test(`${said}, a run handed out just before ends when its agent can’t use the hub it was sent to`, async t => {
    const s = await world(router)
    const id = await s.handedOut()
    neverOnAHub(t)
    await s.platform.db.query('update runs_runs set source = $2 where id = $1', [id, `codex/hub/${s.desk.machineId}`])
    assert.deepEqual(await s.given(BOTH), [])
    assert.deepEqual(await s.ended(id), ['failed', 'hub_not_for_agent', NO_HUB])
  })

  test(`${said}, work that a setting sends to a hub its agent can’t use ends when a computer asks for work`, async t => {
    const s = await world(router)
    neverOnAHub(t)
    await s.set({ agent: 'codex', routes: { chat: { agent: 'codex', source: `codex/hub/${s.desk.machineId}`, model: null } } })
    const { id, state } = await s.start()
    assert.equal(state, 'queued')
    assert.deepEqual(await s.given(BOTH), [])
    assert.deepEqual(await s.ended(id), ['failed', 'hub_not_for_agent', NO_HUB])
  })
}
