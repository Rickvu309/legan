import type { AgentRun, Criterion, FactoryPhase, WorkAttempt, WorkDelivery, WorkOrder, WorkOrderStage, WorkPins, WorkReview } from '../../../../shared/index.ts'
import { nowMs } from './kit/clock.ts'
import { DEMO_TARGET } from './kit/fleet.ts'

const PROJECT = 'invoices'
const REPOSITORY = 'github.com/kestrel/client-portal'
const ME = 'mv'

const at = (day: number, time = '03:00') => `2027-01-${String(day).padStart(2, '0')}T${time}:00.000Z`

const minutesAgo = (minutes: number) => new Date(nowMs() - minutes * 60_000).toISOString()

const PHASES: FactoryPhase[] = [
  { id: 'phs-1', project: PROJECT, name: 'Phase 1: Reminders', start: '2026-12-28', end: '2027-01-10', order: 1 },
  { id: 'phs-2', project: PROJECT, name: 'Phase 2: Client portal', start: '2027-01-11', end: '2027-01-24', order: 2 },
  { id: 'phs-3', project: PROJECT, name: 'Phase 3: Reports for finance', start: '2027-01-25', end: '2027-02-14', order: 3 },
]

const JOB: WorkPins = { blueprint: { id: 'bpr-1', revision: 2 }, requirements: [{ id: 'rqm-1', revision: 2 }], at: at(9) }
const REPORT: WorkPins = { blueprint: { id: 'bpr-2', revision: 1 }, requirements: [{ id: 'rqm-2', revision: 1 }], at: at(10) }

type Plan = Pick<WorkOrder, 'phase' | 'priority' | 'assignee' | 'labels' | 'type' | 'parent' | 'blockedBy'>

type Story = Plan & {
  n: number
  stage: WorkOrderStage
  title: string
  what: string
  criteria: string[]
  day: number
  path?: string
  attempts?: number
  pull?: { number: number; state: 'open' | 'merged' }
  pins?: WorkOrder['pins']
}

const STORIES: Story[] = [
  { n: 3, stage: 'delivered', day: 9, phase: 'phs-1', priority: 'high', assignee: 'ln', labels: ['invoice'], title: 'Keep a record of every reminder that was sent', what: 'Add the reminders table and write one row for each email.', criteria: ['An invoice has at most one row for each kind of reminder.'], path: 'migrations/0042_reminders.sql', pull: { number: 112, state: 'merged' } },
  { n: 4, stage: 'delivered', day: 9, phase: 'phs-1', priority: 'medium', assignee: 'hp', labels: ['email', 'invoice'], title: 'Write the reminder email in Vietnamese and English', what: 'Turn the text finance approved in December into two templates.', criteria: ['A client who reads Vietnamese gets the Vietnamese email.', 'Both emails name the invoice, the amount and the due date.'], path: 'server/emails/reminder.ts', attempts: 2, pull: { number: 115, state: 'merged' } },
  { n: 5, stage: 'delivered', day: 10, phase: 'phs-1', priority: 'low', assignee: 'mv', labels: [], title: 'Read each client’s time zone from the portal', what: 'Use the time zone in the client’s profile and fall back to Hồ Chí Minh City.', criteria: ['A client without a time zone is treated as being in Hồ Chí Minh City.'], path: 'server/clients/timeZone.ts', blockedBy: ['wor-3'], pull: { number: 117, state: 'merged' } },
  { n: 6, stage: 'canceled', day: 9, phase: 'phs-1', priority: 'none', assignee: null, labels: ['audience'], title: 'Send reminders by text message', what: 'Send the same reminder as a text message.', criteria: ['A client with a phone number gets one text message.'] },
  { n: 8, stage: 'delivered', day: 11, phase: 'phs-2', priority: 'urgent', assignee: 'mv', labels: ['invoice'], type: 'fix', title: 'Skip invoices that are paid or void', what: 'Check the status again right before each email is sent.', criteria: ['An invoice paid this morning gets no email.'], path: 'server/jobs/openInvoices.ts', blockedBy: ['wor-3'], pull: { number: 121, state: 'open' } },
  { n: 9, stage: 'running', day: 12, phase: 'phs-2', priority: 'high', assignee: 'ln', labels: ['invoice', 'email'], title: 'Open an invoice from the reminder email', what: 'Link each email to its invoice in the portal.', criteria: ['The link opens the invoice without a second sign-in.', 'A link that is too old says so and offers a new one.'], blockedBy: ['wor-4'] },
  { n: 10, stage: 'review', day: 12, phase: 'phs-2', priority: 'high', assignee: 'mv', labels: ['email'], parent: 'wor-9', title: 'Sign a client in with a link that lasts one day', what: 'Create a one-time link for each email. It stops working after one day.', criteria: ['A link works once.', 'A link stops working after one day.'], path: 'server/auth/emailLink.ts', attempts: 2 },
  { n: 11, stage: 'ready', day: 11, phase: 'phs-2', priority: 'medium', assignee: 'ln', labels: ['invoice'], parent: 'wor-9', blockedBy: ['wor-10'], title: 'Show the last payment on the invoice page', what: 'Show the date and amount of the last payment above the invoice lines.', criteria: ['A part payment shows what is still owed.'] },
  { n: 12, stage: 'queued', day: 13, phase: 'phs-2', priority: 'medium', assignee: 'tn', labels: ['invoice', 'brief'], parent: 'wor-11', title: 'Download an invoice as a PDF', what: 'Add a download button to the invoice page.', criteria: ['The PDF has the same total as the page.'] },
  { n: 13, stage: 'needs_input', day: 12, phase: 'phs-2', priority: 'high', assignee: 'hp', labels: ['email', 'event'], title: 'Move reminders that fall on a public holiday', what: 'Send a reminder on the working day before a public holiday.', criteria: ['No reminder goes out during Tết.'] },
  { n: 14, stage: 'failed', day: 12, phase: 'phs-2', priority: 'medium', assignee: 'mv', labels: ['email'], title: 'Show finance which emails bounced', what: 'Read the bounce reports each hour and mark the client’s address.', criteria: ['Finance sees the address and the reason.'] },
  { n: 15, stage: 'accepted', day: 12, phase: 'phs-2', priority: 'medium', assignee: 'tn', labels: ['audience'], title: 'Let a client choose who gets the reminder', what: 'Add a contact for invoices to the client’s profile.', criteria: ['Reminders go to the invoice contact when there is one.'], path: 'app/src/pages/client/Contacts.tsx', attempts: 2 },
  { n: 16, stage: 'delivering', day: 13, phase: 'phs-2', priority: 'low', assignee: 'ln', labels: [], title: 'Name the invoice in the subject of the email', what: 'Start the subject with the invoice number.', criteria: ['The subject starts with the invoice number.'], path: 'server/emails/subject.ts' },
  { n: 17, stage: 'delivery_failed', day: 12, phase: 'phs-2', priority: 'urgent', assignee: 'hp', labels: ['invoice', 'budget'], type: 'fix', blockedBy: ['wor-8'], title: 'Stop rounding amounts in the reminder', what: 'Print the amount as it stands on the invoice.', criteria: ['The email and the invoice show the same amount.'], path: 'server/emails/amount.ts' },
  { n: 18, stage: 'changes_requested', day: 12, phase: 'phs-3', priority: 'high', assignee: 'mv', labels: ['report'], pins: REPORT, title: 'Count how many days late each client pays', what: 'Compare the paid date with the due date for the last three months.', criteria: ['An invoice paid on its due date counts as on time.'], path: 'server/reports/lateDays.ts' },
  { n: 19, stage: 'ready', day: 12, phase: 'phs-3', priority: 'medium', assignee: 'hp', labels: ['report', 'audience'], pins: REPORT, blockedBy: ['wor-18'], title: 'List the clients who pay late', what: 'Build the page finance opens, with the longest delay first.', criteria: ['The list is sorted by the longest delay first.', 'A client with no late payment is not on the list.'] },
  { n: 20, stage: 'draft', day: 12, phase: 'phs-3', priority: 'low', assignee: 'hp', labels: ['report', 'invoice', 'budget', 'brief'], pins: REPORT, parent: 'wor-19', blockedBy: ['wor-18', 'wor-19'], title: 'Xuất bảng đối chiếu công nợ theo từng khách hàng, từng hóa đơn và từng kỳ thanh toán để kế toán của khách hàng kiểm tra trước khi quyết toán thuế năm', what: 'Xuất một tệp Excel cho mỗi khách hàng.', criteria: ['Mỗi hóa đơn nằm trên một dòng.'] },
  { n: 21, stage: 'draft', day: 13, phase: 'phs-3', priority: 'none', assignee: null, labels: [], type: 'blueprint', pins: REPORT, title: 'Plan how the late payment report is cached', what: 'Compare an hourly cache with a table that is filled each night.', criteria: [] },
  { n: 22, stage: 'draft', day: 13, phase: null, priority: 'none', assignee: 'tn', labels: ['meeting'], type: 'requirements', pins: null, title: 'Ask three clients how often they want a reminder', what: 'Write down what they say, so the next requirement starts from it.', criteria: [] },
  { n: 23, stage: 'ready', day: 13, phase: null, priority: 'low', assignee: null, labels: ['invoice'], type: 'other', title: 'Tidy the reminder logs', what: 'Keep one line for each email and leave out the address.', criteria: ['No log line holds an email address.'] },
]

const RUN_STATE: Partial<Record<WorkOrderStage, WorkAttempt['state']>> = { queued: 'queued', running: 'running', needs_input: 'waiting_input', failed: 'failed' }
const NEVER_BUILT: ReadonlySet<WorkOrderStage> = new Set(['draft', 'ready', 'canceled'])
const ACCEPTED: ReadonlySet<WorkOrderStage> = new Set(['accepted', 'delivering', 'delivery_failed', 'delivered'])
const DELIVERY_STATE: Partial<Record<WorkOrderStage, WorkDelivery['state']>> = { delivering: 'delivering', delivery_failed: 'failed', delivered: 'delivered' }
const ENDED: ReadonlySet<WorkAttempt['state']> = new Set(['done', 'failed', 'stopped', 'lost'])
const CHECKS = ['Types', 'Tests', 'Lint'].map(name => ({ name, command: `npm run ${name.toLowerCase()}` }))

function orderOf({ n, stage, title, what, criteria, day, pins = JOB, phase, priority, assignee, labels, type = 'build', parent = null, blockedBy = [] }: Story): WorkOrder {
  return {
    id: `wor-${n}`, key: `WO-${n}`, project: PROJECT, title, body: [{ id: 'w1', type: 'p', text: what }], outOfScope: '', criteria: criteria.map((text, i): Criterion => ({ id: `d${i + 1}`, text })),
    ready: stage !== 'draft', repository: pins ? REPOSITORY : null, target: pins ? DEMO_TARGET : null, pins, stage, attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null,
    phase, priority, assignee, labels, type, parent, blockedBy, createdAt: at(day - 1), updatedAt: at(day, '06:00'), ...(stage === 'canceled' && { canceledAt: at(day, '06:00') }),
  }
}

function attemptOf(order: WorkOrder, { day, path = 'server/jobs/reminders.ts' }: Story, n: number, state: WorkAttempt['state'], reviewed: boolean): WorkAttempt {
  const done = state === 'done'
  const hour = String(n).padStart(2, '0')
  return {
    id: `${order.id}:${n}`, order: order.id, project: PROJECT, n, run: `run-${order.id}-${n}`, session: `wo-${order.id}`, state, title: order.title, outOfScope: order.outOfScope, criteria: order.criteria, pins: order.pins ?? JOB, repository: REPOSITORY,
    target: { machine: 'studio', machineName: 'Studio Mac', account: 'claude', accountLabel: 'm…v@kestrel.example', accountMachine: 'studio', accountMachineName: 'Studio Mac', agent: 'claude', model: null },
    checks: CHECKS, feedback: n > 1 ? [{ attempt: n - 1, note: noteOf(order), unmet: order.criteria.slice(0, 1).map(one => one.text) }] : [], builtOn: n > 1 ? { attempt: n - 1, how: 'commit' } : null,
    evidence: done ? {
      repository: REPOSITORY, base: '4f1c9d2aa01', head: `${n}a7${order.id.slice(4)}d2e94b1f`, branch: `legan/${order.key.toLowerCase()}-attempt-${n}`, patch: null, patchTruncated: false, redacted: false,
      files: [{ path, change: 'added', added: 64, removed: 0 }], checks: CHECKS.map((one, i) => ({ ...one, status: 'passed', exitCode: 0, durationMs: 6000 + i * 14_000, log: null })),
    } : null,
    summary: done ? `${order.title}. The checks pass.` : null, error: state === 'failed' ? 'The build took longer than an hour, so Legan stopped it.' : null, reason: state === 'failed' ? 'timed_out' : null,
    review: reviewed ? `rvw-${order.id}-${n}` : null, startedAt: state === 'running' ? minutesAgo(12) : at(day, `${hour}:10`), endedAt: ENDED.has(state) ? at(day, `${hour}:24`) : null,
  }
}

const LIVE: ReadonlySet<WorkAttempt['state']> = new Set(['queued', 'running', 'waiting_input'])
const QUESTION = 'Which country’s public holidays count: the client’s, or Vietnam’s for everyone?'

const runOf = ({ run, session, state, order, n, target, startedAt }: WorkAttempt, key: string): AgentRun => ({
  id: run, session, requestId: null, issue: null, document: null, state, agent: target.agent, model: target.model, requestedModel: target.model, machine: state === 'queued' ? null : target.machine, requestedMachine: target.machine, queuedReason: null, queuedCause: null,
  stopRequested: false, interrupted: false, lostWhile: null, sources: [], agentSessionId: null, question: state === 'waiting_input' ? QUESTION : null, text: null, error: null, reason: null, files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0,
  createdAt: startedAt, claimedAt: state === 'queued' ? null : startedAt, lostAt: null, endedAt: null, saving: false, notKept: false, work: { action: 'build', order, key, attempt: n },
})

const noteOf = (order: WorkOrder): string => `This one isn’t met yet: ${order.criteria[0]?.text ?? order.title}`

const reviewOf = (order: WorkOrder, attempt: WorkAttempt, decision: WorkReview['decision'], day: number): WorkReview => ({
  id: attempt.review!, order: order.id, attempt: attempt.id, n: attempt.n, decision, findings: decision === 'accepted' ? [] : ['defect'], note: decision === 'accepted' ? '' : noteOf(order),
  criteria: order.criteria.map(({ id }, i) => ({ id, verdict: decision === 'changes_requested' && i === 0 ? 'unmet' : 'met' })), unproved: [], proposal: null, guidance: null, at: at(day, `0${attempt.n}:40`), by: ME,
})

function deliveryOf(order: WorkOrder, attempt: WorkAttempt, state: WorkDelivery['state'], { day, pull }: Story): WorkDelivery {
  const { branch, head } = attempt.evidence!
  const failed = state === 'failed'
  return {
    id: `dlv-${order.id}-1`, order: order.id, attempt: attempt.id, n: 1, run: `run-${order.id}-deliver-1`, state, repository: REPOSITORY, branch, head: head!,
    pullRequest: pull ? { url: `https://${REPOSITORY}/pull/${pull.number}`, number: pull.number, title: `${order.key} ${order.title}`, branch, head: head!, state: pull.state, seenAt: at(day, '05:40') } : null,
    error: failed ? 'GitHub refused the push to this branch.' : null, reason: failed ? 'push_refused' : null, startedAt: at(day, '05:20'), endedAt: state === 'delivering' ? null : at(day, '05:22'),
  }
}

export const demoOrders = () => {
  const workOrders: WorkOrder[] = []
  const workAttempts: WorkAttempt[] = []
  const workReviews: WorkReview[] = []
  const workDeliveries: WorkDelivery[] = []
  for (const story of STORIES) {
    const { stage, day, attempts = 1 } = story
    const plain = orderOf(story)
    if (NEVER_BUILT.has(stage)) {
      workOrders.push(plain)
      continue
    }
    const accepted = ACCEPTED.has(stage)
    const own = Array.from({ length: attempts }, (_, i) => {
      const last = i === attempts - 1
      return attemptOf(plain, story, i + 1, last ? RUN_STATE[stage] ?? 'done' : 'done', !last || accepted || stage === 'changes_requested')
    })
    const latest = own.at(-1)!
    const delivering = DELIVERY_STATE[stage]
    const delivery = delivering && deliveryOf(plain, latest, delivering, story)
    workAttempts.push(...own)
    workReviews.push(...own.filter(one => one.review).map(one => reviewOf(plain, one, one === latest && accepted ? 'accepted' : 'changes_requested', day)))
    if (delivery) workDeliveries.push(delivery)
    workOrders.push({ ...plain, attempts, latestAttempt: latest.id, acceptedAttempt: accepted ? latest.id : null, latestDelivery: delivery?.id ?? null })
  }
  const agentRuns = workAttempts.filter(one => LIVE.has(one.state)).map(one => runOf(one, workOrders.find(order => order.id === one.order)!.key))
  return { workOrders, workAttempts, workReviews, workDeliveries, agentRuns, factoryPhases: PHASES }
}
