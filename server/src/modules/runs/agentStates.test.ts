import assert from 'node:assert/strict'
import { test } from 'node:test'
import { account, AGENTS, bench, MARK, RUNNER } from './testing/router.ts'

const [CLAUDE_CODE] = AGENTS
const CODEX = { id: 'codex', name: 'Codex' }

for (const router of [true, false]) test(`${router ? 'with the rule on' : 'with ROUTER=off'} work waits for an agent that is still being checked, and starts once it is ready`, async () => {
  const s = await bench({ router })
  const desk = await s.computer('Desk')
  const states = async () => (await s.records.snapshot(s.person.accountId)).records.filter(r => r.collection === 'computers').map(r => ((r.data?.['agents'] ?? []) as { id: string; version: unknown; problem?: string }[]).map(({ id, version, problem }) => [id, version, problem]))
  await s.set({ agent: 'codex' })
  await s.poll(desk, undefined, [], [CLAUDE_CODE, { ...CODEX, problem: 'unchecked' }])
  const run = await s.start()
  await s.settled()
  const waits = await s.run(run.id)
  assert.deepEqual([waits.agent, waits.state], ['codex', 'queued'])
  if (router) assert.equal(waits.queuedReason, 'Codex on “Desk” isn’t ready yet. Legan is still checking it there, and then the work begins.')
  else assert.match(waits.queuedReason ?? '', /^No online computer has Codex ready/)
  assert.deepEqual(await states(), [[['claude', CLAUDE_CODE?.version, undefined], ['codex', '', 'unchecked']]])
  assert.equal((await s.claim(desk))[0]?.id, run.id)
  assert.deepEqual(await states(), [AGENTS.map(({ id, version }) => [id, version, undefined])])
})

test('a report without a version is taken for an agent that is missing or still being checked, and refused for any other', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  const status = async (agent: object) =>
    (await s.request('POST', '/api/runner/poll', { token: desk.token, body: { ...RUNNER, agents: [CLAUDE_CODE, agent], running: [], accounts: [account('claude', MARK)] } })).status
  for (const problem of ['missing', 'unchecked']) assert.equal(await status({ ...CODEX, problem }), 200, problem)
  for (const agent of [CODEX, { ...CODEX, problem: 'signed_out' }, { ...CODEX, problem: 'outdated' }]) assert.equal(await status(agent), 400, JSON.stringify(agent))
})
