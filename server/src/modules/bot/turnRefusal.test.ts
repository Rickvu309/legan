import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { loadConfig } from '../../platform/index.ts'
import { TEST_SITE_ORIGIN } from '../../platform/testing/index.ts'
import { chat } from './testing/chat.ts'

const CLOSED = 'Grok Build isn’t open to you yet. Choose another agent.'
const CHOOSE = 'Grok Build works only for people who chose it themselves. Choose Grok Build to use it here, or choose another agent.'

async function conversation(t: TestContext, router: boolean) {
  t.after(() => Object.assign(AGENTS.grok.can, { botConversation: false }))
  Object.assign(AGENTS.grok.can, { botConversation: true })
  const c = await chat(t, { router, ownRuns: true, grokBuild: 'open' })
  const desk = await c.computer('Desk', undefined, '1.0.0')
  const choose = (agent: 'claude' | 'grok') => c.records.mutate(c.accountId, 'browser', [{ mutationId: agent, op: 'put', collection: 'settings', id: 'computer', data: { agent, models: {} } }])
  const close = async () => {
    await choose('grok')
    c.platform.config.openAgents = loadConfig({ DATABASE_URL: 'unused', SITE_ORIGIN: TEST_SITE_ORIGIN }).openAgents
  }
  const look = async (ms = 5000) => {
    c.at(ms)
    await c.handle.look()
    assert.deepEqual(c.platform.logs.filter(line => line['event'] === 'bot.look_failed'), [])
  }
  return { c, desk, choose, look, close }
}

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: canAnswer stops typing during a running turn when the new choice is refused`, async t => {
    const { c, desk, close, look } = await conversation(t, router)
    await c.write('Which day?')
    await look()
    const [run] = await desk.poll()
    assert.equal(run?.agent, 'claude')
    c.typed.length = 0
    await look()
    assert.equal(c.typed.splice(0).length, 1)
    await close()
    await look()
    await look()
    assert.deepEqual(c.typed, [])
    assert.deepEqual(await c.states(), ['running'])
    assert.equal(await desk.report(run, [{ type: 'done', text: 'Tuesday.', files: [] }]), 200)
    assert.deepEqual(await c.said(), ['Tuesday.'])
  })

  test(`${name}: the Bot explains a closed choice once and answers both messages together after a new choice`, async t => {
    const { c, desk, choose, look, close } = await conversation(t, router)
    await close()
    await c.write('Which day?')
    await look()
    await c.write('And what time?')
    await look()
    await look()
    assert.deepEqual(await c.said(), [CLOSED])
    assert.deepEqual(c.typed, [])
    assert.deepEqual(await c.states(), ['waiting'])
    assert.deepEqual(await desk.poll(), [])
    const state = await c.app.request('/api/bot/state', { headers: c.headers })
    assert.equal(state.status, 200)
    assert.equal((await state.json() as { until: string | null }).until, null)
    await choose('claude')
    await look()
    const runs = await desk.poll()
    assert.equal(runs.length, 1)
    const run = runs[0]!
    assert.equal(run.agent, 'claude')
    assert.match(run.prompt, /Which day/)
    assert.match(run.prompt, /And what time/)
    assert.equal(await desk.report(run, [{ type: 'done', text: 'Tuesday at noon.', files: [] }]), 200)
    await look()
    assert.deepEqual(await c.said(), ['“Which day?”\n“And what time?”\n\nTuesday at noon.'])
    assert.deepEqual(await desk.poll(), [])
  })

  test(`${name}: after a day with a closed choice the Bot asks whether the person still wants an answer`, async t => {
    const { c, look, close } = await conversation(t, router)
    await close()
    await c.write('Which day?')
    await look()
    await look(86_400_000)
    await look()
    assert.deepEqual(await c.said(), [CLOSED, 'Still want these answered? Answer yes or no.'])
    assert.deepEqual(c.typed, [])
  })

  test(`${name}: when a choice is needed at queue time the Bot says so once and waits without typing`, async t => {
    const c = await chat(t, { router })
    await c.computer('Desk')
    let checks = 0
    let attempts = 0
    const refused = { refused: { reason: 'agent_not_chosen', text: CHOOSE } } as const
    c.handle.connect({ thinking: {
      questionPrefix: 'LEGAN_QUESTION:',
      waits: async () => ++checks === 2 ? null : refused,
      queue: async () => {
        attempts++
        return refused
      },
      working: async () => [],
      stop: async () => {},
    } })
    await c.write('Which day?')
    for (let i = 0; i < 3; i++) {
      c.at(5000)
      await c.handle.look()
      assert.equal(attempts, 1)
      assert.deepEqual(await c.said(), i === 0 ? [CHOOSE] : [])
    }
    assert.deepEqual(c.platform.logs.filter(line => line['event'] === 'bot.look_failed'), [])
    assert.deepEqual(await c.states(), ['waiting'])
    assert.deepEqual(c.typed, [])
  })

  test(`${name}: a question to choose a computer is heard once for the waiting turn`, async t => {
    const c = await chat(t, { router })
    await c.computer('Desk')
    c.handle.connect({ thinking: {
      questionPrefix: 'LEGAN_QUESTION:',
      waits: async () => ({ state: 'choose', computer: null }),
      queue: async () => assert.fail('waiting for a computer'),
      working: async () => [],
      stop: async () => {},
    } })
    await c.write('Which day?')
    for (let i = 0; i < 3; i++) {
      c.at(5000)
      await c.handle.look()
    }
    assert.deepEqual(await c.said(), ['I’ll answer when you choose your default computer in Router.'])
    assert.deepEqual(c.typed, [])
  })

  for (const method of ['grok.com', 'api_key']) test(`${name}: a waiting conversation names the sign-in it needs for ${method}`, async t => {
    t.after(() => Object.assign(AGENTS.grok.can, { botConversation: false }))
    Object.assign(AGENTS.grok.can, { botConversation: true })
    const c = await chat(t, { router, ownRuns: true, grokBuild: 'open' })
    const desk = await c.computer('Desk', [{ id: 'grok', name: 'Grok Build', version: '1.0.121' }], AGENTS.grok.runsFrom, 'Ubuntu 24.04', c.accountId, [
      { agent: 'grok', method, plan: null, label: null, fingerprint: null, mark: null, address: null, expiresAt: null },
    ])
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'choose', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'grok', models: {} } }])
    await c.write('Which day?')
    c.at(1000)
    await c.handle.look()
    c.at(5000)
    await c.handle.look()
    assert.deepEqual(await c.said(), [method === 'api_key' ? 'I’ll answer when you sign in to Grok Build on Desk with a grok.com account.' : 'I’ll answer when Grok Build on Desk tells Legan which account it uses. Check the sign-in there.'])
    assert.deepEqual(await desk.poll(), [])
  })
}
