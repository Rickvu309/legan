import type { AgentAccount, AgentRun, AgentSession, Block, Computer, Hub, RunState, SessionActivity, WorkAttempt, WorkCheck, WorkEvidence, WorkOrder, WorkOrderStage, WorkReview } from '../../../../../shared/index.ts'
import { update } from '../../../lib/store.ts'
import { standIn as targets } from '../target/standIn.ts'

export const ORDER = 'wor-1'
const PROJECT = 'invoices'
const REPOSITORY = 'github.com/kestrel/client-portal'
const SESSION = `wo-${ORDER}`

export const at = (hour: number, minute = 0, second = 0): string => new Date(Date.UTC(2026, 0, 13, hour, minute, second)).toISOString()

const BODY: Block[] = [
  { id: 'w1', type: 'p', text: 'Add the hourly job that picks invoices due in three days and sends one email for each.' },
  { id: 'w2', type: 'li', text: 'Write the reminder row before the email is sent.' },
]
const CRITERIA = [
  { id: 'c1', text: 'A client gets one email three days before the due date.' },
  { id: 'c2', text: 'No email goes out for an invoice that is paid or void.' },
  { id: 'c4', text: 'Running the job twice on the same day sends nothing new.' },
]
const PINS: NonNullable<WorkOrder['pins']> = { blueprint: { id: 'bpr-1', revision: 2 }, requirements: [{ id: 'rqm-1', revision: 2 }], at: at(1) }

const computer = (id: string, name: string, os: string): Computer => ({
  id, name, os, status: 'online', lastSeenAt: at(2), runnerVersion: '0.3.0', updateAvailable: false, repos: [{ key: REPOSITORY, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [] }],
  proxy: { address: '192.0.2.10:4460', name: null }, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }],
})
const account = (id: string, machine: string): AgentAccount => ({ id, machine, agent: 'claude', method: 'subscription', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: at(0), checkedAt: null, expiresAt: null })

export const TARGET: WorkAttempt['target'] = { machine: 'studio', machineName: 'Studio Mac', account: 'a-studio', accountLabel: 'l…h@kestrel.example', accountMachine: 'studio', accountMachineName: 'Studio Mac', agent: 'claude', model: null }
export const THERE: WorkAttempt['target'] = { ...TARGET, account: 'a-desk', accountMachine: 'desk', accountMachineName: 'Workstation' }

export const check = (name: string, status: WorkCheck['status'], more: Partial<WorkCheck> = {}): WorkCheck => ({
  name, command: `npm run ${name.toLowerCase()}`, status, exitCode: status === 'passed' ? 0 : status === 'failed' ? 1 : null, durationMs: status === 'not_run' ? null : 12_000, log: null, ...more,
})

const REDACTED = { redacted: false }

export const evidence = (more: Partial<WorkEvidence> = {}): WorkEvidence => ({
  repository: REPOSITORY, base: '4f1c9d2aa01', head: 'c70d2e94b1f', branch: 'legan/wo-1-attempt-1', patch: null, patchTruncated: false, ...REDACTED,
  files: [
    { path: 'server/jobs/invoiceReminders.ts', change: 'added', added: 88, removed: 0 }, { path: 'server/jobs/invoiceReminders.test.ts', change: 'added', added: 51, removed: 0 }, { path: 'server/schedule.ts', change: 'modified', added: 7, removed: 1 },
  ],
  checks: [check('Types', 'passed'), check('Tests', 'passed', { durationMs: 48_000 })], ...more,
})

const LISTED = { checks: [] as { name: string; command: string }[] }

export const attempt = (n: number, state: RunState, more: Partial<WorkAttempt> = {}): WorkAttempt => ({
  id: `${ORDER}:${n}`, order: ORDER, project: PROJECT, n, run: `run-${n}`, session: SESSION, state, title: 'Send one reminder three days before the due date', outOfScope: 'The page where finance turns reminders off.', criteria: CRITERIA, pins: PINS, target: TARGET,
  repository: REPOSITORY, feedback: [], builtOn: null, evidence: state === 'done' ? evidence() : null, summary: null, error: null, reason: null, review: null, ...LISTED, startedAt: at(1 + n, 10), endedAt: ['done', 'failed', 'stopped'].includes(state) ? at(1 + n, 24) : null, ...more,
})

export const review = (n: number, decision: WorkReview['decision'], more: Partial<WorkReview> = {}): WorkReview => ({
  id: `rvw-${n}`, order: ORDER, attempt: `${ORDER}:${n}`, n, decision, findings: [], note: 'An invoice paid this morning still got the email.', criteria: CRITERIA.map(({ id }) => ({ id, verdict: id === 'c2' && decision === 'changes_requested' ? 'unmet' : 'met' })), unproved: [], proposal: null, guidance: null, at: at(1 + n, 40), by: 'mv', ...more,
})

const ENDED: Partial<Record<RunState, SessionActivity['type']>> = { done: 'response', failed: 'error', stopped: 'response', lost: 'error', waiting_input: 'elicitation' }

export type Steps = { said?: string; steps?: readonly string[]; detail?: string; end?: string; claimed?: string | null; run?: Partial<AgentRun> }

const DEFAULT_STEPS = ['Read server/jobs/schedule.ts', 'Searched for “invoice status”', 'Wrote server/jobs/invoiceReminders.ts', 'Ran npm test']

function told({ n, run: id, state, startedAt, endedAt, target }: WorkAttempt, { said = 'I’ll read how jobs are scheduled, then add the reminder job and its table.', steps = DEFAULT_STEPS, detail = '', end, claimed = startedAt, run = {} }: Steps = {}): { run: AgentRun; activities: SessionActivity[] } {
  const step = (label: string, i: number): SessionActivity => ({
    id: `${id}:s${i}`, runId: id, at: startedAt, type: 'action', action: { tool: label.split(' ')[0]!, label, detail: i === steps.length - 1 ? detail : '', state: state === 'running' && i === steps.length - 1 ? 'active' : 'done' },
  })
  const last = ENDED[state]
  return {
    run: {
      id, session: SESSION, requestId: null, issue: null, document: null, state, agent: target.agent, model: target.model, requestedModel: target.model, machine: claimed ? target.machine : null, requestedMachine: target.machine, queuedReason: null, queuedCause: null,
      stopRequested: state === 'stopped', interrupted: false, lostWhile: null, sources: [], agentSessionId: null, question: state === 'waiting_input' ? end ?? null : null, text: null, error: null, reason: null, files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0,
      createdAt: startedAt, claimedAt: claimed, lostAt: state === 'lost' ? at(1 + n, 16) : null, endedAt: endedAt ?? (state === 'waiting_input' ? at(1 + n, 16, 13) : null), saving: false, notKept: false, work: { action: 'build', order: ORDER, key: 'WO-1', attempt: n }, ...run,
    },
    activities: [
      { id: `${id}-ask`, runId: id, at: startedAt, type: 'prompt', body: `Attempt ${n}` },
      ...(claimed ? [{ id: `${id}:t`, runId: id, at: startedAt, type: 'thought' as const, body: said }, ...steps.map(step)] : []),
      ...(last && claimed ? [{ id: `${id}-end`, runId: id, at: endedAt ?? startedAt, type: last, body: end ?? 'Done.', ...(state === 'stopped' && { signal: 'stop' as const }), ...(state === 'lost' && { signal: 'lost' as const }) }] : []),
    ],
  }
}

export type Scene = { stage: WorkOrderStage; attempts?: WorkAttempt[]; reviews?: WorkReview[]; steps?: Record<string, Steps>; order?: Partial<WorkOrder>; computers?: Partial<Computer>; accounts?: Partial<AgentAccount>; hubs?: Hub[] }

export function show({ stage, attempts = [], reviews = [], steps = {}, order = {}, computers = {}, accounts = {}, hubs = [] }: Scene): void {
  const stories = attempts.map(one => told(one, steps[one.run]))
  const last = attempts.at(-1)
  const made: WorkOrder = {
    id: ORDER, key: 'WO-1', project: PROJECT, title: last?.title ?? 'Send one reminder three days before the due date', body: BODY, outOfScope: last?.outOfScope ?? '', criteria: last?.criteria ?? CRITERIA, ready: true, repository: REPOSITORY,
    target: { machine: 'studio', account: last?.target.account ?? 'a-studio', model: null }, pins: PINS, stage, attempts: attempts.length, latestAttempt: last?.id ?? null, acceptedAttempt: null, latestDelivery: null, createdAt: at(0), updatedAt: at(1), ...order,
  }
  const session: AgentSession = {
    id: SESSION, issue: null, document: null, project: PROJECT, title: made.title, agent: 'claude', createdAt: at(1), plan: null, sessionId: null, activities: stories.flatMap(one => one.activities),
    runs: stories.map(({ run }) => ({ id: run.id, state: run.state, startedAt: run.createdAt, agent: run.agent, ...(run.claimedAt && { claimedAt: run.claimedAt }), ...(run.endedAt && { endedAt: run.endedAt }), ...(run.lostAt && { lostAt: run.lostAt }) })),
  }
  update(s => ({
    workOrders: [made], workAttempts: attempts, workReviews: reviews, workDeliveries: [], agentRuns: stories.map(one => one.run), agentSessions: [...s.agentSessions.filter(one => one.id !== SESSION), ...(attempts.length ? [session] : [])],
    computers: [{ ...computer('studio', 'Studio Mac', 'macOS 16.2'), ...computers }, computer('desk', 'Workstation', 'Ubuntu 24.04')], agentAccounts: [account('a-studio', 'studio'), { ...account('a-desk', 'desk'), ...accounts }], hubs,
  }))
}

const answersNow = targets.answer

export function slowAnswers(): () => void {
  let arrive = () => {}
  const wait = new Promise<void>(resolve => { arrive = resolve })
  targets.answer = async repository => {
    await wait
    return answersNow(repository)
  }
  return arrive
}

export const answersAtOnce = (): void => { targets.answer = answersNow }
