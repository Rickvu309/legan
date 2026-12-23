import type { AgentRun, WorkAttempt, WorkAttemptContent, WorkOrder } from '../../../../../shared/index.ts'
import { promptActivity } from '../../../lib/agent/agentSession.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState, insert, patch, uid, update } from '../../../lib/store.ts'
import { nowISO } from '../kit/clock.ts'

type Target = NonNullable<WorkOrder['target']>

const refused = (code: string, message: string) => new ApiError({ code, message, status: 409 })
const missing = () => new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 })

const bodies = new Map<string, WorkAttemptContent['body']>()

const queuedRun = (work: NonNullable<AgentRun['work']>, session: string, { agent, model, machine }: WorkAttempt['target']): AgentRun => ({
  id: uid('run'), session, requestId: null, issue: null, document: null, state: 'queued', agent, model, requestedModel: model, machine: null, requestedMachine: machine,
  queuedReason: 'This is a demo, so no computer takes the build.', queuedCause: null, stopRequested: false, interrupted: false, lostWhile: null, sources: [], agentSessionId: null, question: null, text: null, error: null, reason: null,
  files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0, createdAt: nowISO(), claimedAt: null, lostAt: null, endedAt: null, saving: false, notKept: false, work,
})

const MAY_START: ReadonlySet<WorkOrder['stage']> = new Set(['ready', 'failed', 'changes_requested', 'delivery_failed'])

export function startAttempt(order: WorkOrder, { machine, account, model }: Target): WorkAttempt {
  const { computers = [], agentAccounts = [], workReviews = [], workAttempts = [] } = getState()
  const builder = computers.find(one => one.id === machine)
  const signedIn = agentAccounts.find(one => one.id === account)
  const home = computers.find(one => one.id === signedIn?.machine)
  if (!MAY_START.has(order.stage)) throw refused('work_order_building', `${order.key} is already being built.`)
  if (!builder || !signedIn || !home || !order.pins || !order.repository) throw refused('machine_revoked', 'The computer or the account you chose isn’t here any more.')
  const n = order.attempts + 1
  const earlier = workAttempts.filter(one => one.order === order.id)
  const reviews = workReviews.filter(one => one.order === order.id && one.decision === 'changes_requested')
  const last = earlier.findLast(one => one.review)
  const target = { machine, machineName: builder.name, account, accountLabel: signedIn.label, accountMachine: home.id, accountMachineName: home.name, agent: signedIn.agent, model }
  const listed = { checks: builder.repos?.find(one => one.key === order.repository)?.checks ?? [] }
  const run = queuedRun({ action: 'build', order: order.id, key: order.key, attempt: n }, `wo-${order.id}`, target)
  const attempt: WorkAttempt = {
    id: `${order.id}:${n}`, order: order.id, project: order.project, n, run: run.id, session: run.session, state: 'queued', title: order.title, outOfScope: order.outOfScope, criteria: order.criteria, pins: order.pins, target,
    repository: order.repository, builtOn: last ? { attempt: last.n, how: last.evidence?.head && last.target.machine === machine ? 'commit' : 'summary' } : null,
    feedback: reviews.map(review => ({ attempt: earlier.find(one => one.id === review.attempt)?.n ?? 0, note: review.note, unmet: review.criteria.flatMap(({ id, verdict }) => verdict === 'unmet' ? [order.criteria.find(one => one.id === id)?.text ?? id] : []) })),
    ...listed, evidence: null, summary: null, error: null, reason: null, review: null, startedAt: run.createdAt, endedAt: null,
  }
  bodies.set(attempt.id, order.body)
  update(s => ({ agentRuns: [...(s.agentRuns ?? []), run] }))
  insert('workAttempts', attempt)
  patch('workOrders', order.id, { attempts: n, latestAttempt: attempt.id, stage: 'queued' })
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
  patch('workAttempts', attempt.id, { state: 'stopped', endedAt })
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
