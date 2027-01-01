import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { account, bench, MARK, RUNNER } from './testing/router.ts'

async function waiting(t: TestContext, router: boolean) {
  t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
  Object.assign(AGENTS.codex.can, { botConversation: true })
  const s = await bench({ router })
  const { accountId } = s.person
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  const desk = await s.pair(accountId, 'Desk')
  const agents = [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }]
  const accounts = [account('claude', MARK)]
  const poll = () => s.poll(desk, accounts, [], agents)
  await poll()
  assert.equal(await turns.queue(accountId, 'turn_1'), null)
  const id = await turns.run(accountId, 'turn_1')
  assert.ok(id)
  await s.set({ routes: { thread: { agent: 'codex', source: null, model: null } } })
  assert.equal((await turns.queue(accountId, 'turn_1'))?.agent, 'codex')
  return { s, desk, agents, accounts, poll, stillWaiting: async () => assert.equal(await turns.run(accountId, 'turn_1'), id) }
}

for (const router of [true, false]) {
  const how = router ? 'the rule on' : 'ROUTER=off'

  test(`with ${how} a document starts on the next poll while the conversation waits for another agent`, async t => {
    const { s, poll, stillWaiting } = await waiting(t, router)
    const document = await s.start({ documentId: 'doc-1' })
    assert.deepEqual((await poll()).flatMap(command => command.type === 'run' ? [[command.run.id, command.run.agent]] : []), [[document.id, 'claude']])
    await stillWaiting()
  })

  test(`with ${how} an idle poll stays open while the conversation waits for another agent`, async t => {
    const { s, desk, agents, accounts, stillWaiting } = await waiting(t, router)
    const claims = t.mock.method(s.machines, 'mayClaim')
    const { commands } = await s.heldPoll(2200, desk.token, [], agents, { ...RUNNER, accounts })
    assert.deepEqual(await commands, [])
    assert.equal(claims.mock.callCount(), 1)
    await stillWaiting()
  })
}
