import type { Block, SpecPin, WorkAttempt, WorkOrder, WorkOrderStage, WorkReview } from '../../../../../shared/index.ts'
import { update } from '../../../lib/store.ts'

const PROJECT = 'invoices'
const at = (day: number, time = '03:00') => `2027-01-${String(day).padStart(2, '0')}T${time}:00.000Z`
const BODY: Block[] = [
  { id: 'w1', type: 'p', text: 'Add the hourly job that picks invoices due in three days and sends one email for each.' },
  { id: 'w2', type: 'li', text: 'Write the reminder row before the email is sent.' },
  { id: 'w3', type: 'li', text: 'Use the email template that finance approved in December.' },
]
const CRITERIA = [
  { id: 'c1', text: 'A client gets one email three days before the due date.' },
  { id: 'c2', text: 'No email goes out for an invoice that is paid or void.' },
  { id: 'c4', text: 'Running the job twice on the same day sends nothing new.' },
]
const pinsAt = (n: number): NonNullable<WorkOrder['pins']> => ({ blueprint: { id: 'bpr-1', revision: n }, requirements: [{ id: 'rqm-1', revision: n } satisfies SpecPin], at: at(10) })

export const sampleOrder = (n: number, stage: WorkOrderStage, extra: Partial<WorkOrder> = {}): WorkOrder => ({
  id: `wor-${n}`, key: `WO-${n}`, project: PROJECT, title: 'Send one reminder three days before the due date', body: BODY, outOfScope: 'The page where finance turns reminders off. SMS.', criteria: CRITERIA,
  ready: stage !== 'draft', repository: 'github.com/kestrel/client-portal', target: null, pins: pinsAt(2), stage, attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null,
  createdAt: at(10), updatedAt: at(12), ...(stage === 'canceled' && { canceledAt: at(12) }), ...extra,
})

const ATTEMPT_STATE: Partial<Record<WorkOrderStage, WorkAttempt['state']>> = { queued: 'queued', running: 'running', needs_input: 'waiting_input', failed: 'failed' }

export const sampleAttempt = (order: WorkOrder, n: number, state: WorkAttempt['state'], extra: Partial<WorkAttempt> = {}): WorkAttempt => ({
  id: `${order.id}:${n}`, order: order.id, project: order.project, n, run: `run-${order.id}-${n}`, session: `wo-${order.id}`, state, title: order.title, outOfScope: order.outOfScope, criteria: order.criteria, pins: order.pins ?? pinsAt(2),
  target: { machine: 'studio', machineName: 'Studio Mac', account: 'claude', accountLabel: 'Claude Code Max', accountMachine: 'studio', accountMachineName: 'Studio Mac', agent: 'claude', model: null },
  repository: 'github.com/kestrel/client-portal', checks: [], feedback: [], builtOn: null, evidence: null, summary: null, error: null, reason: null, review: null, startedAt: at(10 + n), endedAt: state === 'running' || state === 'queued' ? null : at(10 + n, '03:14'), ...extra,
})

const sampleReview = (attempt: WorkAttempt, decision: WorkReview['decision']): WorkReview => ({
  id: `rev-${attempt.id}`, order: attempt.order, attempt: attempt.id, n: attempt.n, decision, findings: [], note: 'The job also emails clients whose invoice is void.', criteria: [], unproved: [], proposal: null, guidance: null, at: at(10 + attempt.n, '04:00'), by: 'mv',
})

export function addOrder(stage: WorkOrderStage, extra: Partial<WorkOrder> = {}, state?: WorkAttempt['state']): void {
  const n = getNext()
  const plain = sampleOrder(n, stage, extra)
  const built = stage !== 'draft' && stage !== 'ready' && stage !== 'canceled'
  const second = stage === 'review' || stage === 'accepted' || stage === 'delivering' || stage === 'delivery_failed' || stage === 'delivered' || stage === 'closed'
  const attempts = !built ? [] : second
    ? [sampleAttempt(plain, 1, 'done', { review: `rev-${plain.id}:1` }), sampleAttempt(plain, 2, 'done', stage === 'review' ? {} : { review: `rev-${plain.id}:2` })]
    : [sampleAttempt(plain, 1, state ?? ATTEMPT_STATE[stage] ?? 'done', stage === 'changes_requested' ? { review: `rev-${plain.id}:1` } : {})]
  const reviews = attempts.filter(one => one.review).map(one => sampleReview(one, one.n === 2 ? 'accepted' : 'changes_requested'))
  const last = attempts.at(-1)
  const order = { ...plain, attempts: attempts.length, latestAttempt: last?.id ?? null, acceptedAttempt: reviews.at(-1)?.decision === 'accepted' ? last?.id ?? null : null }
  update(s => ({ workOrders: [...(s.workOrders ?? []), order], workAttempts: [...(s.workAttempts ?? []), ...attempts], workReviews: [...(s.workReviews ?? []), ...reviews] }))
}

let made = 0
const getNext = () => ++made
export const startOver = (): void => {
  made = 0
  update({ workOrders: [], workAttempts: [], workReviews: [], workDeliveries: [] })
}

export function addNewerRevision(): void {
  update(s => {
    const requirement = s.factoryRevisions?.find(one => one.id === 'rqm-1:2')
    const blueprint = s.factoryRevisions?.find(one => one.id === 'bpr-1:2')
    if (!requirement || !blueprint) throw new Error('The demo has no REQ-1 or BP-1 at revision 2.')
    const criteria = [{ id: 'c1', text: 'A client gets one email five days before the due date.' }, ...requirement.criteria.slice(1, 3), { id: 'c5', text: 'Finance sees when each reminder went out.' }]
    const pins = [{ id: 'rqm-1', revision: 3 }]
    return {
      factoryRevisions: [...s.factoryRevisions!, { ...requirement, id: 'rqm-1:3', n: 3, criteria, mark: 'three', at: at(13) }, { ...blueprint, id: 'bpr-1:3', n: 3, requirements: pins, at: at(13) }],
      blueprints: s.blueprints!.map(one => one.id === 'bpr-1' ? { ...one, revision: 3, approved: { revision: 3, at: at(13), by: 'mv', requirements: pins } } : one),
    }
  })
}

export function addRepositories(): void {
  const repo = (key: string) => ({ key, name: key.split('/').at(-1)!, defaultBranch: 'main', host: 'github' as const, checks: [] })
  const computer = { id: 'studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online' as const, lastSeenAt: null, agents: [], runnerVersion: null, updateAvailable: false, repos: [repo('github.com/kestrel/client-portal'), repo('github.com/kestrel/billing')] }
  update({ computers: [computer] })
}
