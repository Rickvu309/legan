import type { AuditEntry, ChannelMessage, Channels, IssueTemplate, LabelMeta } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { demoComputer, emptyComputer } from '../../lib/agent/computer.ts'
import { available } from '../../lib/available.ts'

type SettingsData = Pick<AppState, 'settings' | 'computer' | 'channels' | 'channelMessages' | 'sessions' | 'connections' | 'labelMeta' | 'labelGroups' | 'templates' | 'invoices' | 'auditLog' | 'importJob' | 'importDraft'>

type FreshSettings = Partial<AppState>

const demoChannels = (): Channels => ({
  email: {
    status: 'connected',
    team: 'cl',
    address: 'task@in.legan.app',
    allowedSenders: ['tuan@kestrel.example', 'tuan@doconsulting.example'],
    pendingSenders: ['lan@kestrel.example'],
    connectedAt: '2026-12-01T09:00:00+07:00',
    lastMessageAt: '2026-12-16T09:40:00+07:00',
    error: null,
  },
  telegram: {
    status: 'connected',
    team: 'cl',
    username: 'tuando',
    displayName: 'Tuấn Đỗ',
    linkedAt: '2026-12-02T20:14:00+07:00',
    lastMessageAt: '2026-12-16T09:12:00+07:00',
    code: null,
    error: null,
  },
})
const held = (id: string, from: string, fromName: string, subject: string | null, receivedAt: string, match: string): ChannelMessage => ({ id, channel: 'email', from, fromName, subject, text: '', attachments: [], receivedAt, routing: 'held', match, issue: null })
const demoHeldMail = (): ChannelMessage[] => [
  held('held-2', 'tuan@kestrel.example', 'Tuấn Đỗ', 'Invoice for December', '2026-12-15T16:20:00+07:00', 'dmarc'),
  held('held-3', 'tuan@doconsulting.example', 'Tuấn Đỗ', 'Site photos, all floors', '2026-12-14T11:42:00+07:00', 'too_large'),
  held('held-4', 'tuan@kestrel.example', 'Tuấn Đỗ', null, '2026-12-12T08:03:00+07:00', 'malformed'),
]
const noChannels = (): Channels => ({
  email: { status: 'not_connected', team: null, address: null, allowedSenders: [], pendingSenders: [], connectedAt: null, lastMessageAt: null, error: null },
  telegram: { status: 'not_connected', team: null, username: null, displayName: null, linkedAt: null, lastMessageAt: null, code: null, error: null },
})

const SEED_LABEL_META: Record<string, LabelMeta> = {
  email: { description: 'Outbound messages that need approval', issues: 24, applied: 'Today', created: 'Oct 12', order: 1 },
  brief: { description: 'Source documents for a draft', issues: 17, applied: 'Jan 12', created: 'Oct 12', order: 2 },
  audience: { description: 'Recipient lists and segments', issues: 9, applied: 'Jan 14', created: 'Oct 20', order: 3 },
  invoice: { description: 'Payment reminders and receipts', issues: 14, applied: 'Jan 14', created: 'Nov 2', order: 4 },
  report: { description: 'Weekly and monthly updates', issues: 11, applied: 'Jan 9', created: 'Nov 2', order: 5 },
  meeting: { description: 'Notes and follow-ups for clients', issues: 8, applied: 'Jan 14', created: 'Dec 1', order: 6 },
  event: { description: 'Briefings and client events', issues: 6, applied: 'Jan 14', created: 'Dec 2', order: 7 },
  budget: { description: 'Spending plans and approvals', issues: 5, applied: 'Jan 8', created: 'Dec 5', order: 8 },
}

const TEMPLATE_BODY = {
  'meeting-follow-up': 'Hi {{first name}},\n\nThanks for meeting on {{meeting day}}. I’ll share {{deliverable}} by {{due date}}. Could you send the names of the people joining the first session?\n\n{{sender}}',
  'invoice-reminder': 'Hi {{first name}},\n\nA quick reminder that invoice {{invoice number}} for {{amount}} is due on {{due date}}. Please let me know if anything is unclear.\n\n{{sender}}',
  'launch-email': 'Hi {{first name}},\n\nThe rules on {{topic}} change on {{effective date}}. Here is what it means for your company and what to prepare.\n\n{{sender}}',
  'weekly-update': 'Hi team,\n\nThis week on {{project}}: {{highlights}}. Next week we focus on {{next steps}}.\n\n{{sender}}',
  'client-request': 'A client asked for {{deliverable}} by {{due date}}.\n\nContext: {{notes}}',
  'campaign-brief': 'Client: {{client}}\nQuestion to answer: {{question}}\nDeliverable: {{deliverable}}\nDue: {{due date}}\n\n{{notes}}',
}

function seedTemplates(): IssueTemplate[] {
  return [
    { id: 'meeting-follow-up', type: 'draft', name: 'Meeting follow-up', subject: 'Next steps from our kickoff', body: TEMPLATE_BODY['meeting-follow-up'], team: 'cl', owner: 'mv', updated: 'Jan 10' },
    { id: 'invoice-reminder', type: 'draft', name: 'Invoice reminder', subject: 'Invoice {{invoice number}} is due {{due date}}', body: TEMPLATE_BODY['invoice-reminder'], team: 'fin', owner: 'hp', updated: 'Jan 6' },
    { id: 'launch-email', type: 'draft', name: 'Client alert', subject: '{{topic}}: what to prepare by {{due date}}', body: TEMPLATE_BODY['launch-email'], team: 'mkt', owner: 'ln', updated: 'Jan 12' },
    { id: 'weekly-update', type: 'draft', name: 'Weekly project update', subject: 'Weekly update: {{project}}', body: TEMPLATE_BODY['weekly-update'], team: 'ops', owner: 'tn', updated: 'Dec 19' },
    { id: 'client-request', type: 'issue', name: 'Client request', subject: 'Client request: {{deliverable}}', body: TEMPLATE_BODY['client-request'], team: 'cl', owner: 'mv', updated: 'Dec 2' },
    { id: 'campaign-brief', type: 'issue', name: 'Engagement brief', subject: 'Engagement brief: {{client}}', body: TEMPLATE_BODY['campaign-brief'], team: 'mkt', owner: 'ln', updated: 'Nov 28' },
  ]
}

function seedAudit(): AuditEntry[] {
  const issue = 'ADV-1'
  return [
    { id: 'au1', date: 'Jan 15', time: '9:00 AM', actor: 'gmail', event: 'Accepted 248 messages', issue },
    { id: 'au2', date: 'Jan 15', time: '8:59 AM', actor: 'mv', event: 'Approved revision 2 and sent', issue },
    { id: 'au3', date: 'Jan 15', time: '8:57 AM', actor: 'ln', event: 'Approved 248 recipients', issue },
    { id: 'au4', date: 'Jan 15', time: '8:55 AM', actor: 'mv', event: 'Requested an audience check', issue },
    { id: 'au5', date: 'Jan 15', time: '8:54 AM', actor: 'legan', event: 'Prepared revision 2', issue },
    { id: 'au6', date: 'Jan 15', time: '8:53 AM', actor: 'mv', event: 'Asked for a shorter introduction', issue },
    { id: 'au7', date: 'Jan 15', time: '8:52 AM', actor: 'legan', event: 'Prepared the first draft', issue },
    { id: 'au8', date: 'Jan 14', time: '4:10 PM', actor: 'hp', event: 'Approved invoice reminder and sent', issue: 'FIN-32' },
    { id: 'au9', date: 'Jan 14', time: '4:06 PM', actor: 'legan', event: 'Prepared the invoice reminder', issue: 'FIN-32' },
    { id: 'au10', date: 'Jan 14', time: '11:20 AM', actor: 'tn', event: 'Linked the kickoff notes', issue: 'CL-16' },
    { id: 'au11', date: 'Jan 14', time: '10:42 AM', actor: 'legan', event: 'Paused the meeting summary draft', issue: 'CL-16' },
    { id: 'au12', date: 'Jan 14', time: '10:41 AM', actor: 'gmail', event: 'Asked to sign in again', issue: 'CL-16' },
  ]
}

export const data = (state: AppState): SettingsData => {
  const labelMeta: Record<string, LabelMeta> = {}
  for (const [id, m] of Object.entries(SEED_LABEL_META)) {
    labelMeta[id] = { ...m, seedCount: state.issues.filter(i => i.labels?.includes(id)).length }
  }
  return {
    settings: {
      username: { mv: 'tuan' },
      notifications: { draftReady: true, agentInput: true, connectionLost: true, emailSent: false, assigned: true, mentions: true, digest: 'Daily' },
      preferences: { home: 'My issues', names: 'Full name', weekStart: 'Monday', theme: 'System', language: 'English', timeFormat: '12-hour', sourcesBeside: true, pointerCursors: false },
      workspace: { fiscalMonth: 'January', timeZone: 'Ho Chi Minh City (GMT+7)', region: 'Singapore' },
      security: { emailCode: true, google: true, domains: ['kestrel.example'], invite: 'Admins', session: '30 days' },
      agent: { enabled: true, assigners: 'Team members', feedback: false, approver: 'Issue owner', teams: ['mkt', 'cl', 'fin'], sources: 'Linked only', sendThrough: 'Gmail', draftsUsed: 86 },
      billing: { plan: 'Team', paymentMethod: 'Visa ending 4821', billingEmail: 'tuan@kestrel.example', renews: 'Feb 1, 2027' },
    },
    computer: demoComputer(), channels: demoChannels(), channelMessages: demoHeldMail(),
    sessions: [
      { id: 's1', device: 'MacBook Pro', place: 'Ho Chi Minh City', note: 'Current session', current: true },
      { id: 's2', device: 'iPhone', place: 'Ho Chi Minh City', note: 'Last active Jan 14, 2027', current: false },
    ],
    connections: [
      { id: 'gmail', name: 'Gmail', description: 'Read linked threads and send approved drafts.', status: 'needs-signin', account: 'tuan@kestrel.example', reconnectedAt: null, draftRestored: true },
      { id: 'drive', name: 'Google Drive', description: 'Linked files only', status: 'connected' },
      { id: 'calendar', name: 'Google Calendar', description: 'Read only', status: 'connected' },
      { id: 'outlook', name: 'Outlook', description: 'Read linked threads and send approved drafts.', status: 'available' },
      { id: 'teams', name: 'Microsoft Teams', description: 'Share drafts for review in a channel.', status: 'available' },
      { id: 'dropbox', name: 'Dropbox', description: 'Link files to issues and documents.', status: 'available' },
      { id: 'zoom', name: 'Zoom', description: 'Attach meeting notes to client work.', status: 'available' },
    ],
    labelMeta,
    labelGroups: [],
    templates: seedTemplates(),
    invoices: [
      { id: 'inv-2027-01', date: 'Jan 1, 2027', amount: 48, status: 'Paid' },
      { id: 'inv-2026-12', date: 'Dec 1, 2026', amount: 48, status: 'Paid' },
    ],
    auditLog: seedAudit(),
    importJob: {
      file: 'clients.csv', startedBy: 'mv', started: 'Jan 15, 2027, 9:12 AM', finished: 'Jan 15, 2027, 9:14 AM ICT',
      team: 'cl', rows: 212, total: 206, created: 206, status: 'done',
      columns: ['Title', 'Owner', 'Team', 'Due date'],
      skipped: [
        { row: 17, title: 'Confirm arrival date' }, { row: 29, title: 'Share meeting notes' }, { row: 54, title: 'Review Lotus proposal' },
        { row: 112, title: 'Get client sign-off' }, { row: 190, title: 'Update contact list' }, { row: 203, title: 'Send monthly report' },
      ].map(row => ({ ...row, team: 'cl', description: '', dueDate: '2027-01-19', priority: 'none', error: 'Missing owner' })),
    },
    importDraft: null,
  }
}

const PUBLIC_MAIL = ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com']

const STARTER_LABELS: Record<string, string> = {
  email: 'Messages to write, send or answer',
  brief: 'Background and source material for a piece of work',
  audience: 'Who a piece of work is for',
  invoice: 'Invoices, payments and receipts',
  report: 'Regular reports and summaries',
  meeting: 'Meetings, notes and follow-ups',
  event: 'Events, briefings and visits',
  budget: 'Spending plans and approvals',
}

export function fresh(state: AppState, info: { email?: string | null | undefined } = {}): FreshSettings {
  const [local = '', domain = ''] = (info.email || '').split('@')
  const labelMeta: Record<string, LabelMeta> = {}
  const starter = !available('demoCalendar') && { created: new Date().toISOString() }
  for (const [id, m] of Object.entries(SEED_LABEL_META)) labelMeta[id] = { ...m, issues: 0, seedCount: 0, applied: 'Never', ...(starter && { ...starter, description: STARTER_LABELS[id]! }) }
  const base = data({ ...state, issues: [] })
  const realClock = !available('demoCalendar')
  const joined = realClock ? new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : 'Today'
  return {
    settings: {
      ...base.settings,
      username: local ? { mv: local.toLowerCase() } : base.settings.username,
      security: { ...base.settings.security, domains: !domain || PUBLIC_MAIL.includes(domain.toLowerCase()) ? [] : [domain.toLowerCase()] },
      agent: { ...base.settings.agent, teams: state.teams.map(t => t.id), draftsUsed: 0, ...(!available('reviews') && { sendThrough: 'Drafts only' }) },
      ...(!available('localSettings') && {
        notifications: { draftReady: true, agentInput: true },
        workspace: { fiscalMonth: 'January', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, region: '' },
      }),
      preferences: { ...base.settings.preferences, home: 'Work' },
      billing: { ...base.settings.billing, plan: 'Free', renews: '', paymentMethod: 'No card on file', billingEmail: info.email || base.settings.billing.billingEmail },
    },
    people: state.people.map(p => ({ ...p, joined })),
    ...(realClock && { agent: { ...state.agent, joined }, orgPeople: { [state.session.me]: { joined, reportsTo: null } } }),
    connections: !available('integrations') ? [] : base.connections.map(c => c.id === 'gmail' ? { ...c, status: 'available', account: info.email || c.account, reconnectedAt: null, draftRestored: false } : c.status === 'connected' ? { ...c, status: 'available' } : c),
    labelMeta,
    templates: [],
    invoices: [],
    auditLog: [],
    importJob: null,
    importDraft: null,
    sessions: available('sessions') ? [base.sessions[0]!] : [],
    computer: emptyComputer(), channels: noChannels(), channelMessages: [],
  }
}
