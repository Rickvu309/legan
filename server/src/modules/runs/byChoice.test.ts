import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId, SourceAnswer, SourceComputer, SourcePlace, WorkKind } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import type { Computer } from '../machines/index.ts'
import { holdsByList } from '../../platform/holders/holders.ts'
import { readElsewhere } from './read.ts'
import { settingFor } from './setting.ts'
import { account, AGENTS, bench, MARK, REPO } from './testing/router.ts'
import { readyForTurn } from './turn.ts'

const SAYS = 'Codex is ready on “Desk”. Choose it as your default agent, then send this again.'
const [CLAUDE, CODEX] = [account('claude', MARK), account('codex', null)]
const ready = (id: AgentId, uses: AgentId) => readyForTurn({ status: 'online', pausedAt: null, agents: [{ id, name: id, version: '99.0.0' }] } as unknown as Computer, uses)
const place = (agent: AgentId): SourcePlace => ({ source: `${agent}/mark/one`, own: 'agac_1/1', agent, label: 'm•••@e•••.com', machine: 'desk', machineName: 'Desk', owner: 'acct_me', state: 'ready', on: true, shares: false })
const ONLY_CODEX = AGENTS.filter(({ id }) => id === 'codex')

function onlyByChoice(t: TestContext, agent: AgentId) {
  t.after(() => Object.assign(LIST[agent], { byChoice: false }))
  Object.assign(LIST[agent], { byChoice: true })
}

function mayAnswer(t: TestContext, agent: AgentId) {
  const { factoryChat } = LIST[agent].can
  t.after(() => Object.assign(LIST[agent].can, { factoryChat }))
  Object.assign(LIST[agent].can, { factoryChat: true })
}

function claudeByChoice(t: TestContext) {
  onlyByChoice(t, 'claude')
  const abilities = { ...LIST.codex.can }
  t.after(() => Object.assign(LIST.codex.can, abilities))
  Object.assign(LIST.codex.can, LIST.claude.can)
}

test('settings: a test, and text from someone else, never go to an agent that a person has to choose, but the Bot’s conversation and a Factory chat go to the one they made their default', t => {
  claudeByChoice(t)
  assert.equal(settingFor('test', { agent: 'claude' }).agent, 'codex')
  for (const kind of ['thread', 'factory_chat'] as const satisfies readonly WorkKind[]) {
    for (const settings of [null, {}, { models: { claude: 'opus' } }]) assert.equal(settingFor(kind, settings).agent, 'codex', kind)
    assert.deepEqual(settingFor(kind, { agent: 'claude', models: { claude: 'opus' } }), { agent: 'claude', source: null, model: 'opus' }, kind)
  }
  Object.assign(LIST.claude.can, { outsideText: false })
  t.after(() => Object.assign(LIST.claude.can, { outsideText: true }))
  assert.equal(settingFor('message', { agent: 'claude' }, holdsByList).agent, 'codex')
})

test('a turn: a computer is ready for the Bot’s conversation when it has the agent that this conversation uses', () => {
  assert.deepEqual([ready('claude', 'claude'), ready('codex', 'claude'), ready('claude', 'codex'), ready('codex', 'codex')], [true, false, false, true])
})

test('reading: a repository is looked for with the agent of the chat, also when a person has to choose that agent', t => {
  const computers: SourceComputer[] = [{ id: 'desk', name: 'Desk', owner: 'acct_me', state: 'ready', repositories: [REPO] }]
  const read = (agent: AgentId, chat: AgentId) => readElsewhere(REPO, { computers, places: [place(agent)] }, 'acct_me', chat).reason
  claudeByChoice(t)
  assert.deepEqual([read('claude', 'claude'), read('claude', 'codex'), read('codex', 'claude')], ['elsewhere', 'computer_not_ready', 'computer_not_ready'])
})

test('reading: a chat without the repository says that its own agent is ready on the computer that has it', async t => {
  mayAnswer(t, 'codex')
  const s = await bench()
  const [desk, laptop] = [await s.pair(s.person.accountId, 'Desk'), await s.pair(s.person.accountId, 'Laptop')]
  await s.poll(laptop, [CODEX], [], ONLY_CODEX)
  const atDesk = () => s.poll(desk, [CODEX], [], ONLY_CODEX, { repos: [] })
  await atDesk()
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'project', op: 'put', collection: 'projects', id: 'portal', data: { name: 'Portal', repository: REPO } as never }])
  await s.start({ factory: { record: null }, projectId: 'portal', pick: { agent: 'codex', machine: desk.machineId } })
  const [taken] = await atDesk()
  assert.ok(taken?.type === 'run')
  assert.deepEqual((await s.run(taken.run.id)).read, { repository: REPO, reason: 'elsewhere', computer: 'Laptop' })
})

test('the page offers an agent that is ready as the default for mail and Telegram, and for this work in a chat that isn’t sent yet', async t => {
  onlyByChoice(t, 'codex')
  const s = await bench({ router: true })
  const desk = await s.pair(s.person.accountId, 'Desk')
  await s.poll(desk, [CODEX], [], ONLY_CODEX)
  for (const [kind, text] of [['message', SAYS], ['chat', 'Codex is ready on “Desk”. Choose it for this work, then send.']]) {
    const res = await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind } })
    assert.equal(res.status, 200)
    assert.deepEqual(((await res.json()) as SourceAnswer).waiting, { cause: 'agent_not_ready', text })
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

  test(`a Factory chat, ${how}: it goes to the default agent of the person when that agent can answer it, and to Claude Code while nobody chose another`, async t => {
    onlyByChoice(t, 'codex')
    const s = await bench({ router })
    await s.computer('Desk')
    const goesTo = async () => (await s.start({ factory: { record: null } })).agent
    assert.equal(await goesTo(), 'claude')
    await s.set({ agent: 'codex' })
    assert.equal(await goesTo(), 'claude')
    mayAnswer(t, 'codex')
    assert.equal(await goesTo(), 'codex')
    await s.set({ agent: 'claude' })
    assert.equal(await goesTo(), 'claude')
  })

  test(`waiting work, ${how}: a person whose only agent has to be chosen reads that it is ready, and gets it only by choosing it`, async t => {
    onlyByChoice(t, 'codex')
    const s = await bench({ router })
    const desk = await s.pair(s.person.accountId, 'Desk')
    await s.poll(desk, [CODEX], [], ONLY_CODEX)
    const waits = await s.start()
    await s.settled()
    const shown = await s.run(waits.id)
    assert.deepEqual([shown.agent, shown.state, shown.queuedCause, shown.queuedReason], ['claude', 'queued', 'agent_not_ready', SAYS])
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
