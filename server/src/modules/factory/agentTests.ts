import { notFound, recordScope, requireFactory } from './access.ts'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { can, mayPick, nameOf, namesOf } from '../../platform/agents/agentList.ts'
import { HttpError, parseId, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import { howItUpdates, needsCommand } from '../../platform/updates/updates.ts'
import type { AgentId, TestAgentRun, TestCase, TestedText, TestResult, TestRun, WorkAttempt, WorkOrderStage, WorkSpec, WorkTarget } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import { proofOf } from './caseLinks.ts'
import { requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { factIn } from './feedback.ts'
import type { AgentRan } from './results.ts'
import { requireOn } from './switch.ts'
import { BUILD_REMOVED } from './press.ts'
import { testPrompt } from './testPrompt.ts'

const MAX_CASES = 20
const TOO_MANY = `The agent takes at most ${MAX_CASES} test cases at a time. Run it again for this one.`
const LOST = 'Legan lost contact with the computer.'

const askBody = z.object({ requestId, act: z.enum(['start', 'stop']) })

const LIVE: ReadonlySet<RunView['state']> = new Set(['queued', 'running', 'stopping'])
const ACTIVE: ReadonlySet<TestAgentRun['state']> = new Set(['queued', 'planning', 'running', 'stopping'])
const BEING_BUILT: ReadonlySet<WorkOrderStage> = new Set(['queued', 'running', 'needs_input'])

type Job = Pick<RunView, 'id' | 'state' | 'tests' | 'queuedReason' | 'error' | 'createdAt' | 'endedAt' | 'lostAt' | 'stopRequested'>

const resultId = (run: string, testCase: string): string => `tsr-${createHash('sha256').update(JSON.stringify([run, testCase])).digest('hex').slice(0, 24)}`

function stateOf({ state, tests, queuedReason, error, stopRequested }: Job): Pick<TestAgentRun, 'state' | 'reason'> {
  const done = tests?.ran.length ?? 0
  const broke = (reason: string) => ({ state: done ? 'stopped' as const : 'failed' as const, reason })
  switch (state) {
    case 'queued': return { state: 'queued', reason: queuedReason }
    case 'running': return { state: tests ? 'running' : 'planning', reason: null }
    case 'stopping': return { state: 'stopping', reason: null }
    case 'stopped': return { state: 'stopped', reason: error }
    case 'done': return tests && done === tests.plan.length ? { state: 'ended', reason: null } : broke('The computer didn’t send every result. Update Legan on it, then try again.')
    case 'lost': return stopRequested ? { state: 'stopped', reason: null } : broke(LOST)
    case 'failed':
    case 'waiting_input': return broke(error ?? 'The agent stopped before it was done. Try again.')
  }
}

export const agentRunOf = (run: Job, { machineName, cases, note }: Pick<TestAgentRun, 'machineName' | 'cases' | 'note'>): TestAgentRun => {
  return {
    run: run.id, ...stateOf(run), machineName, cases, plan: run.tests?.plan ?? null, ...(note && { note }),
    startedAt: run.createdAt, endedAt: LIVE.has(run.state) ? null : run.endedAt ?? run.lostAt,
  }
}

type Asked = { id: string; data: TestCase; latest: TestResult | undefined; lastTurn: number }

const waiting = ({ latest }: Asked): boolean => !latest || latest.status === 'blocked' || latest.status === 'untested'

export function chosenFrom(cases: readonly Asked[]): { asked: Asked[]; left: Asked[] } {
  const eligible = cases.filter(({ data, latest }) => !data.archivedAt && proofOf(data) === 'command' && (!latest || latest.agent))
  const ordered = eligible.toSorted((a, b) => a.lastTurn - b.lastTurn || Number(waiting(b)) - Number(waiting(a)))
  return { asked: ordered.slice(0, MAX_CASES), left: ordered.slice(MAX_CASES) }
}

const textsOf = async (tx: Tx, accountId: AccountId, run: string): Promise<Record<string, TestedText>> =>
  (await tx.query<{ cases: Record<string, TestedText> }>('select cases from factory_test_jobs where account_id = $1 and run_id = $2', [accountId, run])).rows[0]?.cases ?? {}

const pressKey = (testRun: string, request = ''): string => `test-agent:${testRun}:${request}`

async function lastTurns(tx: Tx, accountId: AccountId, testRun: string): Promise<ReadonlyMap<string, number>> {
  const { rows } = await tx.query<{ case: string; at: Date }>(
    `select taken.id as case, max(pressed.created_at) as at
     from factory_requests pressed cross join jsonb_array_elements_text(pressed.response->'agentRun'->'cases') taken(id)
     where pressed.account_id = $1 and starts_with(pressed.key, $2) group by taken.id`,
    [accountId, pressKey(testRun)],
  )
  return new Map(rows.map(({ case: of, at }) => [of, at.getTime()]))
}

export function createAgentTests({ requireReader, platform, records, machines, runs, store, results, buildGate }: Factory): Lane {
  const targetFor = async (tx: Tx, accountId: AccountId, person: AccountId, { target, repository }: Pick<WorkAttempt, 'target' | 'repository'>): Promise<{ target: WorkTarget; agent: AgentId; source: string; note: string | undefined }> => {
    const current = await machines.followed(tx, accountId, person, target)
    const machine = await machines.usableComputer(tx, accountId, person, current.machine)
    if (!machine) throw new HttpError(409, machines.removed.reason, BUILD_REMOVED)
    const [signIn] = (await machines.signIns(tx, accountId, machine)).filter(one => mayPick(one.agent, 'agentTests') && one.machine === machine)
    if (!signIn) throw new HttpError(409, 'account_missing', `The agent needs a Claude Code account on ${target.machineName}. Sign in to Claude Code there and connect it.`)
    const usual = (await runs.resolve(accountId, { kind: 'test', repository, machine, pick: null }, { tx, person })).chosen
    const model = usual?.agent === signIn.agent ? usual.model : null
    const answer = await machines.target(tx, accountId, person, { machine, account: signIn.id, repository, model })
    if (!answer.target) throw new HttpError(409, answer.block.reason, answer.block.reason === machines.removed.reason ? BUILD_REMOVED : answer.block.text)
    const builds = (await runs.resolve(accountId, { kind: 'build', repository, pick: null }, { tx, person })).chosen
    return { target: answer.target, agent: signIn.agent, source: `${signIn.id}/${signIn.version}`, note: builds?.agent && !can(builds.agent, 'agentTests') ? `Your setting for builds says ${nameOf(builds.agent)}, but only ${namesOf('agentTests')} can test for now.` : undefined }
  }

  const openRun = async (tx: Tx, accountId: AccountId, id: string): Promise<TestRun> => {
    const { data } = await store.require(accountId, 'testRuns', id, tx)
    if (data.archivedAt) throw new HttpError(409, 'run_archived', `${data.key} is archived.`)
    if (data.completedAt) throw new HttpError(409, 'run_ended', `${data.key} has ended.`)
    return { ...data, id } as TestRun
  }

  const start = async (tx: Tx, accountId: AccountId, person: AccountId, id: string, request: string): Promise<TestRun> => {
    await requireOn(buildGate, tx, accountId)
    const testRun = await openRun(tx, accountId, id)
    if (testRun.agentRun && ACTIVE.has(testRun.agentRun.state)) throw new HttpError(409, 'agent_active', `An agent already works on ${testRun.key}.`)
    const attempt = await factIn(records, tx, accountId, 'workAttempts', testRun.attempt ?? '')
    const head = attempt?.evidence?.head
    if (attempt && attempt.project !== testRun.project) throw notFound()
    if (!attempt || !head) throw new HttpError(422, 'attempt_without_commit', 'This test run names no attempt with a commit, so there is nothing for the agent to test.')
    const order = (await store.require(accountId, 'workOrders', attempt.order, tx)).data
    if (order.project !== testRun.project) throw notFound()
    if (BEING_BUILT.has(order.stage)) throw new HttpError(409, 'being_built', `${order.key} is being built. Wait for that build to end.`)
    const latest = await results.latestIn(tx, accountId, id, testRun.cases)
    const turns = await lastTurns(tx, accountId, id)
    const found: Asked[] = []
    for (const one of new Set(testRun.cases)) {
      const testCase = await store.read(accountId, 'testCases', one, tx)
      if (testCase?.data.project === testRun.project) found.push({ id: one, data: testCase.data as TestCase, latest: latest.get(one), lastTurn: turns.get(one) ?? 0 })
    }
    const { asked, left } = chosenFrom(found)
    if (!asked.length) throw new HttpError(422, 'nothing_to_test', 'The agent only runs test cases whose proof is a command, and none is left for it here.')
    const { target, agent, source, note } = await targetFor(tx, accountId, person, attempt)
    const computer = (await records.get(accountId, 'computers', target.machine, { tx }))?.data
    const cases = asked.map(one => one.id)
    const work: WorkSpec = { action: 'test', order: attempt.order, key: order.key, attempt: attempt.n, testRun: id, repository: attempt.repository, commit: head, cases, account: target.account, proxy: null }
    if (!computer || machines.tooOldFor({ ...computer, id: target.machine as MachineId, name: target.machineName }, work, [], [])) throw new HttpError(409, 'runner_outdated', `Legan on ${target.machineName} is too old to test. ${howItUpdates('idle_retry', !!computer && needsCommand(computer))}`)
    const texts: TestedText[] = []
    for (const { data } of asked) texts.push(await results.textOf(tx, accountId, data))
    const checks = computer.repos?.find(repo => repo.key === attempt.repository)?.checks ?? []
    const run = await runs.start(accountId, {
      startedBy: person,
      sessionId: `test-${id}`, requestId: `test:${id}:${request}`, projectId: testRun.project, message: `Test attempt ${attempt.n}`, prompt: testPrompt(texts.map((text, i) => ({ ...text, key: asked[i]!.data.key })), checks),
      agent, model: target.model, machineId: target.machine as MachineId, pick: { source, machine: target.machine, model: target.model, usualModel: true },
      work,
    }, { tx })
    await tx.query('insert into factory_test_jobs (account_id, run_id, cases) values ($1, $2, $3)', [accountId, run.id, JSON.stringify(Object.fromEntries(cases.map((one, i) => [one, texts[i]])))])
    for (const { id: of, data, latest: before } of left) {
      if (!before) await results.addFromAgent(tx, accountId, [{ id: resultId(run.id, of), run: id, case: of, tested: await results.textOf(tx, accountId, data), check: { run: run.id, command: '', expected: '', exitCode: null, log: null, durationMs: null }, blocked: TOO_MANY }])
    }
    return { ...(await store.patch(tx, accountId, 'testRuns', id, { agentRun: agentRunOf(run, { machineName: target.machineName, cases, note }) })).data, id } as TestRun
  }

  const stop = async (reader: { workspace: AccountId; person: AccountId }, id: string): Promise<TestRun> => {
    const accountId = reader.workspace
    const job = await store.forAction(reader, recordScope('testRuns', id), async tx => {
      const { agentRun, project } = (await store.require(accountId, 'testRuns', id, tx)).data
      await requireFactory(records, tx, reader, [project])
      return agentRun && ACTIVE.has(agentRun.state) ? parseId('run', agentRun.run) : null
    })
    if (job && (await runs.stop(accountId, job, { still: async tx => {
      const { data } = await store.require(accountId, 'testRuns', id, tx)
      await requireFactory(records, tx, reader, [data.project])
    } }))) await follow(accountId, job)
    return { ...(await store.require(accountId, 'testRuns', id)).data, id } as TestRun
  }

  const follow = async (accountId: AccountId, job: RunView['id']): Promise<void> => {
    const unwanted = await platform.db.tx(async tx => {
      await store.lock(tx, accountId)
      const run = await runs.get(accountId, job, { tx })
      if (run?.work?.action !== 'test') return false
      const testRun = await store.read(accountId, 'testRuns', run.work.testRun, tx)
      const known = testRun?.data.agentRun
      if (!testRun || known?.run !== run.id) return LIVE.has(run.state)
      const plan = new Map(run.tests?.plan.map(item => [item.case, item]))
      const texts = run.tests?.ran.length ? await textsOf(tx, accountId, run.id) : {}
      const completed: AgentRan[] = []
      for (const { case: of, command, exitCode, durationMs, log, blocked } of run.tests?.ran ?? []) {
        const tested = texts[of]
        if (tested) completed.push({ id: resultId(run.id, of), run: testRun.id, case: of, tested, check: { run: run.id, command, expected: plan.get(of)?.expected ?? '', exitCode, log, durationMs }, blocked })
      }
      await results.addFromAgent(tx, accountId, completed)
      const next = agentRunOf(run, known)
      if (JSON.stringify(next) !== JSON.stringify(known)) await store.patch(tx, accountId, 'testRuns', testRun.id, { agentRun: next })
      return (run.state === 'queued' || run.state === 'running') && !!(testRun.data.completedAt || testRun.data.archivedAt)
    })
    if (unwanted) await runs.stop(accountId, job)
  }

  return {
    async changed(accountId, run) {
      if (run.work?.action === 'test') await follow(accountId, run.id)
    },
    routes(app) {
      app.post('/factory/test-runs/:id/agent', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = c.req.param('id')
        const { requestId: sent, act } = askBody.parse(await c.req.json())
        const request = records.replayKey(reader, sent)
        return c.json({ testRun: act === 'stop' ? await stop(reader, id) : await store.onceFor(reader, recordScope('testRuns', id), pressKey(id, request), tx => start(tx, accountId, reader.person, id, request)) })
      })
    },
  }
}
