import type { AutomationRun } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

const PROMPT = 'Summarize the last seven days of project activity. Link completed work, call out blockers and name the owner of each next step.'

const run = (id: string, date: string, time: string, items: number, result: AutomationRun['result']): AutomationRun => ({ id, date, time, items, result })
const reviewed = (prefix: string, rows: [string, number][]) => rows.map(([d, n], i) => run(`${prefix}-${i}`, d, '8:00 AM', n, 'reviewed'))

export const data = (state: AppState) => ({
  teams: state.teams.map(t => ({
    ...t,
    homeSections: t.id === 'mkt' ? [{
      id: 'resources', name: 'Resources',
      items: [{ id: 'voice', doc: 'brand-voice' }, { id: 'campaign', doc: 'q4-report' }],
    }] : [],
    icon: t.id === 'fin' ? 'finance' : t.id === 'ops' ? 'teamOps' : t.icon,
    access: t.access || (t.id === 'fin' || t.id === 'ops' ? 'invite' : 'open'),
  })),

  orgPeople: {
    mv: { joined: 'Oct 2026', reportsTo: null },
    ln: { joined: 'Oct 2026', reportsTo: 'mv' },
    hp: { joined: 'Nov 2026', reportsTo: 'mv' },
    tn: { joined: 'Nov 2026', reportsTo: 'mv' },
  },

  invites: [],
  accessRequests: {},
  sidebar: { hidden: [], folders: [] },

  orgViews: [
    { id: 'due-this-week', kind: 'issues', name: 'Due this week', rules: ['due:week', 'assignee:me', 'status:open'], owner: 'mv', shared: 'Only me', updated: 'Jan 14' },
    { id: 'waiting-on-me', kind: 'issues', name: 'Waiting on me', rules: ['review:waiting'], owner: 'mv', shared: 'Only me', updated: 'Jan 13' },
    { id: 'launch-by-owner', kind: 'issues', name: 'Launch work by owner', rules: ['project:q1-launch', 'group:owner'], owner: 'ln', shared: 'Marketing', updated: 'Jan 12' },
    { id: 'unassigned-month', kind: 'issues', name: 'Unassigned this month', rules: ['assignee:none', 'due:january'], owner: 'ln', shared: 'Marketing', updated: 'Jan 9' },
    { id: 'finance-follow-ups', kind: 'issues', name: 'Finance follow-ups', rules: ['team:fin', 'status:open'], owner: 'hp', shared: 'Workspace', updated: 'Jan 6' },
  ],

  automations: [
    {
      id: 'weekly-launch-digest', name: 'Weekly launch digest', team: 'mkt', owner: 'mv', reviewer: 'ln',
      description: 'Summarizes launch issues and blockers into one email for Lan.',
      trigger: 'Every Mon, 8:00 AM', frequency: 'Weekly', schedule: 'Every Monday at 8:00 AM ICT',
      sources: ['project:q1-launch'], instructions: PROMPT,
      runs: 5, lastRun: 'Jan 18', nextRun: 'Jan 25 at 8:00 AM ICT', rulesSince: 'Jan 15', paused: false, favorite: false,
    },
    {
      id: 'launch-email-check', name: 'Launch email check', team: 'mkt', owner: 'mv', reviewer: 'mv',
      description: 'Checks recipients and links three days before a send date.',
      trigger: 'Due date in 3 days', frequency: 'Due date', schedule: 'Three days before a due date',
      sources: ['project:q1-launch'], instructions: 'Check the recipient list and every link in the email. Report anything that is missing or broken.',
      runs: 1, lastRun: 'Jan 12', nextRun: 'Jan 15 at 9:00 AM ICT', paused: false, favorite: false,
    },
    {
      id: 'overdue-invoice-reminder', name: 'Overdue invoice reminder', team: 'fin', owner: 'hp', reviewer: 'hp',
      description: 'Drafts a reminder to the client contact on the invoice.',
      trigger: 'Invoice 3 days overdue', frequency: 'Invoice overdue', schedule: 'When an invoice is 3 days overdue',
      sources: ['label:invoice', 'doc:tpl-invoice'], instructions: 'Draft a polite reminder for the client contact. Mention the invoice number and amount.',
      runs: 6, lastRun: 'Jan 14', nextRun: 'On the next overdue invoice', paused: false, favorite: false,
    },
    {
      id: 'meeting-follow-up', name: 'Meeting follow-up', team: 'cl', owner: 'tn', reviewer: 'tn',
      description: 'Drafts a summary and next steps after each client meeting.',
      trigger: 'Calendar event ends', frequency: 'Calendar event ends', schedule: 'When a calendar event ends',
      sources: ['issues', 'doc:kickoff-notes'], instructions: 'Turn the meeting notes into a summary with next steps. Name the owner of each step.',
      runs: 9, lastRun: 'Jan 14', nextRun: 'After the next client meeting', paused: false, favorite: false,
    },
  ],

  automationRuns: {
    'weekly-launch-digest': [
      { ...run('w0', 'Jan 18', '8:00 AM', 4, 'review'), reviewId: 'MKT-96' },
      ...reviewed('w', [['Jan 11', 6], ['Jan 4', 2], ['Dec 28', 5], ['Dec 21', 3]]),
    ],
    'launch-email-check': [run('l0', 'Jan 12', '9:00 AM', 3, 'reviewed')],
    'overdue-invoice-reminder': reviewed('o', [['Jan 14', 1], ['Jan 10', 2], ['Jan 5', 1], ['Dec 30', 1], ['Dec 22', 3], ['Dec 15', 1]]),
    'meeting-follow-up': reviewed('m', [['Jan 14', 2], ['Jan 12', 3], ['Jan 11', 1], ['Jan 8', 2], ['Jan 7', 4], ['Jan 5', 2], ['Dec 30', 1], ['Dec 28', 3], ['Dec 22', 2]]),
  },

  teamActivity: {
    mkt: [
      { id: 'ta1', who: 'legan', text: 'prepared revision 2 of the launch email', sub: 'Waiting for Tuấn Đỗ to review', ref: 'MKT-1', to: '/issue/MKT-1', time: '8:54 AM', group: 'This week' },
      { id: 'ta2', who: 'ln', text: 'linked the final customer list', sub: 'Draft the Q1 launch email', to: '/issue/MKT-1', time: '8:40 AM' },
      { id: 'ta3', who: 'ln', text: 'commented on MKT-84', sub: '“Can we ask how useful the new inbox is?”', to: '/issue/MKT-84', time: '8:31 AM' },
      { id: 'ta4', who: 'legan', text: 'prepared Weekly launch digest for Lan', sub: 'Automation', sub2: 'Draft only, not sent', to: '/automation/weekly-launch-digest', time: 'Mon 8:00 AM' },
      { id: 'ta5', who: 'hp', text: 'approved the campaign budget', sub: 'MKT-77', sub2: 'Done', to: '/issue/MKT-77', time: 'Jan 8' },
      { id: 'ta6', who: 'mv', text: 'posted a Q1 launch update', sub: 'On track', sub2: 'Tuấn will send it Jan 15 at 9:00 AM ICT', to: '/project/q1-launch', time: 'Jan 8' },
    ],
    cl: [
      { id: 'tc1', who: 'tn', text: 'shared the kickoff summary', sub: 'CL-14', sub2: 'Done', to: '/issue/CL-14', time: 'Jan 10' },
      { id: 'tc2', who: 'legan', text: 'Meeting follow-up is ready for Thao', sub: 'Automation', sub2: 'Draft only, not sent', to: '/automation/meeting-follow-up', time: 'Jan 14' },
    ],
    fin: [
      { id: 'tf1', who: 'hp', text: 'asked for an invoice follow-up', sub: 'FIN-32', sub2: 'Todo', to: '/issue/FIN-32', time: 'Jan 12' },
    ],
    ops: [],
  },
})

export function fresh(state: AppState) {
  return {
    invites: [],
    accessRequests: {},
    orgViews: [],
    automations: [],
    automationRuns: {},
    teamActivity: {},
    sidebar: { hidden: [], folders: [] },
    teams: state.teams.map(t => ({ ...t, access: t.access || 'open' })),
  }
}
