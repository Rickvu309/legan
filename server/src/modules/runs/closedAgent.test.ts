import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId, SourceAnswer, SourcePick, WorkSpec } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { HttpError } from '../../platform/index.ts'
import { closedAmong, closedTo } from './closedAgent.ts'
import type { StartInput } from './index.ts'
import { account, bench, MARK, REPO } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

const SAYS = 'Codex isn’t open to you yet. Choose another agent.'
const waitsClosed = (then: string) => ({ state: 'queued', agent: 'codex', queuedCause: 'agent_not_ready', queuedReason: `Codex isn’t open to you now. The work waits, and begins if it opens to you again. To go on now, ${then}.` })
const BOTH = [account('claude', MARK), account('codex', null)]
const clicked = (agent: AgentId): SourcePick => ({ agent, chosen: true })

const closed = (error: unknown): boolean => {
  assert.ok(error instanceof HttpError)
  assert.deepEqual([error.status, error.code, error.message], [409, 'agent_not_open', SAYS])
  return true
}

async function door(t: TestContext, router: boolean) {
  t.after(() => Object.assign(LIST.codex, { byChoice: false }))
  Object.assign(LIST.codex, { byChoice: true })
  const s = await bench({ router })
  const owner = s.person.accountId
  const mine = await s.computer('Mine', BOTH)
  const asked: string[] = []
  const open = (to: (person: string) => boolean) => {
    s.platform.config.openAgents = async workspace => {
      asked.push(workspace)
      return agent => agent !== 'codex' || to(workspace)
    }
  }
  const shut = () => open(() => false)
  const agents = async () => (await s.platform.db.query<{ agent: string }>('select agent from runs_runs order by n')).rows.map(({ agent }) => agent)
  const named = (agent: AgentId): Partial<StartInput> => (router ? { pick: clicked(agent) } : { agent })
  const done = async (more: Partial<StartInput>, last?: object) => {
    const { id } = await s.start(more)
    const [spec] = await s.claim(mine)
    assert.equal(spec?.id, id)
    await s.finish(mine, id, spec!.leaseToken, last)
    return id
  }
  return { ...s, owner, mine, asked, open, shut, agents, named, done }
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`${how}: an agent that is closed to a person is refused when they click it, and nothing starts`, async t => {
    const { start, named, shut, agents } = await door(t, router)
    shut()
    await assert.rejects(start(named('codex')), closed)
    assert.deepEqual(await agents(), [])
  })

  test(`${how}: a default agent that is closed is refused for work of the person’s own, in the Factory’s chat and for text from someone else, and never becomes another agent`, async t => {
    const { start, set, shut, agents, records, owner } = await door(t, router)
    t.mock.property(LIST.codex.can, 'factoryChat', true)
    await records.mutate(owner, 'browser', [{ mutationId: 'mail', op: 'put', collection: 'issues', id: 'MAIL', data: { title: 'From a mail', outside: true } as never }])
    await set({ agent: 'codex' })
    shut()
    for (const more of [{}, { factory: { record: null } }, { issueId: 'MAIL' }] satisfies Partial<StartInput>[]) await assert.rejects(start(more), closed, JSON.stringify(more))
    assert.deepEqual(await agents(), [])
  })

  test(`${how}: a closed default agent that can’t do the Factory’s chat is passed over there, as when it is open`, async t => {
    const { start, set, shut, agents } = await door(t, router)
    await set({ agent: 'codex' })
    shut()
    await start({ factory: { record: null } })
    assert.deepEqual(await agents(), ['claude'])
  })

  test(`${how}: a click on another agent goes past a closed default`, async t => {
    const { start, set, shut, named, agents } = await door(t, router)
    await set({ agent: 'codex' })
    shut()
    await start(named('claude'))
    assert.deepEqual(await agents(), ['claude'])
  })

  test(`${how}: work with a closed agent is not run again and not answered, and goes on when it opens`, async t => {
    const { done, named, shut, open, agents, runs, owner } = await door(t, router)
    const failed = await done({ sessionId: 'ses-failed', ...named('codex') }, { type: 'failed', error: 'It broke.' })
    const asking = await done({ sessionId: 'ses-asking', ...named('codex') }, { type: 'question', text: 'Which one?' })
    shut()
    await assert.rejects(runs.rerun(owner, failed, { startedBy: owner }), closed)
    await assert.rejects(runs.answer(owner, asking, { startedBy: owner, text: 'The first.' }), closed)
    assert.deepEqual(await agents(), ['codex', 'codex'])
    open(() => true)
    await runs.rerun(owner, failed, { startedBy: owner })
    await runs.answer(owner, asking, { startedBy: owner, text: 'The first.' })
    assert.deepEqual(await agents(), ['codex', 'codex', 'codex', 'codex'])
  })

  test(`${how}: nothing is asked about an agent that nobody has to choose`, async t => {
    const { start, shut, asked } = await door(t, router)
    shut()
    await start()
    await start({ factory: { record: null } })
    Object.assign(LIST.codex, { byChoice: false })
    await start({ agent: 'codex', ...(router && { pick: { agent: 'codex' } }) })
    assert.deepEqual(asked, [])
  })
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`${how}: work that waits when its agent closes stays in line with that agent, says why, lets other work go first, and begins when the agent opens`, async t => {
    const { start, claim, finish, mine, named, shut, open, run, settled } = await door(t, router)
    const { id } = await start(named('codex'))
    shut()
    const other = await start(named('claude'))
    const [first, ...more] = await claim(mine)
    assert.deepEqual([first?.id, more], [other.id, []])
    await finish(mine, other.id, first!.leaseToken)
    await settled()
    assert.deepEqual(await claim(mine), [])
    const { state, agent, queuedCause, queuedReason } = await run(id)
    assert.deepEqual({ state, agent, queuedCause, queuedReason }, waitsClosed('send this again with another agent'))
    open(() => true)
    assert.deepEqual((await claim(mine)).map(spec => [spec.id, spec.agent]), [[id, 'codex']])
    assert.equal((await run(id)).queuedReason, null)
  })

  test(`${how}: a build that waits when its agent closes is not handed out, says why, and begins when the agent opens`, async t => {
    const { owner, mine, keyOf, start, claim, shut, open, run, settled } = await door(t, router)
    const { id: signIn, source } = await keyOf(mine, 'codex')
    const { id } = await start({
      startedBy: owner, sessionId: 'wo-1', prompt: 'Build it.', machineId: mine.machineId, agent: 'codex', pick: { source, machine: mine.machineId, model: null, chosen: true },
      work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: signIn, proxy: null } as WorkSpec,
    })
    shut()
    assert.deepEqual(await claim(mine), [])
    await settled()
    assert.deepEqual(await claim(mine), [])
    const { state, agent, queuedCause, queuedReason } = await run(id)
    assert.deepEqual({ state, agent, queuedCause, queuedReason }, waitsClosed('stop this work, choose another agent, then start it again'))
    open(() => true)
    await settled()
    assert.deepEqual((await claim(mine)).map(spec => [spec.id, spec.agent]), [[id, 'codex']])
  })

  test(`${how}: work that a computer was given but never took goes back in line when its agent closes`, async t => {
    const { start, claim, mine, named, shut, run, platform } = await door(t, router)
    const { id } = await start(named('codex'))
    assert.deepEqual((await claim(mine)).map(spec => spec.id), [id])
    shut()
    platform.clock.advance(60_000)
    assert.deepEqual(await claim(mine), [])
    const { state, agent } = await run(id)
    assert.deepEqual([state, agent], ['queued', 'codex'])
  })
}

test('a conversation with an agent that is closed now goes on only with another agent', async t => {
  const { done, start, shut, named, agents } = await door(t, true)
  await done({ sessionId: 'ses-talk', ...named('codex') })
  shut()
  await assert.rejects(start({ sessionId: 'ses-talk' }), closed)
  await start({ sessionId: 'ses-talk', ...named('claude') })
  assert.deepEqual(await agents(), ['codex', 'claude'])
})

test('work that waits does not move to an agent that is closed', async t => {
  const { start, shut, run, runs, owner } = await door(t, true)
  const { id } = await start({ pick: { agent: 'claude' } })
  shut()
  for (const ifWaiting of [false, true]) await assert.rejects(runs.rerun(owner, id, { startedBy: owner, pick: clicked('codex'), ifWaiting }), closed)
  assert.equal((await run(id)).agent, 'claude')
})

test('work that waits for a closed agent and is sent again with another agent is the same work, so nothing is left to begin later', async t => {
  const { start, claim, mine, named, shut, open, runs, owner, agents, settled } = await door(t, true)
  const { id } = await start(named('codex'))
  shut()
  await settled()
  assert.equal((await runs.rerun(owner, id, { startedBy: owner, pick: clicked('claude'), ifWaiting: true })).id, id)
  open(() => true)
  assert.deepEqual((await claim(mine)).map(spec => [spec.id, spec.agent]), [[id, 'claude']])
  assert.deepEqual(await agents(), ['claude'])
})

test('the page hears that an agent is closed before anything is sent, also for a computer that no longer shows it', async t => {
  const { request, person, mine, poll, set, shut } = await door(t, true)
  t.mock.property(LIST.codex.can, 'factoryChat', true)
  const resolve = async (body: object) => (await (await request('POST', '/api/runs/resolve', { headers: person.headers, body })).json()) as SourceAnswer
  await set({ agent: 'codex' })
  shut()
  const refused = { reason: 'agent_not_open', text: SAYS, machine: null, account: null }
  for (const kind of ['chat', 'build']) assert.deepEqual(await resolve({ kind, repository: REPO, pick: clicked('codex') }), { chosen: null, waiting: null, refused }, kind)
  await poll(mine, [account('claude', MARK)], [], [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }])
  for (const kind of ['chat', 'build']) assert.deepEqual(await resolve({ kind, repository: REPO, pick: clicked('codex') }), { chosen: null, waiting: null, refused }, kind)
  for (const kind of ['chat', 'document', 'factory_chat', 'build']) assert.deepEqual(await resolve({ kind, repository: REPO }), { chosen: null, waiting: null, refused }, kind)
  assert.equal((await resolve({ kind: 'chat', pick: { agent: 'claude' } })).chosen?.agent, 'claude')
})

for (const router of [true, false]) test(`a build does not start with an agent that is closed, ${router ? 'with the rule on' : 'with ROUTER=off'}`, async t => {
  const { platform, runs, owner, mine, keyOf, start, shut, agents } = await door(t, router)
  const { id, source } = await keyOf(mine, 'codex')
  const pick: SourcePick = { source, machine: mine.machineId, model: null, chosen: true }
  shut()
  const held = await platform.db.tx(async tx => (await runs.holdBuilds(tx, owner, owner, ['wo-1'], async () => [{ sessionId: 'wo-1', repository: REPO, pick }])).resolve({ sessionId: 'wo-1', repository: REPO, pick }))
  assert.equal(held.refused?.reason, 'agent_not_open')
  await assert.rejects(start({
    startedBy: owner, sessionId: 'wo-1', prompt: 'Build it.', machineId: mine.machineId, agent: 'codex', pick: router ? pick : null,
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null } as WorkSpec,
  }), closed)
  assert.deepEqual(await agents(), [])
})

test('open is asked for the person who starts the work, in the workspace where it starts, and only for an agent that has to be chosen', async t => {
  const { platform } = await door(t, true)
  const [workspace, person] = [newAccount(), newAccount()]
  const readers: unknown[] = []
  const who = { accountId: workspace, person, door: { openAgents: async (reader: unknown) => (readers.push(reader), () => false), agentClosed: () => ({ reason: 'agent_not_open' as const, text: SAYS }) } }
  assert.deepEqual([await closedTo(platform.db, who, 'claude'), await closedTo(platform.db, who, null), readers], [null, null, []])
  assert.deepEqual(await closedTo(platform.db, who, 'codex'), { reason: 'agent_not_open', text: SAYS })
  assert.deepEqual(readers, [{ workspace, person }])
})

test('work that waits is asked about once for each person who started it, and not when no agent runs in it', async t => {
  const { platform } = await door(t, true)
  const [workspace, shutOut, letIn] = [newAccount(), newAccount(), newAccount()]
  const readers: unknown[] = []
  const asks = { openAgents: async (reader: { person: string }) => (readers.push(reader), () => reader.person === letIn), agentClosed: () => ({ reason: 'agent_not_open' as const, text: SAYS }) }
  const row = (id: string, person: typeof workspace, agent = 'codex', kind: 'chat' | 'build' | 'delivery' | 'checks' = 'chat') => ({ id, agent, started_by: person, kind })
  const rows = [row('a', shutOut), row('b', letIn), row('c', shutOut, 'codex', 'build'), row('d', shutOut, 'claude'), row('e', shutOut, 'codex', 'delivery'), row('f', shutOut, 'codex', 'checks')]
  assert.deepEqual([...await closedAmong(platform.db, workspace, asks, rows)], ['a', 'c'])
  assert.deepEqual(readers, [{ workspace, person: shutOut }, { workspace, person: letIn }])
})
