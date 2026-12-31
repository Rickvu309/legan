import type { AuditEntry, ChannelMessage, Channels, IssueTemplate, LabelMeta } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { emptyComputer } from '../../lib/agent/computer.ts'
import { available } from '../../lib/available.ts'

type FreshSettings = Partial<AppState>

const noChannels = (): Channels => ({
  email: { status: 'not_connected', team: null, address: null, allowedSenders: [], pendingSenders: [], connectedAt: null, lastMessageAt: null, error: null },
  telegram: { status: 'not_connected', team: null, username: null, displayName: null, linkedAt: null, lastMessageAt: null, code: null, error: null },
})

const DEFAULTS: AppState['settings'] = {
  username: { mv: 'me' },
  notifications: { draftReady: true, agentInput: true, connectionLost: true, emailSent: false, assigned: true, mentions: true, digest: 'Daily' },
  preferences: { home: 'My issues', names: 'Full name', weekStart: 'Monday', theme: 'System', language: 'English', timeFormat: '12-hour', sourcesBeside: true, pointerCursors: false },
  workspace: { fiscalMonth: 'January', timeZone: '', region: '' },
  security: { emailCode: true, google: true, domains: [], invite: 'Admins', session: '30 days' },
  agent: { enabled: true, assigners: 'Team members', feedback: false, approver: 'Issue owner', teams: [], sources: 'Linked only', sendThrough: 'Gmail', draftsUsed: 0 },
  billing: { plan: 'Free', paymentMethod: 'No card on file', billingEmail: '', renews: '' },
}

const EMPTY = { templates: [], invoices: [], auditLog: [], importJob: null, importDraft: null, channelMessages: [] }

export const data = () => ({ settings: DEFAULTS, connections: [], sessions: [], labelMeta: {}, labelGroups: [], computer: emptyComputer(), channels: noChannels(), ...EMPTY }) satisfies FreshSettings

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
  Object.entries(STARTER_LABELS).forEach(([id, description], i) => {
    labelMeta[id] = { ...(starter ? { ...starter, description } : state.labelMeta[id]!), issues: 0, seedCount: 0, applied: 'Never', order: i + 1 }
  })
  const realClock = !available('demoCalendar')
  const joined = realClock ? new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : 'Today'
  return {
    settings: {
      ...state.settings,
      username: local ? { [state.session.me]: local.toLowerCase() } : state.settings.username,
      security: { ...state.settings.security, domains: !domain || PUBLIC_MAIL.includes(domain.toLowerCase()) ? [] : [domain.toLowerCase()] },
      agent: { ...state.settings.agent, teams: state.teams.map(t => t.id), draftsUsed: 0, ...(!available('reviews') && { sendThrough: 'Drafts only' }) },
      ...(!available('localSettings') && {
        notifications: { draftReady: true, agentInput: true },
        workspace: { fiscalMonth: 'January', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, region: '' },
      }),
      preferences: { ...state.settings.preferences, home: 'Home' },
      billing: { ...state.settings.billing, plan: 'Free', renews: '', paymentMethod: 'No card on file', billingEmail: info.email || state.settings.billing.billingEmail },
    },
    people: state.people.map(p => ({ ...p, joined })),
    ...(realClock && { agent: { ...state.agent, joined }, orgPeople: { [state.session.me]: { joined, reportsTo: null } } }),
    connections: !available('integrations') ? [] : state.connections.map(c => c.id === 'gmail' ? { ...c, status: 'available', account: info.email || c.account, reconnectedAt: null, draftRestored: false } : c.status === 'connected' ? { ...c, status: 'available' } : c),
    labelMeta,
    ...EMPTY,
    sessions: available('localSessions') ? state.sessions.slice(0, 1) : [],
    computer: emptyComputer(), channels: noChannels(),
  }
}
