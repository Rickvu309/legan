import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { fixture, runner, sendEmail, setup, signIn } from './testing/support.ts'

const EACH = [['Claude Code', 'claude'], ['Grok Build', 'grok']] as const
const { outsideText } = AGENTS.grok.can
before(() => { Object.assign(AGENTS.grok.can, { outsideText: true }) })
after(() => { Object.assign(AGENTS.grok.can, { outsideText }) })

for (const [name, agent] of EACH) for (const router of [true, false]) {
  test(`${name}, ${router ? 'router on' : 'ROUTER=off'}: when ${name} is the default agent, a mail becomes its work, with the model set for it and without the web`, async t => {
    const s = await setup(t, { router, grokBuild: 'open' })
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    const { token } = await runner(s, accountId)
    const { name: label, oldest, modesFrom, planSignIn } = AGENTS[agent]
    const agents = [{ id: agent, name: label, version: oldest, model: null }]
    const accounts = [{ agent, method: planSignIn.method, fingerprint: 'b'.repeat(64), mark: null, plan: null, label: null, address: null, expiresAt: null }]
    const reported = await s.app.request('/api/runner/poll', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ agents, accounts, running: [], version: modesFrom }),
    })
    assert.equal(reported.status, 200)
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'set', collection: 'settings', id: 'computer', op: 'put', data: { agent, models: { [agent]: 'model-of-choice' } } }])
    assert.equal((await sendEmail(s, fixture('1-new-request.eml'))).status, 202)
    await s.handle.processNext()
    const [made, ...more] = await s.records.list<string>(accountId, 'agentRuns')
    assert.equal(more.length, 0)
    assert.deepEqual([made?.data?.['agent'], made?.data?.['model'], made?.data?.['state']], [agent, 'model-of-choice', 'queued'])
    const run = await s.runs.get(accountId, made!.id as Parameters<typeof s.runs.get>[1])
    assert.deepEqual([run?.mode, run?.web], ['outside', false])
  })
}

test('mail for a closed default agent keeps the message in its issue and gives the reason once', async t => {
  const s = await setup(t, { router: false, grokBuild: 'open' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const [saved] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'set', collection: 'settings', id: 'computer', op: 'put', data: { agent: 'grok', models: { grok: 'model-of-choice' } } }])
  assert.equal(saved?.status, 'applied')
  s.platform.config.openAgents = async () => agent => agent !== 'grok'
  s.platform.mail.sent.length = 0
  const start = t.mock.method(s.runs, 'start')
  assert.equal((await sendEmail(s, fixture('1-new-request.eml'))).status, 202)
  while (await s.handle.processNext()) {}
  await s.platform.outbox.drain()
  assert.deepEqual(start.mock.calls.map(call => call.arguments[1].whenHeld), [{ agent: 'grok', model: 'model-of-choice' }])
  assert.deepEqual(await s.records.list(accountId, 'agentRuns'), [])
  assert.deepEqual(s.platform.mail.sent.map(mail => mail.text), ['The agent chosen for this work isn’t open to you now. Open the issue in Legan and go on there with another agent. Your message is kept in the issue. For new issues, you can also choose another default agent.'])
})
