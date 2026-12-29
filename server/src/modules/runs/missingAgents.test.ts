import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Computer } from '../../../../shared/index.ts'
import { account, AGENTS, bench, MARK } from './testing/router.ts'

const [CLAUDE_CODE] = AGENTS
const CODEX = { id: 'codex', name: 'Codex' }
const MISSING = [CLAUDE_CODE, { ...CODEX, problem: 'missing' }]
const NAMED = { 'x-legan-agents': 'claude,codex' }

test('the page’s own calls give an agent without a version only to a page that names it', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const ask = async (method: string, path: string, more: Record<string, string>, body?: object) => {
    const response = await s.request(method, `/api/machines${path}`, { headers: { ...s.person.headers, ...more }, ...(body && { body }) })
    assert.equal(response.status, 200)
    const answer = (await response.json()) as { computers?: Computer[]; computer?: Computer }
    const [computer] = answer.computers ?? [answer.computer]
    assert.ok(computer)
    assert.ok(!('owner' in computer) && !('missing' in computer))
    return computer.agents.map(({ id, version, problem }) => [id, version, problem])
  }
  const claude = ['claude', CLAUDE_CODE?.version, undefined]
  for (const problem of ['missing', 'unchecked']) {
    await s.poll(desk, [account('claude', MARK)], [], [{ ...CODEX, problem }, CLAUDE_CODE])
    for (const [method, path, body] of [['GET', '', undefined], ['PUT', `/${desk.machineId}/at-once`, { atOnce: 2 }], ['PUT', `/${desk.machineId}/paused`, { paused: false }]] as const) {
      assert.deepEqual(await ask(method, path, {}, body), [claude], `${method} ${path}`)
      assert.deepEqual((await ask(method, path, NAMED, body)).toSorted(), [claude, ['codex', '', problem]], `${method} ${path}`)
    }
  }
})

test('the computer’s record holds an agent that isn’t installed, and drops it when the report does', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const shown = async () => (await s.records.list(s.person.accountId, 'computers')).map(({ data }) => data?.agents.map(({ id, version, problem }) => [id, version, problem]))
  const claude = ['claude', CLAUDE_CODE?.version, undefined]
  await s.poll(desk, undefined, [], MISSING)
  assert.deepEqual(await shown(), [[claude, ['codex', '', 'missing']]])
  await s.poll(desk, undefined, [], [CLAUDE_CODE])
  assert.deepEqual(await shown(), [[claude]])
})

async function seenWith(router: boolean, agents: unknown[]) {
  const s = await bench({ router })
  const desk = await s.computer('Desk')
  await s.poll(desk, [account('claude', MARK)], [], agents)
  const list = await s.machines.list(s.person.accountId)
  const signIns = await s.machines.signIns(s.platform.db, s.person.accountId)
  const facts = s.machines.sources(list, signIns)
  await s.set({ agent: 'codex' })
  const { id } = await s.start()
  await s.settled()
  const { state, queuedCause, queuedReason } = await s.run(id)
  return {
    agents: list.map(computer => computer.agents.map(agent => agent.id)),
    signIns: signIns.map(({ agent, refusal }) => [agent, refusal]).toSorted(),
    places: facts.places.map(({ agent, state: at, buildState }) => [agent, at, buildState]).toSorted(),
    run: [state, queuedCause, queuedReason],
    claimed: (await s.poll(desk, [account('claude', MARK)], [], agents)).length,
  }
}

for (const router of [true, false]) test(`an agent that isn’t installed counts for the server as one the computer never named, ${router ? 'with the rule on' : 'with ROUTER=off'}`, async () => {
  const missing = await seenWith(router, MISSING)
  assert.deepEqual(missing.agents, [['claude']])
  assert.deepEqual(missing, await seenWith(router, [CLAUDE_CODE]))
})
