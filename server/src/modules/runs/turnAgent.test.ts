import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { settingFor } from './setting.ts'
import { MARK, account, bench } from './testing/router.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347' }
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3' }

for (const router of [true, false]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} a turn goes to Claude Code, also when the person’s default agent is Codex`, async () => {
  const s = await bench({ router })
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  const desk = await s.computer('Desk', [account('claude', MARK), account('codex', 'e'.repeat(64))])
  const rows = async () => (await s.platform.db.query('select agent, model, source, source_reason, mode, kind, state from runs_runs order by n')).rows
  const source = router ? `claude/mark/${MARK}` : null
  const reason = router ? 'default_agent' : null
  const turn = (model: string | null) => ({ agent: 'claude', model, source, source_reason: reason, mode: 'chat', kind: 'thread', state: 'queued' })
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  await s.set({ agent: 'codex', models: { claude: 'sonnet', codex: 'gpt-5.5' } })
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  assert.equal(await turns.queue(s.person.accountId, 'turn_2'), null)
  assert.deepEqual(await rows(), [turn(router ? 'sonnet' : null), turn(router ? 'sonnet' : null)])
  const given = await s.claim(desk)
  if (router) {
    assert.equal(given.length, 1)
    await s.finish(desk, given[0]!.id, given[0]!.leaseToken)
    given.push(...await s.claim(desk))
  }
  assert.deepEqual(given.map(run => [run.sessionId, run.agent]), [['turn_1', 'claude'], ['turn_2', 'claude']])
})

for (const router of [true, false]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} a turn goes to the agent the person chose, and one that already waits or runs keeps the agent it was sent to`, async t => {
  t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
  Object.assign(AGENTS.codex.can, { botConversation: true })
  const s = await bench({ router })
  const heard: string[] = []
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async (_tx, _account, turn, { state }, agent) => heard.push(`${turn} ${state} ${agent}`) > 0 })
  const { accountId } = s.person
  const desk = await s.computer('Desk', [account('claude', MARK), account('codex', 'e'.repeat(64))])
  const row = async (turn: string) => (await s.platform.db.query("select agent, coalesce(bound->>'agent', agent) as bound, coalesce(split_part(source, '/', 1), agent) as source, coalesce(model, 'none') as model from runs_runs where turn = $1", [turn])).rows
  const all = (agent: string, model: string) => [{ agent, bound: agent, source: agent, model: router ? model : 'none' }]
  assert.deepEqual(await turns.choice(accountId), { agent: 'claude', routed: false })
  await turns.queue(accountId, 'turn_1')
  await s.set({ agent: 'codex', models: { claude: 'sonnet', codex: 'gpt-5.5' } })
  assert.deepEqual(await turns.choice(accountId), { agent: 'codex', routed: false })
  await turns.queue(accountId, 'turn_1')
  await turns.queue(accountId, 'turn_2')
  assert.deepEqual([await row('turn_1'), await row('turn_2')], [all('claude', 'none'), all('codex', 'gpt-5.5')])
  const given = await s.claim(desk)
  if (router) {
    assert.equal(given.length, 1)
    await s.finish(desk, given[0]!.id, given[0]!.leaseToken)
    given.push(...await s.claim(desk))
  }
  assert.deepEqual(given.map(run => [run.sessionId, run.agent, run.prompt]), [['turn_1', 'claude', 'Answer this'], ['turn_2', 'codex', 'Answer this']])
  await s.set({ routes: { thread: { agent: 'claude', source: null, model: null } }, agent: 'codex' })
  await turns.queue(accountId, 'turn_2')
  assert.deepEqual(await row('turn_2'), all('codex', 'gpt-5.5'))
  for (const run of given.slice(router ? 1 : 0)) await s.finish(desk, run.id, run.leaseToken)
  await turns.queue(accountId, 'turn_3')
  assert.deepEqual([heard, await row('turn_3')], [['turn_1 done claude', 'turn_2 done codex'], all('claude', 'none')])
})

for (const router of [true, false]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} a turn waits for the chosen agent and names it, while another one is ready`, async t => {
  t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
  Object.assign(AGENTS.codex.can, { botConversation: true })
  const s = await bench({ router })
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, [account('claude', MARK)], [], [CLAUDE, { ...CODEX, problem: 'signed_out' }])
  await s.set({ agent: 'codex' })
  const wait = await turns.queue(s.person.accountId, 'turn_1')
  assert.equal(wait?.agent, 'codex')
  assert.equal((await s.platform.db.query('select 1 from runs_runs')).rowCount, 0)
})

test('the conversation goes to an agent that a person has to choose only when it can hold one and the person chose it', t => {
  const routes = { thread: { agent: 'grok', source: null, model: null } }
  const goes = () => [{}, { agent: 'grok' }, { routes }, { agent: 'grok', routes: { thread: { ...routes.thread, agent: 'claude' } } }].map(settings => settingFor('thread', settings).agent)
  assert.deepEqual(goes(), ['claude', 'claude', 'claude', 'claude'])
  t.after(() => Object.assign(AGENTS.grok.can, { botConversation: false }))
  Object.assign(AGENTS.grok.can, { botConversation: true })
  assert.deepEqual(goes(), ['claude', 'grok', 'grok', 'claude'])
  assert.equal(settingFor('factory_chat', { agent: 'grok' }).agent, 'claude')
})

for (const router of [true, false]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} the conversation follows the default after a guest hub ends`, async t => {
  t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
  Object.assign(AGENTS.codex.can, { botConversation: true })
  const open = new Set<string>()
  const s = await bench({ router, hub: { mode: 'list', accounts: open } })
  const { accountId } = s.person
  open.add(accountId)
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  const desk = await s.computer('Desk', [account('codex', MARK)])
  await s.set({ agent: 'codex', routes: { thread: { agent: 'claude', source: 'claude/hub/earlier', model: null } } })
  assert.deepEqual(await turns.choice(accountId), { agent: 'codex', routed: false })
  assert.equal(await turns.queue(accountId, 'turn_1'), null)
  assert.deepEqual((await s.claim(desk)).map(run => run.agent), ['codex'])
})
