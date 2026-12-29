import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId, SourceAnswer, SourceComputer, SourcePlace, WorkKind } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import type { Computer } from '../machines/index.ts'
import { readElsewhere } from './read.ts'
import { settingFor } from './setting.ts'
import { account, AGENTS, bench, MARK, REPO } from './testing/router.ts'
import { readyForTurn } from './turn.ts'

const SAYS = 'Codex is ready on “Desk”. Choose it as your default agent, then stop this work and '
const NEXT = { true: 'run it again.', false: 'send a new message.' }
const [CLAUDE, CODEX] = [account('claude', MARK), account('codex', null)]
const ready = (id: AgentId, uses: AgentId) => readyForTurn({ status: 'online', pausedAt: null, agents: [{ id, name: id, version: '99.0.0' }] } as unknown as Computer, uses)
const place = (agent: AgentId): SourcePlace => ({ source: `${agent}/mark/one`, own: 'agac_1/1', agent, label: 'm•••@e•••.com', machine: 'desk', machineName: 'Desk', owner: 'acct_me', state: 'ready', on: true, shares: false })
const ONLY_CODEX = AGENTS.filter(({ id }) => id === 'codex')

function onlyByChoice(t: TestContext, agent: AgentId) {
  t.after(() => Object.assign(LIST[agent], { byChoice: false }))
  Object.assign(LIST[agent], { byChoice: true })
}

function claudeByChoice(t: TestContext) {
  onlyByChoice(t, 'claude')
  const abilities = { ...LIST.codex.can }
  t.after(() => Object.assign(LIST.codex.can, abilities))
  Object.assign(LIST.codex.can, LIST.claude.can)
}

test('settings: a Factory chat, a test, and text from someone else never go to an agent that a person has to choose', t => {
  claudeByChoice(t)
  for (const kind of ['factory_chat', 'test'] as const satisfies readonly WorkKind[]) assert.equal(settingFor(kind, { agent: 'claude' }).agent, 'codex', kind)
  assert.deepEqual([settingFor('thread', {}).agent, settingFor('thread', { agent: 'claude' }).agent], ['codex', 'claude'])
  Object.assign(LIST.claude.can, { outsideText: false })
  t.after(() => Object.assign(LIST.claude.can, { outsideText: true }))
  assert.equal(settingFor('message', { agent: 'claude' }, true).agent, 'codex')
})

test('a turn: a computer is ready for the Bot’s conversation when it has the agent that this conversation uses', () => {
  assert.deepEqual([ready('claude', 'claude'), ready('codex', 'claude'), ready('claude', 'codex'), ready('codex', 'codex')], [true, false, false, true])
})

test('reading: a repository is not read through an agent that a person has to choose', t => {
  const computers: SourceComputer[] = [{ id: 'desk', name: 'Desk', owner: 'acct_me', state: 'ready', repositories: [REPO] }]
  const read = (agent: AgentId) => readElsewhere(REPO, { computers, places: [place(agent)] }, 'acct_me').reason
  assert.deepEqual([read('claude'), read('codex')], ['elsewhere', 'computer_not_ready'])
  claudeByChoice(t)
  assert.deepEqual([read('claude'), read('codex')], ['computer_not_ready', 'elsewhere'])
})

test('the page offers a new message for mail and Telegram and another run for ordinary chat', async t => {
  onlyByChoice(t, 'codex')
  const s = await bench({ router: true })
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, [CODEX], [], ONLY_CODEX)
  for (const [kind, next] of [['message', 'send a new message.'], ['chat', 'run it again.']] as const) {
    const res = await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind } })
    assert.equal(res.status, 200)
    assert.deepEqual(((await res.json()) as SourceAnswer).waiting, { cause: 'agent_not_ready', text: SAYS + next })
  }
})

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`the run store, ${how}: the Bot’s conversation and a Factory chat pass over an agent that a person has to choose`, async t => {
    claudeByChoice(t)
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
    assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
    const [turn] = await s.claim(desk)
    assert.deepEqual([turn?.sessionId, turn?.agent], ['turn_1', 'codex'])
    assert.equal((await s.start({ factory: { record: null } })).agent, 'codex')
  })

  test(`waiting work, ${how}: a person whose only agent has to be chosen reads that it is ready, and gets it only by choosing it`, async t => {
    onlyByChoice(t, 'codex')
    const s = await bench({ router })
    const desk = await s.pair(s.person.accountId, 'Desk')
    await s.poll(desk, [CODEX], [], ONLY_CODEX)
    const waits = await s.start()
    await s.settled()
    const shown = await s.run(waits.id)
    assert.deepEqual([shown.agent, shown.state, shown.queuedCause, shown.queuedReason], ['claude', 'queued', 'agent_not_ready', SAYS + NEXT[`${router}`]])
    assert.deepEqual(await s.poll(desk, [CODEX], [], ONLY_CODEX), [])
    await s.set({ agent: 'codex' })
    assert.equal((await s.start()).agent, 'codex')
    await s.set({})
    assert.equal((await s.post('/api/runs', { sessionId: 'ses-picked', message: 'Do it', ...(router ? { pick: { agent: 'codex' } } : { agent: 'codex' }) })).body.run.agent, 'codex')
  })

  test(`waiting work, ${how}: it stays with an agent that is signed out, and says nothing of one to choose while another is ready`, async t => {
    onlyByChoice(t, 'codex')
    const s = await bench({ router })
    const desk = await s.computer('Desk', [CLAUDE, CODEX])
    await s.poll(desk, [CODEX], [], AGENTS.map(agent => (agent.id === 'claude' ? { ...agent, problem: 'signed_out' } : agent)))
    const { id } = await s.start()
    await s.settled()
    const shown = await s.run(id)
    assert.deepEqual([shown.agent, shown.state], ['claude', 'queued'])
    assert.doesNotMatch(shown.queuedReason ?? '', /Choose it as your default agent/)
  })

  test(`waiting work, ${how}: text from someone else is not promised to an agent that can’t take it`, async t => {
    onlyByChoice(t, 'codex')
    const s = await bench({ router })
    const desk = await s.pair(s.person.accountId, 'Desk')
    await s.poll(desk, [CODEX], [], ONLY_CODEX)
    await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mail', op: 'put', collection: 'issues', id: 'MAIL-1', data: { title: 'From a mail', description: 'Do it', project: null, outside: true } as never }])
    const { id } = await s.start({ issueId: 'MAIL-1' })
    await s.settled()
    const shown = await s.run(id)
    assert.deepEqual([shown.agent, shown.state, shown.mode], ['claude', 'queued', 'outside'])
    assert.doesNotMatch(shown.queuedReason ?? '', /Choose it as your default agent/)
  })
}
