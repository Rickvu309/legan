import type { Block, Blueprint, Requirement, SpecRevision, SpecRevisionContent } from '../../../../shared/index.ts'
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

export const data = () => ({
  requirements: [
    requirement(1, REMIND, [6, 9], { revision: 2, revisionMark: markOf(REMIND) }),
    requirement(2, LATE_NOW, [7, 12], { revision: 1, revisionMark: markOf(LATE) }),
    requirement(3, EXPORT, [12, 12]),
  ],
  blueprints: [
    blueprint(1, JOB, 2, [{ id: 'rqm-1', revision: 2 }], 9),
    blueprint(2, REPORT, 1, [{ id: 'rqm-2', revision: 1 }], 10),
  ],
  factoryRevisions: [
    revision('requirement', { id: 'rqm-1', key: 'REQ-1' }, 1, { ...REMIND_FIRST, requirements: [] }, markOf(REMIND_FIRST), 8),
    revision('requirement', { id: 'rqm-1', key: 'REQ-1' }, 2, { ...REMIND, requirements: [] }, markOf(REMIND), 9),
    revision('requirement', { id: 'rqm-2', key: 'REQ-2' }, 1, { ...LATE, requirements: [] }, markOf(LATE), 10),
    revision('blueprint', { id: 'bpr-1', key: 'BP-1' }, 1, { ...JOB, criteria: [], requirements: [{ id: 'rqm-1', revision: 1 }] }, 'before', 8),
    revision('blueprint', { id: 'bpr-1', key: 'BP-1' }, 2, { ...JOB, criteria: [], requirements: [{ id: 'rqm-1', revision: 2 }] }, markOf(JOB), 9),
    revision('blueprint', { id: 'bpr-2', key: 'BP-2' }, 1, { ...REPORT, criteria: [], requirements: [{ id: 'rqm-2', revision: 1 }] }, markOf(REPORT), 10),
  ],
})
