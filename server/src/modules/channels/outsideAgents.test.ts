import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS, can, nameOf } from '../../platform/agents/agentList.ts'
import type { AccountId } from '../../platform/index.ts'
import type { RunView } from '../runs/index.ts'
import { untilItStarts } from './reply.ts'
import { fixture, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const OTHERS = AGENT_IDS.filter(id => !can(id, 'outsideText'))

const mailed = async (s: Setup, accountId: AccountId) => {
  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await s.platform.outbox.drain()
  const [record, ...more] = await s.records.list(accountId, 'agentRuns')
  assert.ok(record && !more.length)
  return (await s.runs.get(accountId, record.id as RunView['id'])) as RunView
}

test('a mail that waits names every agent that may do work with text from someone else', async t => {
  const others = OTHERS.map(agent => AGENTS[agent].can)
  t.after(() => others.forEach(abilities => Object.assign(abilities, { outsideText: false })))
  others.forEach(abilities => Object.assign(abilities, { outsideText: true }))
  const s = await setup(t, { router: false })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId, [])
  await computer.claim()
  const run = await mailed(s, accountId)
  const why = `Only Claude Code, Codex or Grok Build may do this work for now, because it includes a file or text from someone else.`
  assert.deepEqual([run.state, run.queuedReason], ['queued', `No online computer has Claude Code ready. ${why} Set it up on one, and the work begins.`])
  assert.ok(untilItStarts(run)?.includes(why), untilItStarts(run) ?? '')
})

for (const agent of OTHERS) for (const router of [false, true]) {
  const name = nameOf(agent)
  const way = router ? 'with the choice of accounts' : 'without the choice of accounts'
  test(`a mail goes to Claude Code and its model when ${name} is the default agent, ${way}`, async t => {
    const s = await setup(t, { router })
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent, models: { [agent]: 'own-model', claude: 'claude-opus-5-6' } } }])
    const run = await mailed(s, accountId)
    assert.deepEqual([run.agent, run.requestedModel, run.state], ['claude', 'claude-opus-5-6', 'queued'])
  })

  test(`once ${name} may do work with text from someone else, a mail follows it as the default agent, with its model, ${way}`, async t => {
    const { can: abilities } = AGENTS[agent]
    t.after(() => Object.assign(abilities, { outsideText: false }))
    Object.assign(abilities, { outsideText: true })
    const s = await setup(t, { router })
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent, models: { [agent]: 'own-model', claude: 'claude-opus-5-6' } } }])
    const run = await mailed(s, accountId)
    assert.deepEqual([run.agent, run.requestedModel, run.state], [agent, 'own-model', 'queued'])
  })

  test(`a mail waits for Claude Code where only ${name} is ready, ${way}`, async t => {
    const s = await setup(t, { router })
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent, models: {} } }])
    const computer = await runner(s, accountId, [{ id: agent, name, version: AGENTS[agent].oldest, model: 'own-model' }])
    await computer.claim()
    const run = await mailed(s, accountId)
    assert.deepEqual(await computer.claim(), [])
    assert.deepEqual([run.agent, run.state], ['claude', 'queued'])
  })
}
