import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { HttpError, loadConfig } from '../../platform/index.ts'
import { TEST_SITE_ORIGIN } from '../../platform/testing/index.ts'
import { account, AGENTS, bench, MARK } from './testing/router.ts'

const GROK_BUILD = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
const SAYS = 'This conversation can’t use Grok Build yet. Choose another agent, then send this again.'

async function withGrok(router: boolean) {
  const s = await bench({ router, grokBuild: 'open' })
  const desk = await s.computer('Desk')
  const signIn = account('grok', MARK, { method: 'grok.com', fingerprint: 'b'.repeat(64) })
  const beat = async () => (await s.poll(desk, [signIn], [], [...AGENTS, GROK_BUILD], { version: LIST.grok.runsFrom })).flatMap(command => command.type === 'run' ? [command.run] : [])
  return { s, desk, beat }
}

for (const router of [true, false]) {
  const name = router ? 'router on' : 'ROUTER=off'

  test(`${name}: the Bot’s conversation is refused for Grok Build when it is sent, and Claude Code doesn’t get it`, async () => {
    const { s, beat } = await withGrok(router)
    await beat()
    const choice = router ? { pick: { agent: 'grok' as const, chosen: true as const } } : { agent: 'grok' as const }
    await assert.rejects(s.start({ mode: 'chat', ...choice }), error => error instanceof HttpError && error.status === 422 && error.message === SAYS)
    assert.equal((await s.platform.db.query('select 1 from runs_runs')).rowCount, 0)
    assert.deepEqual((await beat()).map(given => given.agent), [])
  })

  test(`${name}: a waiting turn of the Bot’s conversation ends with a sentence when a computer with Grok Build asks for work`, async () => {
    const { s, beat } = await withGrok(router)
    const run = await s.start({ mode: 'chat' })
    assert.equal(run.mode, 'chat')
    await s.platform.db.query(
      `update runs_runs set agent = 'grok', source = null, source_label = null, model = null,
         bound = bound || jsonb_build_object('agent', 'grok', 'source', null) where id = $1`,
      [run.id],
    )
    assert.deepEqual((await beat()).map(given => given.agent), [])
    const { state, error, agent } = await s.run(run.id)
    assert.deepEqual([state, agent, error], ['failed', 'grok', SAYS])
  })

  test(`${name}: when Grok Build can hold the conversation and the person chooses it, it answers the turn`, async t => {
    t.after(() => Object.assign(LIST.grok.can, { botConversation: false }))
    Object.assign(LIST.grok.can, { botConversation: true })
    const { s, desk, beat } = await withGrok(router)
    const heard: string[] = []
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async (_tx, _account, turn, outcome, agent) => heard.push(`${turn} ${agent} ${outcome.state}`) > 0 })
    await beat()
    await s.set({ agent: 'grok' })
    assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
    const given = await beat()
    assert.deepEqual(given.map(run => [run.sessionId, run.agent, run.prompt]), [['turn_1', 'grok', 'Answer this']])
    await s.finish(desk, given[0]!.id, given[0]!.leaseToken)
    assert.deepEqual(heard, ['turn_1 grok done'])
  })

  test(`${name}: when Grok Build closes, the conversation keeps its waiting turn and adds no other`, async t => {
    t.after(() => Object.assign(LIST.grok.can, { botConversation: false }))
    Object.assign(LIST.grok.can, { botConversation: true })
    const { s, beat } = await withGrok(router)
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
    const owner = s.person.accountId
    await beat()
    assert.equal(await turns.queue(owner, 'waiting'), null)
    await s.set(router ? { routes: { thread: { agent: 'grok', source: null, model: null } } } : { agent: 'grok' })
    s.platform.config.openAgents = loadConfig({ DATABASE_URL: 'unused', SITE_ORIGIN: TEST_SITE_ORIGIN }).openAgents
    const closed = (error: unknown) => {
      assert.ok(error instanceof HttpError)
      assert.deepEqual([error.status, error.code, error.message], [409, 'agent_not_open', 'Grok Build isn’t open to you yet. Choose another agent.'])
      return true
    }
    await assert.rejects(turns.queue(owner, 'another'), closed)
    await assert.rejects(turns.queue(owner, 'waiting'), closed)
    await assert.rejects(turns.waits(owner), closed)
    assert.deepEqual(await beat(), [])
    assert.deepEqual((await s.platform.db.query('select turn, agent, state from runs_runs')).rows, [{ turn: 'waiting', agent: 'claude', state: 'queued' }])
  })
}
