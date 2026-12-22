import type { Synced } from '../../../shared/index.ts'

type Seeded = Pick<Synced, 'workspace' | 'people' | 'agent' | 'teams' | 'projects' | 'initiatives' | 'issues' | 'activity' | 'documents'>

export const data = (): Seeded => ({
  workspace: {
    id: 'kestrelco', name: 'Kestrel Co', initials: 'KC', slug: 'kestrelco', color: '#E0785A',
    description: 'Advisory and client services for Vietnamese businesses.',
  },

  people: [
    { id: 'mv', name: 'Tuấn Đỗ', first: 'Tuấn', initials: 'TD', color: '#647572', email: 'tuan@kestrel.example', title: 'Founder', role: 'Admin', teams: ['mkt', 'cl', 'fin', 'ops'], online: true, lastSeen: 'Online', localTime: '8:55 AM' },
    { id: 'ln', name: 'Lan Nguyễn', first: 'Lan', initials: 'LN', color: '#92653F', email: 'lan@kestrel.example', title: 'Senior associate', role: 'Member', teams: ['mkt', 'cl'], online: true, lastSeen: 'Online', localTime: '8:55 AM' },
    { id: 'hp', name: 'Hải Phạm', first: 'Hải', initials: 'HP', color: '#68628B', email: 'hai@kestrel.example', title: 'Finance manager', role: 'Member', teams: ['fin', 'mkt'], online: false, lastSeen: 'Yesterday', localTime: '8:55 AM' },
    { id: 'tn', name: 'Thảo Nguyễn', first: 'Thảo', initials: 'TN', color: '#407087', email: 'thao@kestrel.example', title: 'Client partner', role: 'Member', teams: ['cl', 'ops'], online: false, lastSeen: '2 hours ago', localTime: '8:55 AM' },
  ],
  agent: { id: 'legan', name: 'Legan', handle: 'legan', title: 'Agent (drafts only)', joined: 'Oct 2026', teams: ['mkt', 'cl', 'fin'] },

  teams: [
    { id: 'mkt', name: 'Advisory', key: 'ADV', icon: 'teamMarketing', color: '#F2994A', description: 'Client alerts, briefings and advisory engagements', lead: 'ln', members: ['ln', 'mv', 'hp'], joined: true, pinned: true, created: 'Oct 12' },
    { id: 'cl', name: 'Client work', key: 'CL', icon: 'teamClient', color: '#26B5CE', description: 'Engagements, due diligence and client meetings', lead: 'tn', members: ['tn', 'mv', 'ln'], joined: true, pinned: true, created: 'Oct 18' },
    { id: 'fin', name: 'Finance', key: 'FIN', icon: 'teamClient', color: '#4CB782', description: 'Fees, invoices and client tax filings', lead: 'hp', members: ['hp', 'mv'], joined: true, pinned: false, created: 'Nov 4' },
    { id: 'ops', name: 'Operations', key: 'OPS', icon: 'teamClient', color: '#8B7FE0', description: 'Compliance, insurance and internal policies', lead: 'tn', members: ['mv', 'tn'], joined: true, pinned: false, created: 'Nov 15' },
  ],

  projects: [
    { id: 'q1-launch', name: 'Tax alert', team: 'mkt', health: 'On track', priority: 'high', lead: 'ln', target: 'Jan 15', issues: 8, progress: 25, status: 'active', initiative: 'q1-growth', summary: 'Send the 2026 tax finalisation alert to 248 active clients on Jan 15.' },
    { id: 'q1-webinar', name: 'Client tax briefing', team: 'mkt', health: 'On track', priority: 'medium', lead: 'hp', target: 'Jan 19', issues: 4, progress: 50, status: 'active', initiative: 'q1-growth' },
    { id: 'brand-voice', name: 'House style refresh', team: 'mkt', health: 'On track', priority: 'low', lead: 'ln', target: 'Mar 2', issues: 8, progress: 75, status: 'active', initiative: 'q1-growth' },
    { id: 'invoices', name: 'Invoice follow-ups', team: 'fin', health: 'At risk', priority: 'high', lead: 'hp', target: 'Jan 31', issues: 4, progress: 25, status: 'active', initiative: 'collections' },
    { id: 'onboarding', name: 'Client onboarding guide', team: 'cl', health: 'At risk', priority: 'medium', lead: 'tn', target: 'Feb 14', issues: 3, progress: 0, status: 'planned', initiative: 'client-experience' },
  ],

  initiatives: [
    { id: 'q1-growth', name: 'Practice growth', health: 'On track', owner: 'mv', target: 'Mar 31', progress: 50, status: 'active', projects: ['q1-launch', 'q1-webinar', 'brand-voice'] },
    { id: 'collections', name: 'Faster collections', health: 'At risk', owner: 'hp', target: 'Feb 28', progress: 25, status: 'active', projects: ['invoices'] },
    { id: 'client-experience', name: 'Client experience', health: 'At risk', owner: 'tn', target: 'Apr 30', progress: 0, status: 'planned', projects: ['onboarding'] },
  ],

  issues: [
    { id: 'ADV-1', created: 'Jan 3', team: 'mkt', title: 'Draft the client tax alert', description: 'Send the 2026 tax finalisation alert to 248 active clients on Jan 15.', status: 'in-review', priority: 'none', assignee: 'mv', creator: 'mv', labels: ['email'], project: 'q1-launch', due: 'Jan 15', dueFull: 'Jan 15, 9:00 AM ICT', dueSort: 15, draft: true, drafts: [{ name: 'Tax alert email', revision: 2 }], reviewers: [{ person: 'ln', role: 'Audience check' }, { person: 'mv', role: 'Final approval' }], links: ['Tax alert brief'], subscribed: true, parent: null },
    { id: 'ADV-82', created: 'Jan 6', team: 'mkt', title: 'Review the client FAQ', status: 'in-progress', priority: 'none', assignee: 'ln', creator: 'mv', labels: ['brief'], project: 'q1-launch', due: 'Jan 18', dueSort: 18, subscribed: true },
    { id: 'ADV-84', created: 'Jan 7', team: 'mkt', title: 'Clean up the client mailing list', status: 'todo', priority: 'none', assignee: 'mv', creator: 'ln', labels: ['audience'], project: 'q1-launch', due: 'Jan 15', dueSort: 15, subscribed: false },
    { id: 'ADV-85', created: 'Jan 8', team: 'mkt', title: 'Prepare the tax briefing slides', status: 'todo', priority: 'none', assignee: 'hp', creator: 'mv', labels: ['event'], project: 'q1-webinar', due: 'Jan 19', dueSort: 19, subscribed: false },
    { id: 'ADV-87', created: 'Jan 9', team: 'mkt', title: 'Share the alert results', status: 'backlog', priority: 'none', assignee: 'ln', creator: 'ln', labels: ['report'], project: 'q1-launch', due: 'Jan 22', dueSort: 22, subscribed: false },
    { id: 'ADV-77', created: 'Dec 18', team: 'mkt', title: 'Approve the research hours', status: 'done', priority: 'none', assignee: 'mv', creator: 'hp', labels: ['budget'], project: 'q1-launch', due: 'Jan 8', dueSort: 8, subscribed: true },
    { id: 'ADV-89', created: 'Jan 4', team: 'mkt', title: 'Write the summary paragraph', status: 'done', priority: 'none', assignee: 'mv', creator: 'mv', labels: ['email'], project: 'q1-launch', parent: 'ADV-1', due: 'Jan 12', dueSort: 12 },
    { id: 'ADV-90', created: 'Jan 4', team: 'mkt', title: 'Confirm the 248 recipients', status: 'in-review', priority: 'none', assignee: 'ln', creator: 'mv', labels: ['audience'], project: 'q1-launch', parent: 'ADV-1', due: 'Jan 14', dueSort: 14 },
    { id: 'ADV-91', created: 'Jan 5', team: 'mkt', title: 'Get final approval', status: 'todo', priority: 'none', assignee: 'mv', creator: 'mv', labels: ['email'], project: 'q1-launch', parent: 'ADV-1', due: 'Jan 15', dueSort: 15 },
    { id: 'FIN-32', created: 'Jan 2', team: 'fin', title: 'Follow up on invoice 1042', status: 'todo', priority: 'none', assignee: 'mv', creator: 'hp', labels: ['invoice'], project: 'invoices', due: 'Jan 15', dueSort: 15, subscribed: true },
    { id: 'CL-16', created: 'Jan 10', team: 'cl', title: 'Send the meeting summary', status: 'in-progress', priority: 'none', assignee: 'mv', creator: 'tn', labels: ['meeting'], project: 'onboarding', due: 'Jan 19', dueSort: 19, subscribed: true },
    { id: 'CL-14', created: 'Dec 20', team: 'cl', title: 'Share the kickoff summary', status: 'done', priority: 'none', assignee: 'mv', creator: 'tn', labels: ['meeting'], project: 'onboarding', due: 'Jan 10', dueSort: 10 },
    { id: 'OPS-8', created: 'Jan 11', team: 'ops', title: 'Book the room for the Mekong Foods workshop', status: 'todo', priority: 'none', assignee: 'mv', creator: 'tn', labels: ['event'], project: null, due: 'Jan 22', dueSort: 22, subscribed: false },
  ],

  activity: {
    'ADV-1': [
      { id: 'a1', kind: 'event', who: 'mv', text: 'linked the tax alert brief', time: 'Jan 12' },
      { id: 'a2', kind: 'event', who: 'legan', text: 'prepared the first draft', time: '8:52 AM' },
      { id: 'a3', kind: 'event', who: 'ln', text: 'checked the links in ADV-91', time: '8:53 AM' },
      { id: 'a4', kind: 'comment', who: 'ln', text: 'The links work. Could we shorten the introduction?', time: '8:53 AM', replies: [{ id: 'a4r', who: 'mv', text: 'Yes, I asked Legan to make it one sentence.', time: '8:54 AM' }] },
      { id: 'a5', kind: 'event', who: 'legan', text: 'prepared revision 2 for review', time: '8:54 AM' },
    ],
  },

  documents: [
    { id: 'q1-brief', title: 'Tax alert brief', project: 'q1-launch', owner: 'ln', updated: 'Jan 12', pinned: true, revision: 3, group: 'pinned' },
    { id: 'brand-voice', title: 'House style guide', team: 'mkt', owner: 'ln', updated: 'Dec 18', pinned: true, group: 'pinned' },
    { id: 'customer-notes', title: 'Client list notes', project: 'q1-launch', owner: 'mv', updated: 'Jan 14', group: 'week' },
    { id: 'webinar-outline', title: 'Tax briefing outline', project: 'q1-webinar', owner: 'hp', updated: 'Jan 13', group: 'week' },
    { id: 'review-notes', title: 'Alert review notes', project: 'q1-launch', owner: 'mv', updated: 'Jan 15', group: 'week' },
    { id: 'invoice-guide', title: 'Invoice reminder guide', project: 'invoices', owner: 'hp', updated: 'Jan 6', group: 'earlier' },
    { id: 'onboarding-checklist', title: 'Client onboarding checklist', team: 'cl', owner: 'tn', updated: 'Dec 20', group: 'earlier' },
    { id: 'q4-report', title: 'Q4 advisory report', team: 'mkt', owner: 'ln', updated: 'Dec 12', group: 'earlier' },
  ],
})
