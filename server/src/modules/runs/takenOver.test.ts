import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentId, SourceAnswer, SourcePick, WorkSpec } from '../../../../shared/index.ts'
import { AGENTS as LIST } from '../../platform/agents/agentList.ts'
import { HttpError, type AccountId } from '../../platform/index.ts'
import type { StartInput } from './index.ts'
import { account, bench, MARK, OTHER, REPO } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

const BOTH = [account('claude', MARK), account('codex', null)]
const ONE_CODEX = [account('claude', MARK), account('codex', OTHER)]
const clicked = (agent: AgentId): SourcePick => ({ agent, chosen: true }) as SourcePick

const picks = (agent: AgentId, taken = false): Partial<StartInput> => ({ agent, pick: taken ? { agent } : clicked(agent) })

const asks = (error: unknown): boolean => {
  assert.ok(error instanceof HttpError)
  assert.deepEqual([error.status, error.code], [409, 'agent_not_chosen'])
  assert.match(error.message, /Codex/)
  return true
}

function codexByChoice(t: TestContext) {
  t.after(() => Object.assign(LIST.codex, { byChoice: false }))
  Object.assign(LIST.codex, { byChoice: true })
}

async function people(router: boolean, accounts = BOTH) {
  const s = await bench({ router })
  const owner = s.person.accountId
  const colleague = newAccount()
  const [mine, theirs] = [await s.computer('Mine', accounts), await s.computer('Theirs', accounts, undefined, colleague)]
  const agents = async () => (await s.platform.db.query<{ agent: string }>('select agent from runs_runs order by n')).rows.map(({ agent }) => agent)
  const by = (person: AccountId, more: Partial<StartInput> = {}) => s.start({ startedBy: person, ...more })
  return { s, owner, colleague, mine, theirs, agents, by }
}

for (const router of [true, false]) {
  const how = router ? 'with the rule on' : 'with ROUTER=off'

  test(`${how}: a model somebody else kept on an issue asks a person who never chose that agent, and nothing starts`, async t => {
    codexByChoice(t)
    const { by, colleague, agents, s, theirs } = await people(router)
    await assert.rejects(by(colleague, picks('codex', true)), asks)
    assert.deepEqual([await agents(), await s.claim(theirs)], [[], []])
  })

  test(`${how}: a message in a colleague’s conversation asks a person who never chose the agent it ran with`, async t => {
    codexByChoice(t)
    const { s, by, owner, colleague, mine, agents } = await people(router, ONE_CODEX)
    const first = await by(owner, { sessionId: 'ses-shared', ...picks('codex') })
    const [spec] = await s.claim(mine)
    assert.equal(spec?.agent, 'codex')
    await s.finish(mine, first.id, spec!.leaseToken, { type: 'done', text: 'Done.', files: [] })
    if (router) await assert.rejects(by(colleague, { sessionId: 'ses-shared' }), asks)
    else await by(colleague, { sessionId: 'ses-shared' })
    assert.deepEqual(await agents(), router ? ['codex'] : ['codex', 'claude'])
  })

  test(`${how}: the default agent of one person is not the choice of a colleague`, async t => {
    codexByChoice(t)
    const { s, by, owner, colleague, agents } = await people(router)
    await s.set({ agent: 'codex' })
    await assert.rejects(by(colleague), asks)
    assert.equal((await by(owner)).agent, 'codex')
    assert.deepEqual(await agents(), ['codex'])
  })

  test(`${how}: a person who chose the agent by hand gets it, and from then on a kept model counts for them`, async t => {
    codexByChoice(t)
    const { by, colleague, agents } = await people(router)
    await by(colleague, picks('codex'))
    await by(colleague, picks('codex', true))
    assert.deepEqual(await agents(), ['codex', 'codex'])
  })

  test(`${how}: a kept model counts for a person whose default agent or saved setting names the agent`, async t => {
    codexByChoice(t)
    const { s, by, owner, agents } = await people(router)
    await s.set({ agent: 'codex' })
    await by(owner, picks('codex', true))
    await s.set({ agent: 'claude', routes: { document: { agent: 'codex', source: null, model: null } } })
    await by(owner, picks('codex', true))
    assert.deepEqual(await agents(), ['codex', 'codex'])
  })

  test(`${how}: for an agent that nobody has to choose first a kept model counts for everybody`, async () => {
    const { by, colleague, agents } = await people(router)
    for (const agent of ['codex', 'claude'] as const) await by(colleague, picks(agent, true))
    assert.deepEqual(await agents(), ['codex', 'claude'])
  })
}

test('the target of the last build asks a person who never chose its agent: the page hears it, and a build does not start', async t => {
  codexByChoice(t)
  const { s, mine, owner, agents } = await people(true)
  const { id, source } = await s.keyOf(mine, 'codex')
  const pick = (taken: boolean) => ({ source, machine: mine.machineId, model: null, ...(!taken && { chosen: true }) }) as SourcePick
  const build = (n: number, taken: boolean) => s.start({
    startedBy: owner, sessionId: `wo-${n}`, prompt: 'Build it.', machineId: mine.machineId, pick: pick(taken),
    work: { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: id, proxy: null } as WorkSpec,
  })
  const preview = async () => (await (await s.request('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'build', repository: REPO, pick: pick(true) } })).json()) as SourceAnswer
  const before = await preview()
  assert.deepEqual([before.chosen, before.refused?.reason], [null, 'agent_not_chosen'])
  assert.match(before.refused?.text ?? '', /Codex/)
  await assert.rejects(build(1, true), asks)
  assert.deepEqual(await agents(), [])
  assert.equal((await build(2, false)).agent, 'codex')
  assert.equal((await preview()).chosen?.agent, 'codex')
  assert.equal((await build(3, true)).agent, 'codex')
})

const fromPage = (s: Awaited<ReturnType<typeof people>>['s'], pick: SourcePick) => s.post('/api/runs', { sessionId: `ses-page-${pick.agent}`, message: 'Do it', pick })

test('a page that marks nothing starts Claude Code and Codex as before', async () => {
  const { s, agents } = await people(true)
  for (const agent of ['claude', 'codex'] as const) assert.equal((await fromPage(s, { agent })).status, 200)
  assert.deepEqual(await agents(), ['claude', 'codex'])
})

test('a page that marks nothing is asked first for an agent that has to be chosen, until it is the person’s default', async t => {
  codexByChoice(t)
  const { s, agents } = await people(true)
  assert.equal((await fromPage(s, { agent: 'claude' })).status, 200)
  const { status, body } = await fromPage(s, { agent: 'codex' })
  assert.deepEqual([status, body.error?.code, await agents()], [409, 'agent_not_chosen', ['claude']])
  await s.set({ agent: 'codex' })
  assert.equal((await fromPage(s, { agent: 'codex' })).status, 200)
  assert.deepEqual(await agents(), ['claude', 'codex'])
})

test('with ROUTER=off: an agent that a person names in the request counts as chosen now', async t => {
  codexByChoice(t)
  const { by, colleague, agents } = await people(false)
  await by(colleague, { agent: 'codex' })
  assert.deepEqual(await agents(), ['codex'])
})

test('a click on the page starts an agent that has to be chosen', async t => {
  codexByChoice(t)
  const { s, agents } = await people(true)
  const { status, body } = await fromPage(s, clicked('codex'))
  assert.deepEqual([status, body.run?.agent], [200, 'codex'])
  assert.deepEqual(await agents(), ['codex'])
})

for (const ifWaiting of [false, true]) {
  const how = ifWaiting ? 'only while it waits' : 'at any time'

  async function waits(t: TestContext) {
    codexByChoice(t)
    const { s, mine } = await people(true)
    const { id } = await s.start({ pick: { agent: 'claude' } })
    const stored = async () => (await s.platform.db.query('select agent, model, prompt, state, source, source_reason, bound, machine_id, queued_cause, n, rev from runs_runs where id = $1', [id])).rows[0]
    const move = (pick: SourcePick) => s.post(`/api/runs/${id}/rerun`, { pick, ...(ifWaiting && { ifWaiting }) })
    return { s, mine, stored, move }
  }

  test(`waiting work, moved ${how}: a pick nobody marks as chosen now asks first, and the work keeps its agent, its prompt and its place in line`, async t => {
    const { s, mine, stored, move } = await waits(t)
    const [before, { source }] = [await stored(), await s.keyOf(mine, 'codex')]
    for (const pick of [{ agent: 'codex' }, { source }] satisfies SourcePick[]) {
      const { status, body } = await move(pick)
      assert.deepEqual([status, body.error?.code], [409, 'agent_not_chosen'], JSON.stringify(pick))
      assert.deepEqual(await stored(), before)
    }
    await s.set({ agent: 'codex' })
    assert.equal((await move({ agent: 'codex' })).status, 200)
  })

  test(`waiting work, moved ${how}: a click moves it to an agent that has to be chosen`, async t => {
    const { s, mine, move } = await waits(t)
    const { status, body } = await move(clicked('codex'))
    assert.deepEqual([status, body.run?.agent], [200, 'codex'])
    assert.deepEqual((await s.claim(mine)).map(run => [run.id, run.agent]), [[body.run.id, 'codex']])
  })
}
