import type { Initiative, Project } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { deckTemplates } from './documents/deckTemplates.ts'
import { docGuidelines, docTemplates } from './documents/documentTemplates.ts'

const b = (id: string, type: string, text: string, extra?: Record<string, unknown>) => ({ id, type, text, ...extra })
const h = (id: string, text: string) => b(id, 'h', text)
const p = (id: string, text: string) => b(id, 'p', text)

const briefBlocks = (audience: string, rev: string) => [
  h(`${rev}-1`, 'Goal'),
  p(`${rev}-2`, 'Introduce Reviews to active customers. Help each person find the first task waiting for their approval.'),
  h(`${rev}-3`, 'Audience'),
  p(`${rev}-4`, audience),
  h(`${rev}-5`, 'What changed'),
  p(`${rev}-6`, 'Customers can check work in one list, ask for changes and approve a revision. Sending a message still requires a separate decision.'),
  h(`${rev}-7`, 'Delivery'),
  p(`${rev}-8`, 'Send Jan 15 at 9:00 AM ICT. Lan checks the audience. Tuấn approves and sends one email per customer.'),
]

const sections = (id: string, pairs: readonly (readonly [string, string])[]) => pairs.flatMap(([title, text], i) => [h(`${id}-h${i}`, title), p(`${id}-p${i}`, text)])

const docBodies: Record<string, [string, string][]> = {
  'brand-voice': [['Voice', 'Plain, warm and direct. Write the way a trusted advisor speaks to a client.'], ['Words to use', 'Say "review" and "approve". Avoid "synergy", "leverage" and exclamation marks.']],
  'customer-notes': [['List', '260 contacts on the list. 12 have unsubscribed.'], ['Open questions', 'Confirm the segment for customers who joined after Dec 1.']],
  'webinar-outline': [['Goal', 'Show customers how to review a task in the Jan 19 webinar.'], ['Agenda', 'Welcome, a live walkthrough of one review, questions.']],
  'review-notes': [['Notes', 'Lan checked the audience. The introduction should be one sentence.'], ['Next', 'Tuấn reads revision 2 before approving.']],
  'invoice-guide': [['Tone', 'Polite on the first reminder. Firm and specific on the third.'], ['Timing', 'Send the first reminder 3 days after the due date.']],
  'onboarding-checklist': [['Before kickoff', 'Contract signed. Billing contact confirmed. Shared folder created.'], ['After kickoff', 'Send the meeting summary within one working day.']],
  'q4-report': [['Results', 'Four campaigns sent. Open rate held at 41 percent.'], ['Lessons', 'Short subject lines worked best. Send on Tuesday mornings.']],
  'client-handbook': [['Working together', 'How we plan, review and deliver work for every client.'], ['Contacts', 'Thao Nguyen is the first contact for new clients.']],
  'writing-updates': [['Friday updates', 'Name the result, what changed since last week and what needs a decision.'], ['Risks', 'If a date moves, flag the new target and who needs to know.']],
  'email-review': [['Before sending', 'Confirm the sender, check the audience and review exclusions.'], ['Approval', 'Read the final draft and check every link before you approve.']],
  'meeting-notes': [['After a client call', 'Record the decisions, the next meeting and an owner for each open question.'], ['Sharing', 'Keep client details in the team project.']],
  'invoice-policy': [['Payment terms', 'Invoices are due 14 days after issue.'], ['Reminders', 'Hai approves every reminder before it is sent.']],
  'kickoff-notes': [['Attendees', 'Thao, Lan and two people from the client team.'], ['Decisions', 'Weekly check-in on Mondays. One shared folder.']],
  'client-letter': [['Letter', 'Dear Ms. Linh, thank you for a productive January. Here is what we agreed.']],
  'quarterly-wrap': [['Wrap-up', 'Q4 was our strongest quarter for customer email. Here are the three results that mattered.']],
  'tpl-invoice': [['Template', 'Hello {name}, invoice {number} for {amount} was due on {date}. Could you confirm when it will be paid?']],
  'tpl-followup': [['Template', 'Hi {name}, thank you for meeting today. Here is a summary and the next steps.']],
}

const mk = (id: string, over: Record<string, unknown>) => ({ id, owner: 'ln', updated: 'Jan 13', pinned: false, revision: 1, visibility: 'Restricted', ...over, body: sections(id, docBodies[id] || [['Notes', 'Start writing.']]) })

export const data = (state: AppState) => {
  const known = Object.fromEntries(state.documents.map(d => [d.id, d]))
  const extend = (id: string, over: Record<string, unknown>) => ({ ...known[id], visibility: 'Restricted', ...over })

  const q1 = extend('q1-brief', {
    team: 'mkt', revision: 3, issue: 'MKT-1',
    props: [['Audience', '248 active customers'], ['Excluded', '12 unsubscribed'], ['Send', 'Jan 15, 9:00 AM ICT'], ['Approver', 'Tuấn Đỗ'], ['Owner', 'Lan Nguyen']],
    usedBy: { title: 'Q1 launch email', revision: 2, note: 'Legan read this brief before drafting.' },
    access: [{ person: 'ln', role: 'Owner' }, { person: 'mv', role: 'Can edit' }],
    body: briefBlocks('260 contacts on the list. Exclude 12 who unsubscribed. Send to 248 active customers.', 'r3'),
    historyShow: ['Audience', 'Delivery'],
    revisions: [
      { n: 3, who: 'ln', date: 'Jan 12, 2027', body: briefBlocks('260 contacts on the list. Exclude 12 who unsubscribed. Send to 248 active customers.', 'r3') },
      { n: 2, who: 'mv', date: 'Jan 11, 2027', body: briefBlocks('Email everyone on the list of 260 contacts.', 'r2') },
      { n: 1, who: 'ln', date: 'Jan 8, 2027', body: briefBlocks('Email the list.', 'r1').filter(x => !['r1-5', 'r1-6'].includes(x.id)) },
    ],
  })

  const documents = state.documents.map(d => {
    if (d.id === 'q1-brief') return q1
    return {
      ...d, visibility: 'Restricted', revision: 1,
      body: sections(d.id, docBodies[d.id] || [['Notes', 'Start writing.']]),
      revisions: [{ n: 1, who: d.owner, date: d.updated + ', 2027', body: sections(d.id, docBodies[d.id] || [['Notes', 'Start writing.']]) }],
    }
  })
  const extra = [
    mk('writing-updates', { title: 'Writing project updates', owner: 'ln', updated: 'Jan 14', unlisted: true, visibility: 'Workspace' }),
    mk('email-review', { title: 'Email review checklist', owner: 'mv', updated: 'Jan 10', unlisted: true, visibility: 'Workspace' }),
    mk('meeting-notes', { title: 'Client meeting notes', owner: 'tn', updated: 'Dec 18', unlisted: true, visibility: 'Workspace' }),
    mk('client-handbook', { title: 'Client handbook', team: 'cl', owner: 'tn', updated: 'Jan 6', unlisted: true }),
    mk('invoice-policy', { title: 'Invoice policy', team: 'fin', owner: 'hp', updated: 'Dec 18', unlisted: true, access: [{ person: 'hp', role: 'Owner' }] }),
    mk('kickoff-notes', { title: 'Client kickoff notes', team: 'cl', owner: 'tn', updated: 'Jan 11', unlisted: true, visibility: 'Client work' }),
    mk('client-letter', { title: 'January client letter', owner: 'mv', updated: 'Jan 10', unlisted: true, visibility: 'Only you' }),
    mk('quarterly-wrap', { title: 'Quarterly wrap-up', team: 'mkt', owner: 'ln', updated: 'Dec 18', unlisted: true, visibility: 'Marketing' }),
    mk('tpl-invoice', { title: 'Invoice reminder', team: 'fin', owner: 'hp', updated: 'Jan 6', unlisted: true, visibility: 'Finance' }),
    mk('tpl-followup', { title: 'Meeting follow-up', team: 'cl', owner: 'mv', updated: 'Jan 10', unlisted: true, visibility: 'Client work' }),
  ].map(d => ({ ...d, revisions: [{ n: 1, who: d.owner, date: d.updated + ', 2027', body: d.body }] }))

  const library = [
    { id: 'lib-1', doc: 'q1-brief', group: 'Project files' }, { id: 'lib-2', doc: 'kickoff-notes', group: 'Project files' },
    { id: 'lib-3', doc: 'client-letter', group: 'Writing samples', kind: 'mail' }, { id: 'lib-4', doc: 'quarterly-wrap', group: 'Writing samples', kind: 'mail' },
    { id: 'lib-5', doc: 'tpl-invoice', group: 'Templates', kind: 'template' }, { id: 'lib-6', doc: 'tpl-followup', group: 'Templates', kind: 'template' },
  ]

  const projectExtra: Record<string, Partial<Project>> = {
    'q1-launch': {
      summary: 'Introduce Reviews to 248 active customers on Jan 15.',
      description: 'Lan leads the launch. Legan drafts the email from the approved brief, and Tuấn Đỗ approves every message before it is sent.',
      members: ['mv', 'ln', 'hp', 'tn'], resources: ['q1-brief', 'customer-notes'],
      milestones: [
        { id: 'm1', name: 'Brief and budget', date: 'Jan 12', done: true, count: 2, total: 2 },
        { id: 'm2', name: 'Both reviewers approve', date: 'Jan 15', done: false, count: 0, total: 2 },
        { id: 'm3', name: 'Launch sent', date: 'Jan 15', done: false, count: 0, total: 2 },
        { id: 'm4', name: 'Report shared', date: 'Jan 22', done: false, count: 0, total: 2 },
      ],
      activity: [
        { id: 'pa1', text: 'Tuấn Đỗ moved MKT-1 to In Review', time: 'Today, 8:54 AM', who: 'mv' },
        { id: 'pa2', text: 'Legan prepared revision 2 of the launch email', time: 'Today, 8:54 AM', who: 'legan' },
        { id: 'pa3', text: 'Lan posted a project update', time: 'Jan 13', who: 'ln' },
        { id: 'pa4', text: 'Lan linked Q1 launch brief, revision 3', time: 'Jan 12', who: 'ln' },
      ],
    },
    'q1-webinar': {
      summary: 'Teach customers to review a task in the Jan 19 webinar.', description: 'Hai runs the webinar. Lan reviews the slides.',
      members: ['hp', 'ln', 'mv'], resources: ['webinar-outline'],
      milestones: [{ id: 'm1', name: 'Outline approved', date: 'Jan 14', done: false, count: 1, total: 2 }, { id: 'm2', name: 'Webinar held', date: 'Jan 19', done: false, count: 0, total: 2 }],
      activity: [{ id: 'pa1', text: 'Hai linked Q1 webinar outline', time: 'Jan 13', who: 'hp' }],
    },
    'brand-voice': {
      summary: 'Refresh how every customer message sounds.', description: 'Lan updates the guide. Every template gets one pass.',
      members: ['ln', 'mv'], resources: ['brand-voice'],
      milestones: [{ id: 'm1', name: 'Guide drafted', date: 'Dec 18', done: true, count: 4, total: 4 }, { id: 'm2', name: 'Templates updated', date: 'Mar 2', done: false, count: 2, total: 4 }],
      activity: [{ id: 'pa1', text: 'Lan updated the Brand voice guide', time: 'Dec 18', who: 'ln' }],
    },
    invoices: {
      summary: 'Remind customers about open invoices.', description: 'Hai drafts every reminder with Legan and approves it before it is sent.',
      members: ['hp', 'mv'], resources: ['invoice-guide'],
      milestones: [{ id: 'm1', name: 'Reminders drafted', date: 'Jan 15', done: false, count: 1, total: 2 }, { id: 'm2', name: 'All invoices paid', date: 'Jan 31', done: false, count: 0, total: 2 }],
      activity: [{ id: 'pa1', text: 'Hai posted a project update', time: 'Jan 10', who: 'hp' }],
    },
    onboarding: {
      summary: 'One guide that every new client receives.', description: 'Thao writes the guide from the kickoff notes.',
      members: ['tn', 'mv'], resources: ['onboarding-checklist'],
      milestones: [{ id: 'm1', name: 'Guide drafted', date: 'Jan 31', done: false, count: 0, total: 2 }, { id: 'm2', name: 'First client onboarded', date: 'Feb 14', done: false, count: 0, total: 1 }],
      activity: [{ id: 'pa1', text: 'Thao posted a project update', time: 'Jan 11', who: 'tn' }],
    },
  }
  const projects = state.projects.map(pr => ({ ...pr, ...projectExtra[pr.id] }))

  const initiativeExtra: Record<string, Partial<Initiative>> = {
    'q1-growth': {
      summary: 'Grow active customers through the launch, the webinar and a clearer brand voice.',
      description: 'Every project here ships customer-facing work. Drafts are prepared by Legan and approved by a named person before anything is sent.',
      activity: [{ id: 'ia1', who: 'mv', text: 'Tuấn posted an initiative update', time: 'Jan 13' }, { id: 'ia2', who: 'ln', text: 'Lan added Q1 launch', time: 'Jan 5' }, { id: 'ia3', who: 'hp', text: 'Hai added Q1 webinar', time: 'Jan 5' }],
    },
    collections: { summary: 'Get every open invoice paid sooner.', description: 'Reminders go out on a schedule and Hai approves each one.', activity: [{ id: 'ia1', who: 'hp', text: 'Hai added Invoice follow-ups', time: 'Jan 6' }] },
    'client-experience': { status: 'active', summary: 'Make the first month with a client easy.', description: 'One onboarding guide and one weekly summary.', activity: [{ id: 'ia1', who: 'tn', text: 'Thao added Client onboarding guide', time: 'Jan 4' }] },
  }
  const initiatives = state.initiatives.map(i => ({ ...i, ...initiativeExtra[i.id] }))

  const updates = [
    { id: 'u-1', kind: 'project', target: 'q1-launch', who: 'ln', date: 'Jan 13', health: 'On track', style: 'plain', lines: ['The brief is final. Tuấn will prepare the email on launch day.', 'Tuấn plans to send it manually on Jan 15 at 9:00 AM ICT.'], summary: 'Tuấn plans to send it manually on Jan 15 at 9:00 AM ICT.', links: [] },
    { id: 'u-2', kind: 'project', target: 'q1-launch', who: 'ln', date: 'Jan 11', health: 'On track', style: 'plain', lines: ['Brief revision 2 is out for comments. Budget approved.', 'Customer list export is in progress.'], summary: 'Brief revision 2 is out for comments. Budget approved.', links: [] },
    { id: 'u-3', kind: 'project', target: 'onboarding', who: 'tn', date: 'Jan 11', health: 'At risk', style: 'plain', lines: ['Two contracts wait for signature. Kickoff may move a week.'], summary: 'Two contracts wait for signature. Kickoff may move a week.', links: [] },
    { id: 'u-4', kind: 'project', target: 'invoices', who: 'hp', date: 'Jan 10', health: 'At risk', style: 'plain', lines: ['Twelve of fourteen invoices are paid. Reminders are drafted.'], summary: 'Twelve of fourteen invoices are paid. Reminders are drafted.', links: [] },
    { id: 'u-5', kind: 'initiative', target: 'q1-growth', who: 'mv', date: 'Jan 13', health: 'On track', style: 'plain', lines: ['Launch and webinar are on schedule. Brand voice is in final review.', 'No blockers. Next review on Jan 20.'], summary: 'Launch and webinar are on schedule.', links: [] },
  ]
  const drafts = {
    'q1-launch': { health: 'On track', by: 'legan', author: 'ln', lines: ['Brief revision 3 was approved Jan 12.', 'I’m checking the list of 248 recipients. We excluded 12 who unsubscribed.', 'Tuấn will review revision 2 and send it at 9:00 AM ICT on Jan 15.'], links: [{ type: 'issue', id: 'MKT-1' }, { type: 'doc', id: 'q1-brief' }] },
  }

  return {
    documents: [...documents, ...extra], deletedDocuments: [],
    projects, initiatives, library, updates, drafts,
    pins: ['q1-brief', 'client-handbook', 'invoice-policy'],
    homeDocumentViews: {}, workspaceSnapshots: {},
    ...templateData(),
    workspaces: [
      { id: 'kestrelco', name: 'Kestrel Co', initials: 'KC', note: 'Admin, 4 people' },
      { id: 'personal', name: 'Personal', initials: 'TD', note: 'Only you' },
    ],
  }
}

const templateData = () => ({ documentTemplates: docTemplates, documentGuidelines: docGuidelines, deckTemplates: deckTemplates(), projectUploads: [] })

export function fresh(state: AppState) {
  const { id, name, initials } = state.workspace
  return { library: [], updates: [], drafts: {}, pins: [], deletedDocuments: [], homeDocumentViews: {}, workspaceSnapshots: {},
    ...templateData(),
    workspaces: [{ id, name, initials }, ...(available('localWorkspace') ? state.workspaces.filter(w => w.id !== id && w.id === 'personal') : [])] }
}
