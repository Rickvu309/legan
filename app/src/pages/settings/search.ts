import { available } from '../../lib/available.ts'

type Need = 'office' | 'factory' | 'usage' | 'agentAccess' | 'reviews' | 'billing' | 'integrations' | 'localSettings' | 'localWorkspace'
type Searchable = { words: string; only?: Partial<Record<Need, string>>; rows?: readonly (string | readonly [string, Need | 'builds'])[] }

const OFFICE_ONLY: ReadonlySet<string> = new Set<Need>(['office', 'usage', 'agentAccess', 'reviews', 'billing', 'localSettings'])

const PAGES: Partial<Record<string, Searchable>> = {
  overview: {
    words: 'home summary',
    rows: ['Open-source licenses'],
  },
  preferences: {
    words: 'general default home view display names first day week language time format unsent draft missing text',
    only: { reviews: 'review sources' },
    rows: [['Default home view', 'office'], 'Display names', 'First day of the week', 'Time format', 'Language', ['Show sources beside drafts', 'reviews']],
  },
  account: {
    words: 'account profile avatar picture photo email name username sessions browsers devices logged in log out sign out delete account delete my account export my data privacy',
    rows: ['Avatar color', 'Full name', 'Username', 'Workspace access', 'Where you’re logged in', 'Your data', ['Open-source licenses', 'factory']],
  },
  notifications: {
    words: 'desktop alerts drafts agents',
    only: { localSettings: 'digest email mentions' },
    rows: ['Work finished', 'Agent needs you', ['Connection lost', 'localSettings'], ['Email sent', 'localSettings'], ['Assigned to me', 'localSettings'], ['Mentions', 'localSettings'], ['Digest', 'localSettings']],
  },
  appearance: {
    words: 'interface theme dark light system sidebar customize',
    rows: [['App sidebar', 'office'], 'Use pointer cursors', 'Interface theme'],
  },
  'connected-agents': {
    words: 'mcp outside external claude code codex cursor grok build access projects repositories level disconnect',
    rows: ['Connect an agent'],
  },
  router: {
    words: 'local agents accounts claude code codex worker runner model sandbox device computers this computer add remove',
    rows: ['Accounts', 'What goes where', 'What happened', 'Add computer', 'Remove computer', 'Default agent', 'Claude Code', 'Codex', 'Model', 'Read and write files', 'Search the web', ['Run commands for work orders', 'builds'], 'Run commands for documents and chats', ['Change your own working folder', 'builds'], 'Take new work', 'Default computer', ['Repositories', 'builds'], ['Use its accounts from your other computers', 'builds']],
  },
  labels: {
    words: 'issue labels tags colors groups',
  },
  templates: {
    words: 'issue draft templates',
  },
  'project-statuses': {
    words: 'project status planned active completed health',
    rows: ['Project health'],
  },
  'project-updates': {
    words: 'project updates reminders schedule',
    rows: ['Update reminders', 'Reminder schedule', 'Reminder day'],
  },
  agents: {
    words: 'ai agents legan approver usage drafts',
    rows: [['Who can assign work', 'agentAccess'], ['Drafts this month', 'usage'], ['Share draft feedback', 'agentAccess'], 'Read linked items', ['Send email', 'reviews']],
  },
  work: {
    words: 'runs tasks legan',
    rows: ['Enable Work', ['Keep finished chats', 'localSettings']],
  },
  automations: {
    words: 'rules triggers',
    rows: ['Enable automations', 'Who can create automations', 'Notify the owner when a rule fails'],
  },
  reviews: {
    words: 'approval approver drafts',
    rows: ['Require approval', 'Default approver', 'Expire unreviewed drafts'],
  },
  initiatives: {
    words: 'goals updates',
    rows: ['Enable initiatives', ['Initiative updates', 'localSettings'], 'Nested initiatives'],
  },
  documents: {
    words: 'docs access history export',
    rows: ['Default access', 'Version history', 'Allow export'],
  },
  factory: {
    words: 'requirements blueprints work orders build code pull requests',
    rows: ['Enable software factory'],
  },
  connections: {
    words: 'connections',
    only: { integrations: 'drive calendar outlook zoom dropbox' },
    rows: [['Outlook', 'integrations'], ['Microsoft Teams', 'integrations'], ['Dropbox', 'integrations'], ['Zoom', 'integrations']],
  },
  gmail: {
    words: 'mail mailbox reconnect disconnect',
    rows: ['Mailbox permissions', 'Read linked threads', 'Delete or archive mail', 'Sign in to Gmail'],
  },
  email: {
    words: 'requests forward triage allowed senders test message',
    rows: ['Forwarding address', 'Allowed senders', 'Send a test message', 'Out of office and other automatic mail', 'Disconnect Email'],
  },
  telegram: {
    words: 'requests chat bot code triage test message',
    rows: ['Accepted from', 'Send a test message', 'Unlink Telegram'],
  },
  general: {
    words: 'workspace name url logo time zone',
    only: { localSettings: 'fiscal region', localWorkspace: 'delete' },
    rows: ['Logo', ['Workspace name', 'factory'], ['Address', 'factory'], ['First month of the fiscal year', 'localSettings'], 'Time zone', ['Region', 'localSettings'], ['Welcome message', 'billing'], ['Announcements', 'billing'], ['Default home view', 'billing'], ['Delete workspace', 'localWorkspace']],
  },
  teams: {
    words: 'private visibility create',
  },
  members: {
    words: 'people invite roles admin',
  },
  security: {
    words: 'sign in google domains session audit log agent safety',
    rows: ['Email login code', 'Google sign-in', 'Allowed email domains', 'Who can invite members', 'Session length', 'Approval before send', 'Agent read access', 'Audit log'],
  },
  billing: {
    words: 'plan invoices payment seats',
    rows: ['Seats', 'Agent drafts', 'Next invoice', 'Payment method', 'Billing email', 'Invoices'],
  },
  import: {
    words: 'import csv upload',
    only: { integrations: 'sheets' },
    rows: ['CSV file', ['Google Sheets', 'integrations'], ['Another workspace', 'localWorkspace']],
  },
}

export function searchHits({ id, label, words = '' }: { id: string; label: string; words?: string | undefined }, finds: (text: string) => boolean, builds: boolean, { officeClosed = false, has = available as (need: string) => boolean }: { officeClosed?: boolean; has?: (need: string) => boolean } = {}): string[] | null {
  const offers = (need: Need | 'builds') => {
    if (officeClosed && OFFICE_ONLY.has(need)) return false
    if (need === 'office') return true
    return need === 'factory' ? officeClosed : need === 'builds' ? builds : has(need)
  }
  const page = PAGES[id]
  const hits = (page?.rows ?? []).flatMap(row => {
    const [name, need] = typeof row === 'string' ? [row] : row
    return (!need || offers(need)) && finds(name) ? [name] : []
  })
  const only = Object.entries(page?.only ?? {}).flatMap(([need, more]) => (offers(need as Need) ? [more] : []))
  return hits.length || finds([label, words, page?.words, ...only].filter(Boolean).join(' ')) ? hits : null
}
