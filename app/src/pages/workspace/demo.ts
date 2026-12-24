import type { Initiative, Project, ProjectHistory } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

const b = (id: string, type: string, text: string, extra?: Record<string, unknown>) => ({ id, type, text, ...extra })
const h = (id: string, text: string) => b(id, 'h', text)
const p = (id: string, text: string) => b(id, 'p', text)

const briefBlocks = (audience: string, rev: string) => [
  h(`${rev}-1`, 'Goal'),
  p(`${rev}-2`, 'Tell active clients what changes in the 2026 corporate income tax finalisation and what to prepare before Mar 31.'),
  h(`${rev}-3`, 'Audience'),
  p(`${rev}-4`, audience),
  h(`${rev}-5`, 'What changed'),
  p(`${rev}-6`, 'The finalisation is due Mar 31, 2027. Rules for deductible expenses and related-party costs changed, and the alert explains each change with an example.'),
  h(`${rev}-7`, 'Delivery'),
  p(`${rev}-8`, 'Send Jan 15 at 9:00 AM ICT. Lan checks the client list. Tuấn approves and sends one email per client.'),
]

const sections = (id: string, pairs: readonly (readonly [string, string])[]) => pairs.flatMap(([title, text], i) => [h(`${id}-h${i}`, title), p(`${id}-p${i}`, text)])

const docBodies: Record<string, [string, string][]> = {
  'brand-voice': [['Voice', 'Plain, warm and direct. Write the way a trusted advisor speaks to a client.'], ['Words to use', 'Lead with the answer, then the legal basis. Write Vietnamese terms in full on first use, for example thuế thu nhập doanh nghiệp (CIT).']],
  'customer-notes': [['List', '260 client contacts on the list. 12 have unsubscribed.'], ['Open questions', 'Confirm whether clients signed after Dec 1 get the English or the Vietnamese version.']],
  'webinar-outline': [['Goal', 'Walk clients through the finalisation changes at the Jan 19 briefing.'], ['Agenda', 'What changed in the CIT rules, a worked example for a trading company, the filing checklist, questions.']],
  'review-notes': [['Notes', 'Lan checked the client list. The introduction should be one sentence.'], ['Next', 'Tuấn reads revision 2 before approving.']],
  'invoice-guide': [['Tone', 'Polite on the first reminder. Firm and specific on the third.'], ['Timing', 'Send the first reminder 3 days after the due date.']],
  'onboarding-checklist': [['Before kickoff', 'Engagement letter signed. Conflict check cleared. Billing contact confirmed.'], ['After kickoff', 'Send the meeting summary within one working day.']],
  'q4-report': [['Results', 'Four client alerts sent. 41 percent of clients opened them, and 18 booked a follow-up call.'], ['Lessons', 'Alerts that named a deadline in the subject were opened most. Send on Tuesday mornings.']],
  'client-handbook': [['Working together', 'How we plan, review and deliver work for every client.'], ['Contacts', 'Thảo Nguyễn is the first contact for new clients.']],
  'writing-updates': [['Friday updates', 'Name the result, what changed since last week and what needs a decision.'], ['Risks', 'If a date moves, flag the new target and who needs to know.']],
  'email-review': [['Before sending', 'Confirm the sender, check the audience and review exclusions.'], ['Approval', 'Read the final draft and check every link before you approve.']],
  'meeting-notes': [['After a client call', 'Record the decisions, the next meeting and an owner for each open question.'], ['Sharing', 'Keep client details in the team project.']],
  'invoice-policy': [['Payment terms', 'Invoices are due 14 days after issue.'], ['Reminders', 'Hải approves every reminder before it is sent.']],
  'kickoff-notes': [['Attendees', 'Thảo, Lan and two people from the client team.'], ['Decisions', 'Weekly check-in on Mondays. One shared folder.']],
  'client-letter': [['Letter', 'Kính gửi chị Linh, thank you for a productive January. Here is what we agreed and the documents we still need.']],
  'quarterly-wrap': [['Wrap-up', 'Q4 was our busiest quarter for client alerts. Here are the three results that mattered.']],
  'tpl-invoice': [['Template', 'Hello {name}, invoice {number} for {amount} was due on {date}. Could you confirm when it will be paid?']],
  'tpl-followup': [['Template', 'Hi {name}, thank you for meeting today. Here is a summary and the next steps.']],
}

const mk = (id: string, over: Record<string, unknown>) => ({ id, owner: 'ln', updated: 'Jan 13', pinned: false, revision: 1, visibility: 'Restricted', ...over, body: sections(id, docBodies[id] || [['Notes', 'Start writing.']]) })

type HistoryRow = readonly [day: string, done: number, active: number, todo: number]

const HISTORY: Record<string, readonly HistoryRow[]> = {
  'q1-launch': [['2026-12-18', 0, 0, 1], ['2026-12-22', 0, 1, 0], ['2027-01-03', 0, 1, 1], ['2027-01-04', 0, 1, 3], ['2027-01-05', 0, 2, 4], ['2027-01-06', 0, 2, 5], ['2027-01-07', 1, 2, 5], ['2027-01-09', 1, 3, 5], ['2027-01-12', 2, 3, 4], ['2027-01-14', 2, 4, 3]],
  'q1-webinar': [['2027-01-04', 0, 0, 1], ['2027-01-08', 0, 0, 2], ['2027-01-11', 0, 1, 1]],
  invoices: [['2026-12-29', 0, 0, 1], ['2027-01-02', 0, 1, 1], ['2027-01-03', 0, 1, 2], ['2027-01-07', 1, 0, 2], ['2027-01-09', 1, 1, 1]],
  onboarding: [['2026-12-20', 0, 0, 1], ['2026-12-28', 0, 1, 0], ['2027-01-08', 1, 0, 0], ['2027-01-10', 1, 0, 1], ['2027-01-12', 1, 1, 0]],
  'mekong-dd': [['2027-01-06', 0, 0, 1], ['2027-01-07', 0, 1, 1], ['2027-01-08', 0, 1, 2], ['2027-01-09', 0, 1, 3], ['2027-01-13', 0, 2, 2]],
  'cit-2026': [['2027-01-05', 0, 0, 1], ['2027-01-08', 0, 0, 2], ['2027-01-10', 0, 0, 3], ['2027-01-12', 0, 1, 2]],
  'lotus-licence': [['2027-01-04', 0, 1, 0], ['2027-01-08', 1, 0, 0], ['2027-01-12', 1, 0, 1]],
}

const projectHistory: ProjectHistory = Object.fromEntries(Object.entries(HISTORY).map(([id, rows]) => [id, rows.map(([day, done, active, todo]) => ({ day, done, active, todo }))]))

export const data = (state: AppState) => {
  const known = Object.fromEntries(state.documents.map(d => [d.id, d]))
  const extend = (id: string, over: Record<string, unknown>) => ({ ...known[id], visibility: 'Restricted', ...over })

  const q1 = extend('q1-brief', {
    team: 'mkt', revision: 3, issue: 'ADV-1',
    props: [['Audience', '248 active clients'], ['Excluded', '12 unsubscribed'], ['Send', 'Jan 15, 9:00 AM ICT'], ['Approver', 'Tuấn Đỗ'], ['Owner', 'Lan Nguyễn']],
    usedBy: { title: 'Tax alert email', revision: 2, note: 'Legan read this brief before drafting.' },
    access: [{ person: 'ln', role: 'Owner' }, { person: 'mv', role: 'Can edit' }],
    body: briefBlocks('260 client contacts on the list. Exclude 12 who unsubscribed. Send to 248 active clients.', 'r3'),
    historyShow: ['Audience', 'Delivery'],
    revisions: [
      { n: 3, who: 'ln', date: 'Jan 12, 2027', body: briefBlocks('260 client contacts on the list. Exclude 12 who unsubscribed. Send to 248 active clients.', 'r3') },
      { n: 2, who: 'mv', date: 'Jan 11, 2027', body: briefBlocks('Email everyone on the list of 260 client contacts.', 'r2') },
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
    mk('quarterly-wrap', { title: 'Quarterly wrap-up', team: 'mkt', owner: 'ln', updated: 'Dec 18', unlisted: true, visibility: 'Advisory' }),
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
      summary: 'Send the 2026 tax finalisation alert to 248 active clients on Jan 15.',
      description: 'Lan leads the alert. Legan drafts the email from the approved brief, and Tuấn Đỗ approves every message before it is sent.',
      members: ['mv', 'ln', 'hp', 'tn'], resources: ['q1-brief', 'customer-notes'],
      milestones: [
        { id: 'm1', name: 'Research and brief', date: 'Jan 12', done: true, count: 2, total: 2 },
        { id: 'm2', name: 'Both reviewers approve', date: 'Jan 15', done: false, count: 0, total: 2 },
        { id: 'm3', name: 'Alert sent', date: 'Jan 15', done: false, count: 0, total: 2 },
        { id: 'm4', name: 'Report shared', date: 'Jan 22', done: false, count: 0, total: 2 },
      ],
      activity: [
        { id: 'pa1', text: 'Tuấn Đỗ moved ADV-1 to In Review', time: 'Today, 8:54 AM', who: 'mv' },
        { id: 'pa2', text: 'Legan prepared revision 2 of the tax alert', time: 'Today, 8:54 AM', who: 'legan' },
        { id: 'pa3', text: 'Lan posted a project update', time: 'Jan 13', who: 'ln' },
        { id: 'pa4', text: 'Lan linked Tax alert brief, revision 3', time: 'Jan 12', who: 'ln' },
      ],
    },
    'q1-webinar': {
      summary: 'Walk clients through the finalisation changes at the Jan 19 briefing.', description: 'Hải presents the briefing. Lan reviews the slides.',
      members: ['hp', 'ln', 'mv'], resources: ['webinar-outline'],
      milestones: [{ id: 'm1', name: 'Outline approved', date: 'Jan 14', done: false, count: 1, total: 2 }, { id: 'm2', name: 'Briefing held', date: 'Jan 19', done: false, count: 0, total: 2 }],
      activity: [{ id: 'pa1', text: 'Hải linked Tax briefing outline', time: 'Jan 13', who: 'hp' }],
    },
    'brand-voice': {
      summary: 'One house style for every client letter, memo and report.', description: 'Lan updates the guide. Every letter and memo template gets one pass.',
      members: ['ln', 'mv'], resources: ['brand-voice'],
      milestones: [{ id: 'm1', name: 'Guide drafted', date: 'Dec 18', done: true, count: 4, total: 4 }, { id: 'm2', name: 'Templates updated', date: 'Mar 2', done: false, count: 2, total: 4 }],
      activity: [{ id: 'pa1', text: 'Lan updated the House style guide', time: 'Dec 18', who: 'ln' }],
    },
    invoices: {
      summary: 'Remind clients about open invoices.', description: 'Hải drafts every reminder with Legan and approves it before it is sent.',
      members: ['hp', 'mv'], resources: ['invoice-guide'],
      milestones: [{ id: 'm1', name: 'Reminders drafted', date: 'Jan 15', done: false, count: 1, total: 2 }, { id: 'm2', name: 'All invoices paid', date: 'Jan 31', done: false, count: 0, total: 2 }],
      activity: [{ id: 'pa1', text: 'Hải posted a project update', time: 'Jan 10', who: 'hp' }],
    },
    onboarding: {
      summary: 'One guide that every new client receives.', description: 'Thảo writes the guide from the kickoff notes.',
      members: ['tn', 'mv'], resources: ['onboarding-checklist'],
      milestones: [{ id: 'm1', name: 'Guide drafted', date: 'Jan 31', done: false, count: 0, total: 2 }, { id: 'm2', name: 'First client onboarded', date: 'Feb 14', done: false, count: 0, total: 1 }],
      activity: [{ id: 'pa1', text: 'Thảo posted a project update', time: 'Jan 11', who: 'tn' }],
    },
  }
  const projects = state.projects.map(pr => ({ ...pr, ...projectExtra[pr.id] }))

  const initiativeExtra: Record<string, Partial<Initiative>> = {
    'q1-growth': {
      summary: 'Win and keep clients through useful alerts, briefings and one clear house style.',
      description: 'Every project here ships client-facing work. Drafts are prepared by Legan and approved by a named person before anything is sent.',
      activity: [{ id: 'ia1', who: 'mv', text: 'Tuấn posted an initiative update', time: 'Jan 13' }, { id: 'ia2', who: 'ln', text: 'Lan added Tax alert', time: 'Jan 5' }, { id: 'ia3', who: 'hp', text: 'Hải added Client tax briefing', time: 'Jan 5' }],
    },
    collections: { summary: 'Get every open invoice paid sooner.', description: 'Reminders go out on a schedule and Hải approves each one.', activity: [{ id: 'ia1', who: 'hp', text: 'Hải added Invoice follow-ups', time: 'Jan 6' }] },
    'client-experience': { status: 'active', summary: 'Make the first month with a client easy.', description: 'One onboarding guide and one weekly summary.', activity: [{ id: 'ia1', who: 'tn', text: 'Thảo added Client onboarding guide', time: 'Jan 4' }] },
  }
  const initiatives = state.initiatives.map(i => ({ ...i, ...initiativeExtra[i.id] }))

  const updates = [
    { id: 'u-1', kind: 'project', target: 'q1-launch', who: 'ln', date: 'Jan 13', health: 'On track', style: 'plain', lines: ['The brief is final. Tuấn will prepare the email on send day.', 'Tuấn plans to send it manually on Jan 15 at 9:00 AM ICT.'], summary: 'Tuấn plans to send it manually on Jan 15 at 9:00 AM ICT.', links: [] },
    { id: 'u-2', kind: 'project', target: 'q1-launch', who: 'ln', date: 'Jan 11', health: 'On track', style: 'plain', lines: ['Brief revision 2 is out for comments. Budget approved.', 'Client list export is in progress.'], summary: 'Brief revision 2 is out for comments. Budget approved.', links: [] },
    { id: 'u-3', kind: 'project', target: 'onboarding', who: 'tn', date: 'Jan 11', health: 'At risk', style: 'plain', lines: ['Two contracts wait for signature. Kickoff may move a week.'], summary: 'Two contracts wait for signature. Kickoff may move a week.', links: [] },
    { id: 'u-4', kind: 'project', target: 'invoices', who: 'hp', date: 'Jan 10', health: 'At risk', style: 'plain', lines: ['Twelve of fourteen invoices are paid. Reminders are drafted.'], summary: 'Twelve of fourteen invoices are paid. Reminders are drafted.', links: [] },
    { id: 'u-5', kind: 'initiative', target: 'q1-growth', who: 'mv', date: 'Jan 13', health: 'On track', style: 'plain', lines: ['The alert and the briefing are on schedule. House style is in final review.', 'No blockers. Next review on Jan 20.'], summary: 'Launch and webinar are on schedule.', links: [] },
  ]
  const drafts = {
    'q1-launch': { health: 'On track', by: 'legan', author: 'ln', lines: ['Brief revision 3 was approved Jan 12.', 'I’m checking the list of 248 recipients. We excluded 12 who unsubscribed.', 'Tuấn will review revision 2 and send it at 9:00 AM ICT on Jan 15.'], links: [{ type: 'issue', id: 'ADV-1' }, { type: 'doc', id: 'q1-brief' }] },
  }

  return {
    documents: [...documents, ...extra],
    projects, initiatives, library, updates, drafts, projectHistory,
    pins: ['q1-brief', 'client-handbook', 'invoice-policy'],
    workspaces: [
      { id: 'kestrelco', name: 'Kestrel Co', initials: 'KC', note: 'Admin, 4 people' },
      { id: 'personal', name: 'Personal', initials: 'TD', note: 'Only you' },
    ],
  }
}
