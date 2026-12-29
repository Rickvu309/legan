import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { AGENTS, account } from './testing/router.ts'
import { choosing, grokAccount, grokBench, outcomeOf, WITH_GROK } from './testing/grok.ts'

const BEFORE = '0.2.212'

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: a computer whose runner came before Grok Build is given none of its work, and keeps the work of the others`, async () => {
    const s = await grokBench({ router })
    const desk = await s.computer('Desk')
    const beat = async (agents: Parameters<typeof s.poll>[3], accounts: Parameters<typeof s.poll>[1], version: string) =>
      (await s.poll(desk, accounts, [], agents, { version })).flatMap(command => (command.type === 'run' ? [command.run.agent] : []))
    const others = [account('claude', null), account('codex', null)]
    assert.deepEqual(await beat(AGENTS, others, BEFORE), [])
    const { state } = await outcomeOf(s, s.start(choosing(router)))
    assert.ok(['refused', 'queued'].includes(state), state)
    assert.deepEqual(await beat(AGENTS, others, BEFORE), [])
    assert.deepEqual(await beat(WITH_GROK, [...others, grokAccount()], BEFORE), [])
    await s.start()
    assert.deepEqual(await beat(AGENTS, others, BEFORE), ['claude'])
  })
}

test('Grok Build starts with a runner after the last one without it', () => {
  assert.ok(Number(LIST.grok.runsFrom.split('.')[2]) > Number(BEFORE.split('.')[2]))
})
