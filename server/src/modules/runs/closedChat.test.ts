import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentAbility } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { HttpError } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
import { bench } from './testing/router.ts'

const SAYS = 'This conversation can’t use Codex yet. Choose another agent, then send this again.'

function codexCan(t: TestContext, abilities: Partial<Record<AgentAbility, boolean>>) {
  const before = { ...LIST.codex.can }
  t.after(() => Object.assign(LIST.codex.can, before))
  Object.assign(LIST.codex.can, abilities)
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'
  const withCodex: Partial<StartInput> = { mode: 'chat', ...(router ? { pick: { agent: 'codex' as const } } : { agent: 'codex' as const }) }

  test(`a chat without files, ${how}: an agent that can’t hold one is refused when it is sent, by its name, and no other agent gets it`, async t => {
    codexCan(t, { botConversation: false })
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    await assert.rejects(s.start(withCodex), error => error instanceof HttpError && error.status === 422 && error.message === SAYS)
    assert.deepEqual(await s.claim(desk), [])
  })

  test(`a chat without files, ${how}: one that already waits for an agent that can’t hold it ends with a sentence, and holds up no other work`, async t => {
    codexCan(t, { botConversation: true })
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    const { id } = await s.start(withCodex)
    const other = await s.start()
    Object.assign(LIST.codex.can, { botConversation: false })
    assert.deepEqual((await s.claim(desk)).map(run => run.id), [other.id])
    const { state, agent, error } = await s.run(id)
    assert.deepEqual([state, agent], ['failed', 'codex'])
    assert.equal(error, SAYS)
  })

  test(`a chat without files, ${how}: ordinary work still goes to an agent that can’t hold such a chat`, async t => {
    codexCan(t, { botConversation: false })
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    const { id } = await s.start({ ...withCodex, mode: undefined })
    assert.deepEqual((await s.claim(desk)).map(run => [run.id, run.agent]), [[id, 'codex']])
  })

  test(`a chat without files, ${how}: the agent the person chose answers it, and its next message carries what was said`, async t => {
    codexCan(t, { botConversation: true })
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    const asked = { ...withCodex, sessionId: 'ses-chat' }
    const { id } = await s.start({ ...asked, message: 'Which day suits Mai?' })
    const [first] = await s.claim(desk)
    assert.deepEqual([first?.id, first?.agent, first?.mode, first?.web, first?.inputs, first?.tools], [id, 'codex', 'chat', false, [], undefined])
    await s.finish(desk, id, first!.leaseToken, { type: 'done', text: 'Thursday suits Mai.', files: [] })
    assert.equal((await s.run(id)).state, 'done')
    const next = await s.start({ ...asked, message: 'And the hour?' })
    const [second] = await s.claim(desk)
    assert.deepEqual([second?.id, second?.agent, second?.mode, second?.resumeSessionId], [next.id, 'codex', 'chat', undefined])
    for (const said of ['Which day suits Mai?', 'Thursday suits Mai.', 'And the hour?']) assert.ok(second?.prompt.includes(said), said)
  })

  test(`a chat without files, ${how}: a person can stop it while it is answered, and it is not given out again`, async t => {
    codexCan(t, { botConversation: true })
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    const { id } = await s.start(withCodex)
    const [spec] = await s.claim(desk)
    assert.equal(spec?.id, id)
    await s.runs.stop(s.person.accountId, id)
    assert.equal((await s.run(id)).state, 'stopping')
    await s.finish(desk, id, spec!.leaseToken, { type: 'stopped' })
    assert.equal((await s.run(id)).state, 'stopped')
    assert.deepEqual(await s.claim(desk), [])
  })
}
