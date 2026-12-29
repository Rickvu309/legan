import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { HUB_GUESTS_FROM } from '../machines/testing/install.ts'
import { newAccount } from './testing/setup.ts'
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

for (const router of [true, false]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} a waiting turn follows the person’s new choice and a running one stays with its agent`, async t => {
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
  assert.deepEqual([await row('turn_1'), await row('turn_2')], [all('codex', 'gpt-5.5'), all('codex', 'gpt-5.5')])
  const given = await s.claim(desk)
  if (router) {
    assert.equal(given.length, 1)
    await s.finish(desk, given[0]!.id, given[0]!.leaseToken)
    given.push(...await s.claim(desk))
  }
  assert.deepEqual(given.map(run => [run.sessionId, run.agent, run.prompt]), [['turn_1', 'codex', 'Answer this'], ['turn_2', 'codex', 'Answer this']])
  await s.set({ routes: { thread: { agent: 'claude', source: null, model: null } }, agent: 'codex' })
  await turns.queue(accountId, 'turn_2')
  assert.deepEqual(await row('turn_2'), all('codex', 'gpt-5.5'))
  for (const run of given.slice(router ? 1 : 0)) await s.finish(desk, run.id, run.leaseToken)
  await turns.queue(accountId, 'turn_3')
  assert.deepEqual([heard, await row('turn_3')], [['turn_1 done codex', 'turn_2 done codex'], all('claude', 'none')])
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

for (const router of [true, false]) for (const elsewhere of [false, true]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} the conversation follows the default after a guest hub ends${elsewhere ? ' while another person still uses it' : ''}`, async t => {
  t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
  Object.assign(AGENTS.codex.can, { botConversation: true })
  const open = new Set<string>()
  const s = await bench({ router, hub: { mode: 'list', accounts: open } })
  const { accountId } = s.person
  open.add(accountId)
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  const desk = await s.computer('Desk', [account('codex', MARK)])
  if (elsewhere) {
    const away = await s.computer('Away', [account('claude', MARK)], undefined, newAccount())
    const uses = { mark: 'guest_anna', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }
    await s.poll(away, undefined, [], undefined, { version: HUB_GUESTS_FROM, hub: { rev: null, state: null, uses } })
  }
  await s.set({ agent: 'codex', routes: { thread: { agent: 'claude', source: 'claude/hub/guest_anna', model: null } } })
  const choice = await turns.choice(accountId)
  assert.deepEqual(choice, { agent: 'codex', routed: false })
  assert.equal(await turns.queue(accountId, 'turn_1'), null)
  const stored = await s.platform.db.query("select agent from runs_runs where account_id = $1 and turn = 'turn_1' and state = 'queued'", [accountId])
  assert.deepEqual(stored.rows, [{ agent: choice.agent }])
  assert.deepEqual((await s.claim(desk)).map(run => [run.sessionId, run.agent]), [['turn_1', choice.agent]])
})

for (const router of [true, false]) {
  const how = router ? 'the rule on' : 'ROUTER=off'

  test(`with ${how} only the person’s choice moves a waiting turn, and they can choose the first agent again`, async t => {
    t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
    Object.assign(AGENTS.codex.can, { botConversation: true })
    const s = await bench({ router })
    const { accountId } = s.person
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
    const desk = await s.computer('Desk')
    const queue = () => turns.queue(accountId, 'turn_1')
    const agents = async () => (await s.platform.db.query<{ agent: string }>('select agent from runs_runs')).rows.map(row => row.agent)
    await queue()
    await s.poll(desk, [account('codex', MARK)], [], [CODEX])
    assert.equal((await queue())?.agent, 'claude')
    assert.deepEqual(await agents(), ['claude'])
    await s.set({ agent: 'codex' })
    assert.equal(await queue(), null)
    assert.deepEqual(await agents(), ['codex'])
    await s.set({ agent: 'claude' })
    const laptop = await s.pair(accountId, 'Laptop')
    assert.deepEqual(await s.poll(laptop, [account('claude', MARK)], [], [CLAUDE]), [])
    assert.equal(await queue(), null)
    assert.deepEqual(await agents(), ['claude'])
  })

  test(`with ${how} a choice changed before the claim is looked up again and answered once`, async t => {
    t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
    Object.assign(AGENTS.codex.can, { botConversation: true })
    const s = await bench({ router })
    const { accountId } = s.person
    const heard: string[] = []
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async (_tx, _id, _turn, _outcome, agent) => heard.push(agent) > 0 })
    const desk = await s.computer('Desk', [account('claude', MARK), account('codex', 'e'.repeat(64))])
    await turns.queue(accountId, 'turn_1')
    await s.set({ agent: 'codex' })
    const db = s.platform.db
    const tx = db.tx.bind(db)
    let moved = false
    db.tx = fn => tx(inner => fn({
      ...inner,
      query: async (sql, params) => {
        const result = await inner.query<never>(sql, params)
        if (!moved && sql.includes('order by turn is null, work->')) {
          moved = true
          await turns.queue(accountId, 'turn_1')
        }
        return result
      },
    }))
    assert.deepEqual((await s.claim(desk)).map(run => run.agent), [])
    assert.ok(moved)
    const given = await s.claim(desk)
    assert.deepEqual(given.map(run => run.agent), ['codex'])
    await s.finish(desk, given[0]!.id, given[0]!.leaseToken)
    assert.deepEqual(heard, ['codex'])
    assert.deepEqual(await s.claim(desk), [])
  })
}

for (const router of [true, false]) for (const back of [true, false]) {
  test(`with ${router ? 'the rule on' : 'ROUTER=off'} a waiting turn is answered once when ${back ? 'the person chooses the first agent again' : 'the newly chosen agent is ready'}`, async t => {
    t.after(() => Object.assign(AGENTS.codex.can, { botConversation: false }))
    Object.assign(AGENTS.codex.can, { botConversation: true })
    const s = await bench({ router })
    const { accountId } = s.person
    const heard: string[] = []
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async (_tx, _id, _turn, _outcome, agent) => heard.push(agent) > 0 })
    const desk = await s.pair(accountId, 'Desk')
    const poll = async (both = false) => (await s.poll(desk, both ? [account('claude', MARK), account('codex', 'e'.repeat(64))] : [account('claude', MARK)], [], both ? [CLAUDE, CODEX] : [CLAUDE])).flatMap(command => command.type === 'run' ? [command.run] : [])
    await poll()
    const queue = () => turns.queue(accountId, 'turn_1')
    assert.equal(await queue(), null)
    const id = await turns.run(accountId, 'turn_1')
    assert.ok(id)
    s.platform.clock.advance(5 * 60_000)
    assert.equal((await turns.waits(accountId))?.agent, 'claude')
    assert.equal(await turns.run(accountId, 'turn_1'), id)
    await s.set({ agent: 'codex' })
    assert.equal((await turns.waits(accountId))?.agent, 'codex')
    assert.equal((await queue())?.agent, 'codex')
    assert.deepEqual((await poll()).map(run => run.agent), [])
    if (back) await s.set({ agent: 'claude' })
    else assert.deepEqual((await poll(true)).map(run => run.agent), [])
    assert.equal(await queue(), null)
    const given = await poll(!back)
    const chosen = back ? 'claude' : 'codex'
    assert.deepEqual(given.map(run => run.agent), [chosen])
    await s.finish(desk, given[0]!.id, given[0]!.leaseToken)
    assert.deepEqual(heard, [chosen])
    assert.deepEqual(await poll(true), [])
  })
}
