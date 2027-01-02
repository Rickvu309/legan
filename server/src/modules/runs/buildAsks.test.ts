import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId, SourcePick, WorkSpec } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { HttpError, type AccountId } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
import { account, bench, joinedFactory, MARK, putWorkOrders, REPO, type Paired } from './testing/router.ts'

const BOTH = [account('claude', MARK), account('codex', null)]
const ASKS = [409, 'agent_not_chosen', 'Codex works only for people who chose it themselves. Choose Codex to use it here, or choose another agent.']
const CLOSED = [409, 'agent_not_open', 'Codex isn’t open to you yet. Choose another agent.']
const COMMIT = 'b'.repeat(40)
const SETTINGS = { claude: { agent: 'claude' }, default: { agent: 'codex' }, build: { agent: 'claude', routes: { build: { agent: 'codex', source: null, model: null } } } }

type Asked = { by?: AccountId; on?: Paired; clicked?: boolean; pick?: SourcePick | null; more?: Partial<StartInput> }

function byChoice(t: TestContext, can = {}) {
  const before = LIST.codex.can
  t.after(() => Object.assign(LIST.codex, { byChoice: false, can: before }))
  Object.assign(LIST.codex, { byChoice: true, can: { ...before, ...can } })
}

async function world(router: boolean) {
  const s = await bench({ router })
  const owner = s.person.accountId
  const colleague = await joinedFactory(s)
  const [mine, theirs] = [await s.computer('Mine', BOTH), await s.computer('Theirs', BOTH, undefined, colleague)]
  let n = 0
  const place = async (agent: AgentId, on: Paired) => {
    const found = (await s.machines.signIns(s.platform.db, owner)).find(one => one.machine === on.machineId && one.agent === agent)
    assert.ok(found)
    return { account: found.id, pick: { source: `${found.id}/1`, machine: on.machineId, model: null } }
  }
  const agentWork = (action: 'build' | 'test') => async (agent: AgentId, { by = owner, on = by === owner ? mine : theirs, clicked = false, pick, more }: Asked = {}) => {
    const at = await place(agent, on)
    const of = { order: `wor_${++n}`, key: `WO-${n}`, attempt: 1, repository: REPO, account: at.account, proxy: null }
    return s.start({
      startedBy: by, projectId: 'portal', sessionId: `${action}-${n}`, prompt: 'Do it.', agent, machineId: on.machineId as NonNullable<StartInput['machineId']>, pick: pick === undefined ? { ...at.pick, ...(clicked && { chosen: true }) } : pick,
      work: (action === 'build' ? { action, ...of, title: 'Add it', branch: `legan/wo-${n}`, from: null } : { action, ...of, testRun: `run-${n}`, commit: COMMIT, cases: ['case-1'] }) as WorkSpec, ...more,
    })
  }
  const plainWork = (work: object, by = owner, agent: AgentId = 'codex') =>
    s.start({ startedBy: by, projectId: 'portal', sessionId: `plain-${++n}`, agent, machineId: (by === owner ? mine : theirs).machineId as NonNullable<StartInput['machineId']>, work: work as WorkSpec })
  const agents = async () => (await s.platform.db.query<{ agent: string }>('select agent from runs_runs order by n')).rows.map(({ agent }) => agent)
  return { s, owner, colleague, mine, theirs, build: agentWork('build'), agentTest: agentWork('test'), plainWork, agents }
}

async function saidBy(work: Promise<{ agent: string }>): Promise<unknown> {
  try {
    return (await work).agent
  } catch (error) {
    assert.ok(error instanceof HttpError, String(error))
    return [error.status, error.code, error.message]
  }
}

async function settingsRead(s: Awaited<ReturnType<typeof world>>['s'], work: () => Promise<unknown>): Promise<number> {
  const { tx } = s.platform.db
  let reads = 0
  s.platform.db.tx = run => tx.call(s.platform.db, inner => run({
    ...inner,
    query: (sql, params) => {
      if (JSON.stringify(params ?? []).includes('"settings"')) reads++
      return inner.query(sql, params)
    },
  })) as ReturnType<typeof run>
  try {
    await work()
  } finally {
    s.platform.db.tx = tx
  }
  return reads
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`${how}: a build with an agent its person never chose is refused with the same words, and nothing starts`, async t => {
    byChoice(t)
    const { build, colleague, agents } = await world(router)
    assert.deepEqual([await saidBy(build('codex')), await saidBy(build('codex', { by: colleague })), await agents()], [ASKS, ASKS, []])
  })

  test(`${how}: a build starts with an agent its person chose at the button, and the next one no longer asks`, async t => {
    byChoice(t)
    const { build, colleague } = await world(router)
    assert.equal(await saidBy(build('codex', { clicked: true })), 'codex')
    assert.deepEqual([await saidBy(build('codex')), await saidBy(build('codex', { by: colleague }))], ['codex', ASKS])
  })

  for (const saved of ['default', 'build'] as const) test(`${how}: a build starts with the agent the owner saved as ${saved === 'default' ? 'the default' : 'the one for builds'}, and a colleague is still asked`, async t => {
    byChoice(t)
    const { s, build, colleague, agents } = await world(router)
    await s.set(SETTINGS[saved])
    assert.deepEqual([await saidBy(build('codex', { by: colleague })), await saidBy(build('codex')), await agents()], [ASKS, 'codex', ['codex']])
  })

  test(`${how}: the answer to the question of a build goes on with its agent and asks for no choice`, async t => {
    byChoice(t)
    const { s, build, mine, owner } = await world(router)
    const asked = await build('codex', { clicked: true })
    const [spec] = await s.claim(mine)
    assert.ok(spec)
    await s.finish(mine, asked.id, spec.leaseToken, { type: 'question', text: 'Which time zone?' })
    assert.equal((await s.run(asked.id)).state, 'waiting_input')
    assert.equal(await saidBy(s.runs.answer(owner, asked.id, { startedBy: owner, text: 'UTC.', requestId: 'answer-1' })), 'codex')
  })

  test(`${how}: an agent that isn’t open is said before an agent that nobody chose`, async t => {
    byChoice(t)
    const { s, build, agents } = await world(router)
    s.platform.config.openAgents = async () => agent => agent !== 'codex'
    assert.deepEqual([await saidBy(build('codex')), await saidBy(build('codex', { clicked: true })), await agents()], [CLOSED, CLOSED, []])
  })

  test(`${how}: a delivery, the checks and a comparison of a build ask nobody whether they chose its agent`, async t => {
    byChoice(t)
    const { s, plainWork, owner, colleague } = await world(router)
    const of = { order: 'wor_1', key: 'WO-1', attempt: 1, repository: REPO }
    await putWorkOrders(s, 'portal', [of.order])
    const none = { order: null, key: null, attempt: null, repository: REPO }
    const works = {
      delivery: { action: 'deliver', ...of, branch: 'legan/wo-1', base: 'a'.repeat(40), head: COMMIT, title: 'Add it', body: '', pullRequest: null },
      checks: { action: 'checks', ...none, commit: null, install: true, online: true },
      comparison: { action: 'compare', ...none, results: [{ order: 'wor_1', key: 'WO-1', attempt: 1, commit: COMMIT }], quiet: true },
    }
    for (const [name, work] of Object.entries(works)) for (const by of [colleague, owner]) assert.equal(await saidBy(plainWork(work, by)), 'codex', name)
  })

  test(`${how}: an agent test asks whether its person chose the agent, as before`, async t => {
    byChoice(t, { agentTests: true })
    const { agentTest } = await world(router)
    assert.deepEqual([await saidBy(agentTest('codex')), await saidBy(agentTest('codex', { clicked: true })), await saidBy(agentTest('codex'))], [ASKS, 'codex', 'codex'])
  })

  test(`${how}: a build with Claude Code or Codex starts for everybody, with or without a click`, async () => {
    const { build, owner, colleague } = await world(router)
    for (const agent of ['claude', 'codex'] as const) for (const by of [owner, colleague]) for (const clicked of [false, true]) assert.equal(await saidBy(build(agent, { by, clicked })), agent)
  })
}

test('with ROUTER=off: a build with an agent that nobody has to choose reads no settings', async () => {
  const { s, build } = await world(false)
  for (const agent of ['claude', 'codex'] as const) assert.equal(await settingsRead(s, () => build(agent)), 0, agent)
})

test('with ROUTER=off: a build reads the settings for an agent that has to be chosen', async t => {
  byChoice(t)
  const { s, build } = await world(false)
  await s.set(SETTINGS.default)
  assert.ok(await settingsRead(s, () => build('codex')) > 0)
})

test('with ROUTER=off: a build that names no account asks too, unless its person saved the agent', async t => {
  byChoice(t)
  const { s, build } = await world(false)
  assert.deepEqual(await saidBy(build('codex', { pick: null })), ASKS)
  await s.set(SETTINGS.default)
  assert.equal(await saidBy(build('codex', { pick: null })), 'codex')
})
