import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { ListedAgent, SourceAnswer, WorkAttempt } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { RunId } from '../../platform/index.ts'
import { sessionOfOrder } from './attempts.ts'
import { evidence, REPO } from './testing/builds.ts'
import { pullRequest } from './testing/deliveries.ts'
import { setupPresses } from './testing/presses.ts'

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet' }
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }
const SIGN_INS = [
  { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null },
  { agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'c•••@e•••.com', fingerprint: 'c'.repeat(64), expiresAt: null },
]

const both = (problem: string) => ({ agents: [{ ...CLAUDE, problem }, { ...CODEX, problem }] })

const TARGETS = ['claude', 'codex'] as const
const PROMPT = '32571ba61bfb554fa9e5096b686e4c5fc2026e97abd5c709b7e4e7fbbccc5509'

type Said = { status: number; body: { error?: { code: string; message: string }; attempt?: WorkAttempt } }

function changesCodex(t: TestContext, can: Partial<ListedAgent['can']>, more: Partial<ListedAgent> = {}) {
  const { can: before, ...rest } = AGENTS.codex
  const abilities = { ...before }
  t.after(() => {
    Object.assign(AGENTS.codex, rest)
    Object.assign(before, abilities)
  })
  Object.assign(AGENTS.codex, more)
  Object.assign(before, can)
}

const NOT_FOR_BUILDS = { code: 'agent_not_for_builds', message: 'Legan can’t build with Codex yet. Choose an account of another agent.' }

async function setupAgents() {
  const s = await setupPresses()
  const beat = (more: Record<string, unknown> = {}) => s.desk.claim([], { agents: [CLAUDE, CODEX], accounts: SIGN_INS, ...more })
  await beat()
  const shown = (await s.records.snapshot(s.person.accountId)).records.find(r => r.collection === 'agentAccounts' && r.data?.['agent'] === 'codex')
  const [, signIn] = SIGN_INS
  const made = await s.call<{ account: { id: string } }>(s.person, 'POST', `/machines/${s.desk.machineId}/accounts`, { agent: 'codex', method: signIn!.method, label: signIn!.label, person: shown?.data?.['person'] ?? null })
  assert.equal(made.status, 200)
  const accounts = { claude: s.desk.account, codex: made.body.account.id }
  const build = async (pick: unknown, order?: string) => {
    const id = order ?? await s.add()
    return { id, ...await s.post<Said['body']>(`/factory/work-orders/${id}/attempts`, { pick }) }
  }
  const chosen = (agent: keyof typeof accounts) => ({ source: `${accounts[agent]}/1`, machine: s.desk.machineId, model: null })
  const fails = async (ending: Record<string, unknown>): Promise<WorkAttempt> => {
    const { id } = await build(chosen('claude'))
    const [run] = await beat()
    assert.ok(run)
    assert.equal(await s.desk.report(run, [{ seq: 1, type: 'failed', ...ending }]), 200)
    const attempt = await s.attemptOf(id)
    assert.equal(attempt?.state, 'failed')
    return attempt
  }
  const reasonOf = async (run: string | undefined) => {
    for (let i = 0; i < 5; i++) await s.settle(s.runs.sweep())
    return (await s.runs.get(s.person.accountId, run as RunId))?.queuedReason
  }
  return { ...s, beat, accounts, build, chosen, fails, reasonOf }
}

test('a build with Claude Code or Codex answers with the same words in every state of its computer', async () => {
  const s = await setupAgents()
  const states: [Record<string, unknown>, claude: string, codex: string][] = [
    [both('outdated'), 'agent_outdated: Claude Code on Desk is too old to build. Update it there.', 'agent_outdated: Codex on Desk is too old to build. Update it there.'],
    [both('signed_out'), 'account_signed_out: Claude Code is signed out on Desk. Run ~/.legan/bin/legan account login claude there.', 'account_signed_out: Codex is signed out on Desk. Run ~/.legan/bin/legan account login codex there.'],
    [both('missing'), 'agent_missing: Claude Code isn’t installed on Desk. Install it there.', 'agent_missing: Codex isn’t installed on Desk. Install it there.'],
    [{ agents: [] }, 'agent_missing: Claude Code isn’t installed on Desk. Install it there.', 'agent_missing: Codex isn’t installed on Desk. Install it there.'],
    [{ commands: false }, 'claude: queued', 'sandbox_unavailable: Desk can’t start its sandbox, so builds can’t use its Codex account.'],
  ]
  for (const [more, ...expected] of states) {
    await s.beat(more)
    const said: string[] = []
    for (const agent of TARGETS) {
      const { body: { error, attempt } } = await s.build(s.chosen(agent))
      said.push(error ? `${error.code}: ${error.message}` : `${attempt?.target.agent}: ${attempt?.state}`)
    }
    assert.deepEqual(said, expected)
  }
})

test('a build with Claude Code or Codex goes out with the same prompt and the same work', async () => {
  const s = await setupAgents()
  for (const agent of TARGETS) {
    const { id, body: { attempt } } = await s.build(s.chosen(agent))
    const [run] = await s.beat()
    assert.ok(run && attempt && run.work?.action === 'build')
    const { key, branch, proxy, ...work } = run.work
    assert.deepEqual([run.agent, run.model, work], [agent, null, { action: 'build', order: id, attempt: 1, title: 'Another job', repository: REPO, from: null, account: s.accounts[agent] }])
    assert.ok(proxy)
    assert.match(branch ?? '', new RegExp(`^legan/${key.toLowerCase()}-attempt-1-[0-9a-f]{6}$`))
    assert.equal(createHash('sha256').update(run.prompt.replaceAll(key, 'WO')).digest('hex'), PROMPT)
    assert.equal(await s.done(run), 200)
    assert.equal((await s.attemptOf(id))?.state, 'done')
  }
})

test('a failed build keeps the reason and the sentence of its computer, also for a reason nobody knows', async () => {
  const s = await setupAgents()
  for (const reason of ['model', 'conversation_too_long', 'source_unreachable', 'something_new']) {
    const { error, reason: kept } = await s.fails({ reason, error: 'The computer’s own sentence.' })
    assert.deepEqual([kept, error], [reason, 'The computer’s own sentence.'])
  }
  assert.deepEqual(await s.fails({ reason: 'something_new' }).then(({ reason, error }) => [reason, error]), ['something_new', 'The run failed.'])
})

test('a build that failed without a sentence says what to do for a reason Legan knows', async () => {
  const s = await setupAgents()
  const said = []
  for (const reason of ['model', 'conversation_too_long', 'source_unreachable']) said.push((await s.fails({ reason })).error)
  assert.deepEqual(said, [
    'The chosen model can’t be used with this account. Choose another model, then build again.',
    'This work is too long for the model. Split the work order into smaller ones, then build those.',
    'The computer couldn’t reach the AI service. Check that it’s connected to the internet, then build again. If it is, wait a few minutes first.',
  ])
})

test('an agent that can’t build is refused by its name, and no other agent or account takes the work', async t => {
  const s = await setupAgents()
  changesCodex(t, { builds: false })
  const id = await s.add()
  const refuses = async (state: Record<string, unknown>, pick?: unknown) => {
    await s.beat(state)
    const { body: { refused } } = await s.post<SourceAnswer>('/runs/resolve', { kind: 'build', pick, repository: REPO, sessionId: sessionOfOrder(id) })
    assert.deepEqual([refused?.reason, refused?.text], [NOT_FOR_BUILDS.code, NOT_FOR_BUILDS.message])
    const { status, body } = await s.build(pick, id)
    assert.deepEqual([status, body.error], [409, NOT_FOR_BUILDS])
    const { body: { press } } = await s.pressAll([id], { pick })
    assert.deepEqual([press.started, press.waiting, press.refused], [[], [], [{ order: id, reason: NOT_FOR_BUILDS.code, text: NOT_FOR_BUILDS.message }]])
  }
  const signedOut = { agents: [CLAUDE, { ...CODEX, problem: 'signed_out' }] }
  for (const state of [{}, signedOut, { agents: [CLAUDE] }]) for (const pick of [s.chosen('codex'), { agent: 'codex' }]) await refuses(state, pick)
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'default', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'codex', models: {} } }])
  for (const state of [{}, signedOut, { agents: [CLAUDE] }]) await refuses(state)
  assert.deepEqual(await s.beat(), [])
  assert.equal(await s.attemptOf(id), undefined)
})

test('an account that is never lent takes no build of another computer, whichever way it is sent', async t => {
  const s = await setupAgents()
  const laptop = await s.computer(s.person, 'Laptop')
  await s.beat({ proxy: { address: '100.64.0.9:47810', name: null } })
  const pick = { ...s.chosen('codex'), machine: laptop.machineId }
  assert.equal((await s.build(pick)).status, 200)
  changesCodex(t, { lending: false })
  const id = await s.add()
  const expected = { code: 'account_not_lent', message: 'Legan can’t lend a Codex account yet, so only builds on Desk can use this account. Build there, or choose another account.' }
  const { body: { refused } } = await s.post<SourceAnswer>('/runs/resolve', { kind: 'build', pick, repository: REPO, sessionId: sessionOfOrder(id) })
  assert.deepEqual([refused?.reason, refused?.text], [expected.code, expected.message])
  assert.deepEqual((await s.build(pick, id)).body.error, expected)
  assert.deepEqual((await s.pressAll([id], { pick })).body.press.refused, [{ order: id, reason: expected.code, text: expected.message }])
  const work = { action: 'build' as const, order: id, key: 'WO-9', attempt: 1, title: 'x', repository: REPO, from: null, account: s.accounts.codex, proxy: null }
  await assert.rejects(s.runs.start(s.person.accountId, { startedBy: s.person.accountId, sessionId: sessionOfOrder(id), requestId: 'sent', message: 'Attempt 1', machineId: laptop.machineId, pick, work }), { code: expected.code, message: expected.message })
  assert.equal((await s.build(s.chosen('codex'), id)).status, 200)
})

test('a work order that has to wait for another doesn’t join the line with an agent that can’t build', async t => {
  const s = await setupAgents()
  changesCodex(t, { builds: false })
  const id = await s.add([await s.add()])
  const { body: { press } } = await s.pressAll([id], { pick: { agent: 'codex' } })
  assert.deepEqual([press.started, press.waiting, press.refused.map(one => one.reason)], [[], [], [NOT_FOR_BUILDS.code]])
})

test('a work order that has to wait for another doesn’t join the line with an account that is never lent', async t => {
  const s = await setupAgents()
  const laptop = await s.computer(s.person, 'Laptop')
  await s.beat({ proxy: { address: '100.64.0.9:47810', name: null } })
  const pick = { ...s.chosen('codex'), machine: laptop.machineId }
  const lent = await s.add([await s.add()])
  assert.deepEqual((await s.pressAll([lent], { pick })).body.press.waiting, [lent])
  changesCodex(t, { lending: false })
  const id = await s.add([await s.add()])
  const { body: { press } } = await s.pressAll([id], { pick })
  assert.deepEqual([press.started, press.waiting, press.refused], [[], [], [{ order: id, reason: 'account_not_lent', text: 'Legan can’t lend a Codex account yet, so only builds on Desk can use this account. Build there, or choose another account.' }]])
})

test('a work order in line keeps its place and says why when its agent can’t build any more', async t => {
  const s = await setupAgents()
  const id = await s.add([s.id])
  assert.deepEqual((await s.pressAll([id], { pick: s.chosen('codex') })).body.press.waiting, [id])
  const delivery = await s.open()
  changesCodex(t, { builds: false })
  await s.see(delivery, 'merged')
  assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', { kind: 'refused', reason: NOT_FOR_BUILDS.code, text: NOT_FOR_BUILDS.message }])
  assert.equal(await s.attemptOf(id), undefined)
})

test('the checks of a finished build are run again without the agent that built it', async () => {
  const s = await setupAgents()
  const { id, body: { attempt } } = await s.build(s.chosen('codex'))
  const [run] = await s.beat()
  assert.ok(run)
  assert.deepEqual([run.agent, attempt?.target.agent], ['codex', 'codex'])
  const at = evidence({ branch: run.work?.action === 'build' && run.work.branch ? run.work.branch : '' })
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', evidence: { ...at, checks: at.checks.map(check => ({ ...check, online: true })) } }]), 200)
  assert.equal((await s.attemptOf(id))?.state, 'done')
  await s.beat({ agents: [CLAUDE] })
  assert.equal((await s.post(`/factory/attempts/${id}:1/checks`)).status, 200)
  const [again] = await s.beat({ agents: [CLAUDE] })
  assert.equal(again?.work?.action, 'checks')
})

test('a build waits at the claim for a Legan that can build with its agent, and no other build does', async t => {
  const s = await setupAgents()
  const { id } = await s.build(s.chosen('codex'))
  changesCodex(t, {}, { buildsFrom: '9.0.1' })
  assert.deepEqual(await s.beat(), [])
  assert.equal((await s.attemptOf(id))?.state, 'queued')
  const refused = await s.build(s.chosen('codex'))
  assert.deepEqual(refused.body.error, { code: 'runner_outdated_for_agent', message: 'Legan on Desk is too old to build with Codex. It updates itself when it is idle, or you can update it there.' })
  assert.equal((await s.build(s.chosen('claude'))).status, 200)
  assert.deepEqual((await s.beat()).map(run => run.agent), ['claude'])
  assert.deepEqual((await s.beat({ version: '9.0.1' })).map(run => run.agent), ['codex'])
})

test('a queued build waits and says why while its agent can’t build, and goes out once the agent can', async t => {
  const s = await setupAgents()
  const { id, body: { attempt } } = await s.build(s.chosen('codex'))
  assert.equal(await s.reasonOf(attempt?.run), null)
  changesCodex(t, { builds: false })
  assert.equal((await s.build(s.chosen('claude'))).status, 200)
  const [other, ...more] = await s.beat()
  assert.deepEqual([other?.agent, more], ['claude', []])
  assert.equal(await s.done(other!), 200)
  assert.deepEqual(await s.beat(), [])
  assert.equal(await s.reasonOf(attempt?.run), NOT_FOR_BUILDS.message)
  assert.deepEqual(await s.beat(), [])
  assert.deepEqual([(await s.attemptOf(id))?.state, (await s.attemptOf(id))?.target.agent], ['queued', 'codex'])
  AGENTS.codex.can.builds = true
  const [given, ...rest] = await s.beat()
  assert.deepEqual([given?.id, given?.agent, rest], [attempt?.run, 'codex', []])
  assert.equal(await s.done(given!), 200)
  assert.equal((await s.attemptOf(id))?.state, 'done')
})

test('a queued build says that its agent can’t build before it says that Legan is too old', async t => {
  const s = await setupAgents()
  const { body: { attempt } } = await s.build(s.chosen('codex'))
  changesCodex(t, {}, { buildsFrom: '9.0.1' })
  assert.match(await s.reasonOf(attempt?.run) ?? '', /too old to build/)
  AGENTS.codex.can.builds = false
  assert.equal(await s.reasonOf(attempt?.run), NOT_FOR_BUILDS.message)
})

test('a build that its computer never took goes back in line when its agent can’t build any more', async t => {
  const s = await setupAgents()
  const { body: { attempt } } = await s.build(s.chosen('codex'))
  assert.equal((await s.beat()).length, 1)
  changesCodex(t, { builds: false })
  s.platform.clock.advance(60_000)
  assert.deepEqual(await s.beat(), [])
  assert.equal(await s.reasonOf(attempt?.run), NOT_FOR_BUILDS.message)
  assert.equal((await s.runs.get(s.person.accountId, attempt?.run as RunId))?.state, 'queued')
})

test('a build that runs goes on when its agent can’t build any more', async t => {
  const s = await setupAgents()
  const { id } = await s.build(s.chosen('codex'))
  const [run] = await s.beat()
  assert.ok(run)
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'text', text: 'Working.' }]), 200)
  changesCodex(t, { builds: false })
  assert.equal(await s.desk.report(run, [{ seq: 2, type: 'done', text: 'Done.', evidence: evidence({ branch: run.work?.action === 'build' && run.work.branch ? run.work.branch : '' }) }]), 200)
  assert.equal((await s.attemptOf(id))?.state, 'done')
})

test('a queued build whose agent can’t build is stopped, and the work order is built with another agent', async t => {
  const s = await setupAgents()
  const { id, body: { attempt } } = await s.build(s.chosen('codex'))
  changesCodex(t, { builds: false })
  await s.stop(attempt?.run ?? '')
  assert.equal((await s.attemptOf(id))?.state, 'stopped')
  assert.equal((await s.build(s.chosen('claude'), id)).status, 200)
  assert.deepEqual((await s.beat()).map(({ agent }) => agent), ['claude'])
})

test('a page that doesn’t know the agent of a build gets the attempt without it, whichever way it asks', async () => {
  const s = await setupAgents()
  const as = (agents?: string) => ({ ...s.person, headers: { ...s.person.headers, ...(agents && { 'x-legan-agents': agents }) } })
  const id = await s.add()
  const asked = async (method: string, path: string, agents?: string, body?: Record<string, unknown>) => {
    const { status, body: { attempt } } = await s.settle(s.call<Said['body']>(as(agents), method, path, body))
    assert.equal(status, 200)
    assert.ok(attempt)
    const { agent = null, machineName } = attempt.target
    return [agent, 'model' in attempt.target, machineName]
  }
  const everyPage = async (method: string, path: string, body?: Record<string, unknown>) => {
    assert.deepEqual(await asked(method, path, 'claude', body), [null, false, 'Desk'])
    for (const agents of ['claude,codex', undefined]) assert.deepEqual(await asked(method, path, agents, body), ['codex', true, 'Desk'])
  }
  await everyPage('POST', `/factory/work-orders/${id}/attempts`, { requestId: 'page', pick: s.chosen('codex') })
  const [run] = await s.beat()
  assert.ok(run)
  const at = evidence({ branch: run.work?.action === 'build' && run.work.branch ? run.work.branch : '' })
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', evidence: { ...at, checks: at.checks.map(check => ({ ...check, online: true })) } }]), 200)
  await everyPage('GET', `/factory/attempts/${id}:1`)
  await everyPage('POST', `/factory/attempts/${id}:1/checks`, { requestId: 'checks' })
})

test('an agent that isn’t open to the person, or that nobody chose, is refused at once and joins no line', async t => {
  const s = await setupAgents()
  const signedOut = { agents: [CLAUDE, { ...CODEX, problem: 'signed_out' }] }
  let isOpen = false
  changesCodex(t, {}, { byChoice: true })
  s.platform.config.openAgents = async () => agent => agent !== 'codex' || isOpen
  const refuses = async (expected: { code: string; message: string }, pick: Record<string, unknown>) => {
    for (const state of [{}, signedOut]) {
      await s.beat(state)
      for (const blockedBy of [[], [await s.add()]]) {
        const id = await s.add(blockedBy)
        const { body: { press } } = await s.pressAll([id], { pick })
        assert.deepEqual([press.started, press.waiting, press.refused], [[], [], [{ order: id, reason: expected.code, text: expected.message }]])
        if (!blockedBy.length) assert.deepEqual((await s.build(pick, id)).body.error, expected)
        assert.equal(await s.attemptOf(id), undefined)
      }
    }
  }
  await refuses({ code: 'agent_not_open', message: 'Codex isn’t open to you yet. Choose another agent.' }, { ...s.chosen('codex'), chosen: true })
  isOpen = true
  await s.beat()
  const id = await s.add([await s.add()])
  const { body: { press } } = await s.pressAll([id], { pick: s.chosen('codex') })
  assert.deepEqual([press.waiting, press.refused.map(({ reason }) => reason)], [[], ['agent_not_chosen']])
  assert.equal((await s.build(s.chosen('codex'))).body.error?.code, 'agent_not_chosen')
})

test('a work order in line keeps that the person chose its agent, and is built with it at its turn', async t => {
  const s = await setupAgents()
  changesCodex(t, {}, { byChoice: true })
  s.platform.config.openAgents = async () => () => true
  const id = await s.add([s.id])
  assert.deepEqual((await s.pressAll([id], { pick: { ...s.chosen('codex'), chosen: true } })).body.press.waiting, [id])
  assert.equal((await s.post(`/factory/deliveries/${await s.open()}/refresh`)).status, 200)
  const [seen] = await s.beat()
  assert.ok(seen)
  s.platform.clock.advance(1000)
  assert.equal(await s.desk.report(seen, [{ seq: 1, type: 'done', text: 'Seen.', pullRequest: pullRequest({ state: 'merged', seenAt: s.platform.clock.now().toISOString() }) }]), 200)
  assert.deepEqual([await s.why(id), (await s.attemptOf(id))?.target.agent], [null, 'codex'])
})
