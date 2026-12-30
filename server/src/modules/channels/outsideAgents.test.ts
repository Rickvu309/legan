import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS, nameOf } from '../../platform/agents/agentList.ts'
import type { AccountId } from '../../platform/index.ts'
import type { RunView } from '../runs/index.ts'
import { untilItStarts } from './reply.ts'
import { fixture, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const OTHERS = AGENT_IDS.filter(id => id !== 'claude')

const mailed = async (s: Setup, accountId: AccountId) => {
  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await s.platform.outbox.drain()
  const [record, ...more] = await s.records.list(accountId, 'agentRuns')
  assert.ok(record && !more.length)
  return (await s.runs.get(accountId, record.id as RunView['id'])) as RunView
}

for (const [agent, names, step] of [
  ['claude', 'Claude Code', 'Set it up'],
  ['grok', 'Claude Code or Grok Build', 'Set up Grok Build'],
] as const) test(`waiting mail tells the person how to set up ${nameOf(agent)} when ${names} can do the work`, async t => {
  const { outsideText } = AGENTS.grok.can
  t.after(() => Object.assign(AGENTS.grok.can, { outsideText }))
  Object.assign(AGENTS.grok.can, { outsideText: agent === 'grok' })
  const s = await setup(t, { router: false, grokBuild: 'open' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent, models: {} } }])
  const computer = await runner(s, accountId, [])
  await computer.claim()
  const run = await mailed(s, accountId)
  const why = `Only ${names} may do this work for now, because it includes a file or text from someone else.`
  assert.deepEqual([run.agent, run.state], [agent, 'queued'])
  assert.equal(run.queuedReason, `No online computer has ${nameOf(agent)} ready. ${why} ${step} on one, and the work begins.`)
  assert.equal(untilItStarts(run, s.runs.outsideFor(accountId).names(run.agent)), `${nameOf(agent)} is not ready on any online computer. ${why} ${step} on a computer, and the work starts by itself.`)
})

for (const agent of OTHERS) for (const router of [false, true]) {
  const name = nameOf(agent)
  const way = router ? 'with the choice of accounts' : 'without the choice of accounts'
  test(`a mail goes to Claude Code and its model when ${name} is the default agent, ${way}`, async t => {
    const s = await setup(t, { router, grokBuild: 'open' })
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent, models: { [agent]: 'own-model', claude: 'claude-opus-5-6' } } }])
    const run = await mailed(s, accountId)
    assert.deepEqual([run.agent, run.requestedModel, run.state], ['claude', 'claude-opus-5-6', 'queued'])
  })

  test(`once ${name} may do work with text from someone else, a mail follows it as the default agent, with its model, ${way}`, async t => {
    const { can: abilities } = AGENTS[agent]
    const { outsideText } = abilities
    t.after(() => Object.assign(abilities, { outsideText }))
    Object.assign(abilities, { outsideText: true })
    const s = await setup(t, { router, grokBuild: 'open', codexOutside: 'open' })
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent, models: { [agent]: 'own-model', claude: 'claude-opus-5-6' } } }])
    const run = await mailed(s, accountId)
    assert.deepEqual([run.agent, run.requestedModel, run.state], [agent, 'own-model', 'queued'])
  })

  test(`a mail waits for Claude Code where only ${name} is ready, ${way}`, async t => {
    const s = await setup(t, { router, grokBuild: 'open' })
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent, models: {} } }])
    const computer = await runner(s, accountId, [{ id: agent, name, version: AGENTS[agent].oldest, model: 'own-model' }])
    await computer.claim()
    const run = await mailed(s, accountId)
    assert.deepEqual(await computer.claim(), [])
    assert.deepEqual([run.agent, run.state], ['claude', 'queued'])
  })
}
