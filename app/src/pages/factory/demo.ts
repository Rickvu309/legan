import type { Block, Blueprint, Requirement, SpecRevision, SpecRevisionContent, WorkAttempt, WorkCheck, WorkOrder, WorkReview } from '../../../../shared/index.ts'
import { demoOrders } from './demoOrders.ts'
import { comments, inTree, newBlueprints, newRequirements, suggestions } from './demoSpecs.ts'
import { tests } from './demoTests.ts'
import { feedbackData } from './demoFeedback.ts'
import { DEMO_TARGET } from './kit/fleet.ts'
import { markOf } from './kit/spec.ts'

const PROJECT = 'invoices'
const ME = 'mv'

const at = (day: number, time = '03:00') => `2027-01-${String(day).padStart(2, '0')}T${time}:00.000Z`
const text = (id: string, type: 'p' | 'h' | 'li', words: string): Block => ({ id, type, text: words })

const REMINDER_BODY = [
  text('r1', 'p', 'Clients pay late because nobody tells them the date is close. Send each client one email before an invoice is due, so finance stops chasing by hand.'),
  text('r2', 'h', 'How it works'),
  text('r3', 'li', 'The email goes out at 8:00 in the client’s time zone.'),
  text('r4', 'li', 'It names the invoice, the amount and the due date, and links to the invoice in the portal.'),
  text('r5', 'li', 'Finance can turn reminders off for one client.'),
]

const REMINDER_CRITERIA = [
  { id: 'c1', text: 'A client gets one email three days before the due date.' },
  { id: 'c2', text: 'No email goes out for an invoice that is paid or void.' },
  { id: 'c3', text: 'The email is in the client’s language, Vietnamese or English.' },
  { id: 'c4', text: 'Running the job twice on the same day sends nothing new.' },
]

const JOB_BODY = [
  text('b1', 'p', 'A job runs every hour. It picks the invoices whose client is at 8:00 now and whose due date is three days away, and sends one email for each.'),
  text('b2', 'h', 'Data'),
  text('b3', 'li', 'A new table, reminders, holds the invoice, the kind and the sent time. Invoice and kind are unique together, so a second run can’t send twice.'),
  text('b4', 'h', 'Choices'),
  text('b5', 'li', 'The row is written before the email is sent. A crash loses one reminder rather than sending two.'),
]

type Spec = Pick<Requirement, 'title' | 'body' | 'criteria'>

const requirement = (n: number, spec: Spec, days: [number, number], kept: Partial<Requirement> = {}): Requirement => ({
  id: `rqm-${n}`, key: `REQ-${n}`, project: PROJECT, ...spec, revision: null, revisionMark: null, createdAt: at(days[0]), updatedAt: at(days[1]), ...kept,
})

const revision = (kind: SpecRevision['kind'], of: { id: string; key: string }, n: number, spec: { title: string; body: Block[]; criteria: Requirement['criteria']; requirements: SpecRevision['requirements'] }, mark: string, day: number): SpecRevisionContent => ({
  id: `${of.id}:${n}`, kind, of: of.id, key: of.key, project: PROJECT, n, title: spec.title, body: spec.body, criteria: spec.criteria, requirements: spec.requirements, mark, at: at(day, '04:00'), by: ME, cause: 'approved',
})

const REMIND = { title: 'Remind clients before an invoice is due', body: REMINDER_BODY, criteria: REMINDER_CRITERIA }
const REMIND_FIRST = { ...REMIND, criteria: REMINDER_CRITERIA.slice(0, 3) }
const LATE = { title: 'Show which clients pay late', body: [text('l1', 'p', 'Finance opens one page and sees who paid late in the last three months, and by how many days.')], criteria: [{ id: 'c1', text: 'The list is sorted by the longest delay first.' }] }
const LATE_NOW = { ...LATE, criteria: [...LATE.criteria, { id: 'c2', text: 'A client with no late payment is not on the list.' }] }
const EXPORT = { title: 'Xuất bảng đối chiếu công nợ cho kế toán của khách hàng', body: [], criteria: [] }

const JOB = { title: 'Send reminders from an hourly job', body: JOB_BODY, requirements: ['rqm-1'] }
const REPORT = { title: 'Late payment report', body: [text('p1', 'p', 'One query over paid invoices, grouped by client, cached for an hour.')], requirements: ['rqm-2'] }

const blueprint = (n: number, spec: Pick<Blueprint, 'title' | 'body' | 'requirements'>, revisionNow: number, pins: SpecRevision['requirements'], day: number): Blueprint => ({
  id: `bpr-${n}`, key: `BP-${n}`, project: PROJECT, ...spec, revision: revisionNow, revisionMark: markOf(spec), approved: { revision: revisionNow, at: at(day, '04:00'), by: ME, requirements: pins }, createdAt: at(day - 1), updatedAt: at(day),
})

const ORDER_BODY = [
  text('w1', 'p', 'Add the hourly job that picks invoices due in three days and sends one email for each.'),
  text('w2', 'li', 'Write the reminder row before the email is sent.'),
  text('w3', 'li', 'Use the email template that finance approved in December.'),
]

const order = (n: number, title: string, kept: Partial<WorkOrder> = {}): WorkOrder => ({
  id: `wor-${n}`, key: `WO-${n}`, project: PROJECT, title, body: ORDER_BODY, outOfScope: 'The page where finance turns reminders off.', criteria: REMINDER_CRITERIA.slice(0, 2), ready: true, repository: 'github.com/kestrel/client-portal', target: DEMO_TARGET,
  pins: { blueprint: { id: 'bpr-1', revision: 2 }, requirements: [{ id: 'rqm-1', revision: 2 }], at: at(10) }, stage: 'ready', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null, createdAt: at(10), updatedAt: at(10), ...kept,
})

const check = (name: string, status: WorkCheck['status'], durationMs: number, log: string | null = null): WorkCheck => ({ name, command: `npm run ${name.toLowerCase()}`, status, exitCode: status === 'passed' ? 0 : 1, durationMs, log })

const LISTED = { checks: [{ name: 'Types', command: 'npm run types' }, { name: 'Tests', command: 'npm run tests' }, { name: 'Lint', command: 'npm run lint' }] }
const NOT_REDACTED = { redacted: false }

const reminders = order(1, 'Send one reminder three days before the due date', { stage: 'changes_requested', attempts: 1, latestAttempt: 'wor-1:1' })

const firstAttempt: WorkAttempt = {
  id: 'wor-1:1', order: reminders.id, project: PROJECT, n: 1, run: 'run-wor-1-1', session: 'wo-wor-1', state: 'done', title: reminders.title, outOfScope: reminders.outOfScope, criteria: reminders.criteria, pins: reminders.pins!, repository: reminders.repository!,
  target: { machine: 'studio', machineName: 'Studio Mac', account: 'claude', accountLabel: 'm…v@kestrel.example', accountMachine: 'studio', accountMachineName: 'Studio Mac', agent: 'claude', model: null }, feedback: [], builtOn: null, ...LISTED,
  evidence: {
    repository: reminders.repository!, base: '4f1c9d2aa01', head: 'c70d2e94b1f', branch: 'legan/wo-1-attempt-1', patch: null, patchTruncated: false, ...NOT_REDACTED,
    files: [{ path: 'server/jobs/invoiceReminders.ts', change: 'added', added: 88, removed: 0 }, { path: 'server/jobs/invoiceReminders.test.ts', change: 'added', added: 51, removed: 0 }, { path: 'server/schedule.ts', change: 'modified', added: 7, removed: 1 }],
    checks: [check('Types', 'passed', 9000), check('Tests', 'passed', 48_000), check('Lint', 'failed', 4000, 'server/jobs/invoiceReminders.ts:2:10  error  ‘retry’ is never used\n\n1 problem')],
  },
  summary: 'Added an hourly job that emails a client three days before an invoice is due. Reminders are claimed in a new table, so a second run sends nothing.', error: null, reason: null, review: 'rvw-1', startedAt: at(11, '02:10'), endedAt: at(11, '02:24'),
}

const firstReview: WorkReview = {
  id: 'rvw-1', order: reminders.id, attempt: firstAttempt.id, n: 1, decision: 'changes_requested', findings: ['defect'], note: 'An invoice paid this morning still got the email. Filter on the status, and add a test for it.',
  criteria: [{ id: 'c1', verdict: 'met' }, { id: 'c2', verdict: 'unmet' }], unproved: [], proposal: null, guidance: null, at: at(11, '02:40'), by: ME,
}

const more = demoOrders()

export const data = () => {
  const tested = tests()
  return {
    ...more,
    ...tested,
    ...feedbackData(),
    workOrders: [reminders, order(2, 'Let finance turn reminders off for one client'), ...more.workOrders, ...tested.workOrders],
    workAttempts: [firstAttempt, ...more.workAttempts],
    workReviews: [firstReview, ...more.workReviews],
    workDeliveries: [...more.workDeliveries, ...tested.workDeliveries],
    requirements: [...inTree([
      requirement(1, REMIND, [6, 9], { revision: 2, revisionMark: markOf(REMIND) }),
      requirement(2, LATE_NOW, [7, 12], { revision: 1, revisionMark: markOf(LATE) }),
      requirement(3, EXPORT, [12, 12]),
    ]), ...newRequirements()],
    blueprints: [...inTree([
      blueprint(1, JOB, 2, [{ id: 'rqm-1', revision: 2 }], 9),
      blueprint(2, REPORT, 1, [{ id: 'rqm-2', revision: 1 }], 10),
    ]), ...newBlueprints()],
    factoryComments: comments(),
    factorySuggestions: suggestions(),
    factoryRevisions: [
      revision('requirement', { id: 'rqm-1', key: 'REQ-1' }, 1, { ...REMIND_FIRST, requirements: [] }, markOf(REMIND_FIRST), 8),
      revision('requirement', { id: 'rqm-1', key: 'REQ-1' }, 2, { ...REMIND, requirements: [] }, markOf(REMIND), 9),
      revision('requirement', { id: 'rqm-2', key: 'REQ-2' }, 1, { ...LATE, requirements: [] }, markOf(LATE), 10),
      revision('blueprint', { id: 'bpr-1', key: 'BP-1' }, 1, { ...JOB, criteria: [], requirements: [{ id: 'rqm-1', revision: 1 }] }, 'before', 8),
      revision('blueprint', { id: 'bpr-1', key: 'BP-1' }, 2, { ...JOB, criteria: [], requirements: [{ id: 'rqm-1', revision: 2 }] }, markOf(JOB), 9),
      revision('blueprint', { id: 'bpr-2', key: 'BP-2' }, 1, { ...REPORT, criteria: [], requirements: [{ id: 'rqm-2', revision: 1 }] }, markOf(REPORT), 10),
    ],
  }
}
