import type { Doc, DocumentVersion, Issue, Label, LabelMeta, Project, ProjectFile, Slide, Synced } from '../../../shared/index.ts'
import { data as seeded } from './demoSeed.ts'

type Rows = Pick<Synced, 'issues' | 'labels' | 'labelMeta' | 'projects' | 'documents' | 'agentSessions'> & Pick<Partial<Synced>, 'documentVersions'>

const LABELS: Label[] = [
  { id: 'contract', name: 'Contract', color: '#6B7FA8' },
  { id: 'tax', name: 'Tax', color: '#B5884F' },
]

const LABEL_META: Record<string, LabelMeta> = {
  contract: { description: 'Contracts, agreements and engagement letters', issues: 7, applied: 'Jan 6', created: 'Dec 8', order: 9 },
  tax: { description: 'Tax filings, finalisation and advice', issues: 12, applied: 'Jan 10', created: 'Dec 8', order: 10 },
}

const PROJECTS: Project[] = [
  { id: 'mekong-dd', name: 'Lúa Nắng Foods due diligence', team: 'cl', health: 'On track', priority: 'high', lead: 'tn', target: 'Feb 28', issues: 4, progress: 40, status: 'active', initiative: null, summary: 'Legal and financial due diligence before Lúa Nắng Foods buys the Long An factory.',
    description: 'Thảo leads the engagement. Lan covers land and licences, Hải covers tax. Legan drafts each report section from the data room for review.',
    members: ['tn', 'ln', 'hp', 'mv'], resources: ['mekong-dd-memo'],
    milestones: [{ id: 'm1', name: 'Scope agreed', date: 'Jan 9', done: true, count: 1, total: 1 }, { id: 'm2', name: 'Draft report to client', date: 'Feb 20', done: false, count: 1, total: 3 }, { id: 'm3', name: 'Final report', date: 'Feb 28', done: false, count: 0, total: 1 }],
    activity: [{ id: 'pa1', text: 'Thảo linked Lúa Nắng Foods: due diligence scope', time: 'Jan 9', who: 'tn' }],
  },
  { id: 'cit-2026', name: '2026 tax finalisation', team: 'fin', health: 'At risk', priority: 'high', lead: 'hp', target: 'Mar 31', issues: 3, progress: 20, status: 'active', initiative: null, summary: 'File the 2026 corporate income tax finalisation for six retainer clients by Mar 31.',
    description: 'Hải prepares each return from the client’s trial balance. Legan drafts the checklist and flags missing documents.',
    members: ['hp', 'mv'], resources: ['cit-checklist'],
    milestones: [{ id: 'm1', name: 'Trial balances received', date: 'Jan 31', done: false, count: 2, total: 6 }, { id: 'm2', name: 'Returns filed', date: 'Mar 31', done: false, count: 0, total: 6 }],
    activity: [{ id: 'pa1', text: 'Hải linked CIT finalisation checklist 2026', time: 'Jan 8', who: 'hp' }],
  },
  { id: 'lotus-licence', name: 'Lotus Hotels: Đà Nẵng licensing', team: 'cl', health: 'On track', priority: 'medium', lead: 'tn', target: 'Apr 15', issues: 2, progress: 50, status: 'planned', initiative: null, summary: 'Map every licence Lotus Hotels needs to open its Đà Nẵng hotel.',
    description: 'Thảo maps the licences and the order to apply for them. The client applies; we review each filing.',
    members: ['tn', 'mv'], resources: [],
    milestones: [{ id: 'm1', name: 'Engagement letter signed', date: 'Jan 8', done: true, count: 1, total: 1 }, { id: 'm2', name: 'Licence map delivered', date: 'Jan 30', done: false, count: 0, total: 1 }],
    activity: [{ id: 'pa1', text: 'Thảo signed the engagement letter', time: 'Jan 8', who: 'tn' }],
  },
]

const ISSUES: Issue[] = [
  { id: 'ADV-79', created: 'Jan 4', team: 'mkt', title: 'Invite clients to the Jan 19 briefing', status: 'in-progress', priority: 'low', assignee: 'hp', creator: 'hp', labels: ['event'], project: 'q1-webinar', due: 'Jan 14', dueSort: 14 },
  { id: 'ADV-81', created: 'Jan 5', team: 'mkt', title: 'Prepare the Vietnamese version of the alert', status: 'in-review', priority: 'medium', assignee: 'ln', creator: 'mv', labels: ['email'], project: 'q1-launch', due: 'Jan 15', dueSort: 15 },
  { id: 'CL-17', created: 'Jan 6', team: 'cl', title: 'Review the Lúa Nắng Foods share purchase agreement', status: 'in-progress', priority: 'high', assignee: 'mv', creator: 'tn', labels: ['contract'], project: 'mekong-dd', due: 'Jan 20', dueSort: 20 },
  { id: 'CL-18', created: 'Jan 7', team: 'cl', title: 'Request the 2024 to 2026 audited accounts', status: 'todo', priority: 'medium', assignee: 'tn', creator: 'tn', labels: ['brief'], project: 'mekong-dd', due: 'Jan 21', dueSort: 21 },
  { id: 'CL-19', created: 'Jan 8', team: 'cl', title: 'Check land use rights for the Long An factory', status: 'in-progress', priority: 'high', assignee: 'ln', creator: 'tn', labels: ['brief'], project: 'mekong-dd', due: 'Jan 24', dueSort: 24 },
  { id: 'CL-20', created: 'Jan 9', team: 'cl', title: 'Draft the due diligence report outline', status: 'backlog', priority: 'medium', assignee: 'ln', creator: 'tn', labels: ['report'], project: 'mekong-dd', due: 'Feb 6', dueSort: 37 },
  { id: 'CL-21', created: 'Jan 4', team: 'cl', title: 'Sign the engagement letter with Lotus Hotels', status: 'done', priority: 'medium', assignee: 'tn', creator: 'tn', labels: ['contract'], project: 'lotus-licence', due: 'Jan 8', dueSort: 8 },
  { id: 'CL-22', created: 'Jan 12', team: 'cl', title: 'Map the hotel licences needed in Đà Nẵng', status: 'todo', priority: 'medium', assignee: 'mv', creator: 'tn', labels: ['brief'], project: 'lotus-licence', due: 'Jan 30', dueSort: 30 },
  { id: 'FIN-33', created: 'Jan 3', team: 'fin', title: 'Send the January retainer invoices', status: 'in-progress', priority: 'medium', assignee: 'hp', creator: 'hp', labels: ['invoice'], project: 'invoices', due: 'Jan 16', dueSort: 16 },
  { id: 'FIN-34', created: 'Dec 29', team: 'fin', title: 'Reconcile December retainer payments', status: 'done', priority: 'low', assignee: 'hp', creator: 'hp', labels: ['invoice'], project: 'invoices', due: 'Jan 7', dueSort: 7 },
  { id: 'FIN-35', created: 'Jan 5', team: 'fin', title: 'Collect 2026 trial balances from six clients', status: 'in-progress', priority: 'high', assignee: 'hp', creator: 'hp', labels: ['tax'], project: 'cit-2026', due: 'Jan 31', dueSort: 31 },
  { id: 'FIN-36', created: 'Jan 8', team: 'fin', title: 'Draft the CIT finalisation checklist', status: 'todo', priority: 'medium', assignee: 'mv', creator: 'mv', labels: ['tax'], project: 'cit-2026', due: 'Jan 23', dueSort: 23 },
  { id: 'FIN-37', created: 'Jan 10', team: 'fin', title: 'File the Q4 VAT return for Sếu Giấy Trading', status: 'todo', priority: 'urgent', assignee: 'hp', creator: 'hp', labels: ['tax'], project: 'cit-2026', due: 'Jan 20', dueSort: 20 },
  { id: 'OPS-9', created: 'Jan 6', team: 'ops', title: 'Renew the professional indemnity insurance', status: 'todo', priority: 'medium', assignee: 'mv', creator: 'mv', labels: [], project: null, due: 'Jan 31', dueSort: 31 },
  { id: 'OPS-10', created: 'Jan 9', team: 'ops', title: 'Update the client data retention policy', status: 'backlog', priority: 'low', assignee: 'tn', creator: 'tn', labels: [], project: null, due: null, dueSort: null },
]

const FILES: ProjectFile[] = [
  { id: 'f-clients', name: 'Danh sách khách hàng T1-2027.csv', kind: 'xlsx', size: 41984, addedAt: '2027-01-12', addedBy: 'ln', usedByLegan: true, excerpt: ['Client,Contact,Email,Language,Status', 'Lotus Hotels,Mai Tran,mai@lotus.example,EN,Active', 'Sếu Giấy Trading,An Vo,an@clay.example,VI,Active'] },
  { id: 'f-results', name: '2025 tax alert results.pdf', kind: 'pdf', size: 524288, addedAt: '2027-01-08', addedBy: 'mv', usedByLegan: true, excerpt: ['2025 tax finalisation alert: results', 'Sent to 236 clients on Jan 14, 2025. 97 opened, 18 booked a follow-up call.'] },
  { id: 'f-fees', name: 'Biểu phí tư vấn 2027.xlsx', kind: 'xlsx', size: 88064, addedAt: '2027-01-05', addedBy: 'hp', usedByLegan: false, excerpt: ['Service\tFee (VND)', 'CIT finalisation review\t25,000,000', 'Tax briefing seat\t1,500,000'] },
]

const BODIES: Record<string, [string, string][]> = {
  'mekong-dd-memo': [['Scope', 'Legal, tax and land due diligence on the Long An factory before Lúa Nắng Foods signs the share purchase agreement.'], ['Out of scope', 'Environmental testing and IT systems. The client has hired specialists for both.'], ['Timeline', 'Data room opens Jan 15. Draft report to the client by Feb 20.']],
  'cit-checklist': [['From the client', 'Trial balance, fixed asset register, related-party contracts, payroll summary.'], ['Our checks', 'Deductible expenses, transfer pricing disclosure, losses carried forward.'], ['Deadline', 'File by Mar 31, 2027. Hải signs off each return.']],
  'tax-alert-email': [['Subject', '2026 tax finalisation: what to prepare by Mar 31'], ['Email', 'Your 2026 tax finalisation is due Mar 31. Our guide lists the three changes that matter and the documents to prepare.'], ['Next step', 'Reply to this email if you want us to review your draft return.']],
  'launch-readiness': [['Summary', 'The tax alert is ready to send on Jan 15 once Tuấn approves revision 2.'], ['Client list', '248 active clients included. 12 unsubscribed contacts excluded. 3 bounced last quarter and need new addresses.'], ['Open items', 'The Vietnamese version is in review with Lan (ADV-81). Final approval sits with Tuấn (ADV-93).'], ['Sources', 'Tax alert brief, revision 3. Danh sách khách hàng T1-2027.csv. Last year’s alert results.']],
}

const body = (id: string) => BODIES[id]!.flatMap(([title, text], i) => [{ id: `${id}-h${i}`, type: 'h' as const, text: title }, { id: `${id}-p${i}`, type: 'p' as const, text }])

const SOURCES = [
  { id: 'mekong-dd-memo', title: 'Lúa Nắng Foods: due diligence scope', project: 'mekong-dd', owner: 'tn', updated: 'Jan 9', group: 'week' },
  { id: 'cit-checklist', title: 'CIT finalisation checklist 2026', project: 'cit-2026', owner: 'hp', updated: 'Jan 8', group: 'earlier' },
].map((d): Doc => ({ ...d, visibility: 'Restricted', revision: 1, body: body(d.id), revisions: [{ n: 1, who: d.owner, date: d.updated + ', 2027', body: body(d.id) }] }))

const slide = (id: string, layout: Slide['layout'], title: string, text: string, extra?: Partial<Slide>): Slide => ({ id, layout, title, body: text, notes: '', source: '', ...extra })
const SLIDES = [
  slide('plan-1', 'title', 'Tax alert plan', 'Kestrel Co, January 2027'),
  slide('plan-2', 'action', 'Send one clear alert on Jan 15, then answer questions at the Jan 19 briefing', 'One email to 248 active clients\nEnglish and Vietnamese versions\nBriefing slides reuse the alert’s three changes'),
  slide('plan-3', 'chart', 'Last year’s alert turned one in five opens into a follow-up call', '', { chart: { label: 'Clients', unit: '', series: [{ label: 'Sent', value: 236 }, { label: 'Opened', value: 97 }, { label: 'Booked a call', value: 18 }] }, source: '2025 alert results' }),
  slide('plan-4', 'action', 'The decision we need today', 'Approve revision 2 so the alert goes out at 9:00 AM ICT on Jan 15'),
]

const MADE = { team: 'mkt', project: 'q1-launch', owner: null, pinned: false, createdBy: 'legan', updatedBy: 'legan', updated: 'Jan 13', group: 'week', visibility: 'Advisory' }

const EMAIL = 'tax-alert-email'
const DELIVERABLES: Doc[] = [
  { ...MADE, id: EMAIL, title: 'Tax alert email', revision: 2, updatedAt: '2027-01-13T08:54:00+07:00', body: body(EMAIL) },
  { ...MADE, id: 'launch-readiness', title: 'Tax alert readiness report', revision: 1, updatedAt: '2027-01-13T08:40:00+07:00', body: body('launch-readiness') },
  { ...MADE, id: 'q1-launch-plan', kind: 'deck', title: 'Tax alert plan', autoTitle: false, template: 'storyline', body: [], slides: SLIDES, updatedAt: '2027-01-13T08:45:00+07:00' },
  { ...MADE, id: 'mekong-dd-view', kind: 'deck', title: 'Lúa Nắng Foods: preliminary view on the Long An factory', autoTitle: false, team: 'cl', project: 'mekong-dd', visibility: 'Restricted', body: [], design: { format: 'airdesign-1', fold: {} }, updatedAt: '2027-01-13T08:30:00+07:00' },
]

const emailVersion = (n: number, run: string | null, at: string): DocumentVersion => ({
  id: `ver_${EMAIL}_${n}`, document: EMAIL, n, kind: 'document', reason: 'agent', by: 'legan', run, restoredFrom: null, rev: n, applied: true, kept: false, title: 'Tax alert email', bytes: 420, at,
})

function data(state: Rows): Rows {
  const drafting = state.agentSessions.find(session => session.id === 'email')
  const run = drafting?.runs.at(-1)
  const issues = [...state.issues, ...ISSUES]
  const labelMeta = Object.entries({ ...state.labelMeta, ...LABEL_META })
    .map(([id, meta]) => [id, { ...meta, seedCount: issues.filter(i => i.labels.includes(id)).length }])
  return {
    issues,
    labels: [...state.labels, ...LABELS],
    labelMeta: Object.fromEntries(labelMeta),
    projects: [...state.projects.map(p => p.id === 'q1-launch' ? { ...p, files: FILES } : p), ...PROJECTS],
    documents: [...state.documents, ...SOURCES, ...DELIVERABLES],
    agentSessions: state.agentSessions.map(session => session === drafting ? { ...session, document: EMAIL, documents: [EMAIL] } : session),
    documentVersions: [...state.documentVersions ?? [], ...run ? [emailVersion(1, null, run.startedAt!), emailVersion(2, run.id, run.endedAt ?? run.startedAt!)] : []],
  }
}

const fresh = (state: Rows): Pick<Rows, 'labels'> => ({ labels: state.labels.filter(l => !LABELS.some(extra => extra.id === l.id)) })

export const demo = { seeded: { data: seeded }, added: { data, fresh } }
