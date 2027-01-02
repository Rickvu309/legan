import type { AgentRun, WorkAttempt, WorkAttemptContent, WorkOrder } from '../../../../../shared/index.ts'
import { promptActivity } from '../../../lib/agent/agentSession.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState, insert, patch, uid, update } from '../../../lib/store.ts'
import { goesOnFrom, startsWhere } from './unfinished.ts'
import { byId } from '../kit/byId.ts'
import { unmergedOf } from '../kit/change.ts'
import { nowISO } from '../kit/clock.ts'
import { fleet } from '../kit/fleet.ts'
import { stageIs } from '../kit/stages.ts'

type Target = NonNullable<WorkOrder['target']>

const refused = (code: string, message: string) => new ApiError({ code, message, status: 409 })
const missing = () => new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 })

const bodies = new Map<string, WorkAttemptContent['body']>()

const queuedRun = (work: NonNullable<AgentRun['work']>, session: string, { agent, model, machine }: WorkAttempt['target']): AgentRun => ({
  id: uid('run'), session, requestId: null, issue: null, document: null, state: 'queued', agent, model, requestedModel: model, machine: null, requestedMachine: machine,
  queuedReason: 'This is a demo, so no computer takes the build.', queuedCause: null, stopRequested: false, interrupted: false, lostWhile: null, sources: [], agentSessionId: null, question: null, text: null, error: null, reason: null,
  files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0, createdAt: nowISO(), claimedAt: null, lostAt: null, endedAt: null, saving: false, notKept: false, work,
})

const STARTS_AFTER_MS = 1500
const BUILDS_FOR_MS = 7000

function playBuild({ id, order, run, repository, checks, n }: WorkAttempt): void {
  const still = (state: WorkAttempt['state']) => getState().workAttempts?.some(one => one.id === id && one.state === state)
  setTimeout(() => {
    if (!still('queued')) return
    patch('agentRuns', run, { state: 'running', claimedAt: nowISO() })
    patch('workAttempts', id, { state: 'running' })
    patch('workOrders', order, { stage: 'running' })
  }, STARTS_AFTER_MS)
  setTimeout(() => {
    if (!still('running')) return
    const endedAt = nowISO()
    const { key = '', title = '' } = getState().workOrders?.find(one => one.id === order) ?? {}
    patch('agentRuns', run, { state: 'done', endedAt })
    patch('workAttempts', id, {
      state: 'done', endedAt, summary: `${title}. The checks pass.`,
      evidence: {
        repository, base: '4f1c9d2aa01', head: 'b81e07c3d52', branch: `legan/${key.toLowerCase()}-attempt-${n}`, files: [{ path: `server/${key.toLowerCase()}.ts`, change: 'added', added: 42, removed: 0 }], patch: null, patchTruncated: false, redacted: false,
        checks: checks.map((one, i) => ({ ...one, status: 'passed' as const, exitCode: 0, durationMs: 6000 + i * 14_000, log: null })),
      },
    })
    patch('workOrders', order, { stage: 'review' })
  }, STARTS_AFTER_MS + BUILDS_FOR_MS)
}

export function startAttempt(order: WorkOrder, { machine, account, model }: Target, unsent?: string, anyway?: true, from?: 'unfinished' | 'default_branch', resolve?: true): WorkAttempt {
  const { computers, accounts: agentAccounts, demo } = fleet()
  const { workReviews = [], workAttempts = [], workOrders = [], workDeliveries = [] } = getState()
  const builder = computers.find(one => one.id === machine)
  const signedIn = agentAccounts.find(one => one.id === account)
  const home = computers.find(one => one.id === signedIn?.machine)
  const pull = workDeliveries.find(one => one.id === order.latestDelivery)?.pullRequest
  if (!stageIs(order.stage, 'starts') && !(resolve && order.stage === 'delivered' && pull?.merge === 'conflicts')) throw refused('work_order_building', `${order.key} is already being built.`)
  if (!builder || !signedIn || !home || !order.pins || !order.repository) throw refused('machine_revoked', 'The computer or the account you chose isn’t here any more.')
  const unmerged = unmergedOf(order, byId(workOrders), workDeliveries)
  if (unmerged.length && !anyway) throw refused('work_order_waits', `${order.key} waits for ${unmerged.map(id => getState().workOrders?.find(one => one.id === id)?.key ?? 'a deleted work order').join(' and ')} to be merged.`)
  const n = order.attempts + 1
  const earlier = workAttempts.filter(one => one.order === order.id)
  const reviews = workReviews.filter(one => one.order === order.id && one.decision === 'changes_requested')
  const last = earlier.findLast(one => one.review)
  const goesOn = from === 'unfinished' ? goesOnFrom(order, earlier, computers) : null
  if (from === 'unfinished' && !goesOn) throw refused('unfinished_gone', `The unfinished code of ${order.key} is no longer there. Start fresh.`)
  if (goesOn && !startsWhere(goesOn, pull?.state === 'open' ? pull : null)) throw refused('unfinished_gone', 'The pull request changed since this unfinished build. Start fresh to keep the current files.')
  const target = { machine, machineName: builder.name, account, accountLabel: signedIn.label, accountMachine: home.id, accountMachineName: home.name, agent: signedIn.agent, model }
  const listed = { checks: builder.repos?.find(one => one.key === order.repository)?.checks ?? [] }
  const run = { ...queuedRun({ action: 'build', order: order.id, key: order.key, attempt: n }, `wo-${order.id}`, target), ...(demo && { queuedReason: null }) }
  const attempt: WorkAttempt = {
    id: `${order.id}:${n}`, order: order.id, project: order.project, n, run: run.id, session: run.session, state: 'queued', title: order.title, outOfScope: order.outOfScope, criteria: order.criteria, pins: order.pins, target,
    ...(pull?.state === 'open' && { onto: { number: pull.number, head: pull.head, ...((resolve || earlier.at(-1)?.onto?.resolve) && { resolve: true as const }) } }),
    repository: order.repository, builtOn: goesOn ? { attempt: goesOn.n, how: 'commit', unfinished: true } : last ? { attempt: last.n, how: from !== 'default_branch' && last.evidence?.head && last.target.machine === machine ? 'commit' : 'summary' } : null,
    feedback: reviews.map(review => ({ attempt: earlier.find(one => one.id === review.attempt)?.n ?? 0, note: review.note, unmet: review.criteria.flatMap(({ id, verdict }) => verdict === 'unmet' ? [order.criteria.find(one => one.id === id)?.text ?? id] : []) })),
    ...(unsent && { answers: [{ attempt: order.attempts, question: getState().agentRuns?.find(one => one.id === earlier.at(-1)?.run)?.question ?? '', answer: unsent, withNextBuild: true as const }] }),
    ...(unmerged.length && { startedBefore: unmerged }), ...listed, evidence: null, summary: null, error: null, reason: null, review: null, startedAt: run.createdAt, endedAt: null,
  }
  bodies.set(attempt.id, order.body)
  update(s => ({ agentRuns: [...(s.agentRuns ?? []), run] }))
  insert('workAttempts', attempt)
  patch('workOrders', order.id, { attempts: n, latestAttempt: attempt.id, acceptedAttempt: null, stage: 'queued', line: null })
  if (demo) playBuild(attempt)
  return attempt
}

export function attemptContent(id: string): WorkAttemptContent {
  const attempt = getState().workAttempts?.find(one => one.id === id)
  if (!attempt) throw missing()
  return { ...attempt, body: bodies.get(id) ?? getState().workOrders?.find(one => one.id === attempt.order)?.body ?? [] }
}

const attemptOf = (run: string): WorkAttempt => {
  const attempt = getState().workAttempts?.find(one => one.run === run)
  if (!attempt) throw missing()
  return attempt
}

export function stopRun(id: string): void {
  const attempt = attemptOf(id)
  const endedAt = nowISO()
  patch('agentRuns', id, { state: 'stopped', stopRequested: true, queuedReason: null, endedAt })
  patch('agentSessions', attempt.session, session => ({ runs: session.runs.map(run => run.id === id ? { ...run, state: 'stopped', endedAt } : run) }))
  patch('workAttempts', attempt.id, { state: 'stopped', endedAt, ...(attempt.state === 'running' && { unfinished: { commit: 'd41c7e2b90a', files: 1, until: new Date(Date.parse(endedAt) + 7 * 86_400_000).toISOString() } }) })
  patch('workOrders', attempt.order, { stage: 'failed' })
}

export function answerRun(id: string, text: string): void {
  const attempt = attemptOf(id)
  if (attempt.state !== 'waiting_input') throw refused('not_waiting', 'This run is not waiting for an answer.')
  const key = getState().workOrders?.find(one => one.id === attempt.order)?.key ?? ''
  const run = queuedRun({ action: 'build', order: attempt.order, key, attempt: attempt.n }, attempt.session, attempt.target)
  update(s => ({ agentRuns: [...(s.agentRuns ?? []), run] }))
  patch('agentSessions', attempt.session, session => ({
    runs: [...session.runs, { id: run.id, state: 'queued' as const, startedAt: run.createdAt, agent: run.agent }],
    activities: [...session.activities, { ...promptActivity(`${run.id}-ask`, run.createdAt, text), runId: run.id }],
  }))
  patch('workAttempts', attempt.id, { run: run.id, state: 'queued' })
  patch('workOrders', attempt.order, { stage: 'queued' })
}
