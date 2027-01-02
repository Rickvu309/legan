import { may } from '../../lib/rights/rights.ts'
import { hiddenPath, mayShow, officeOpen } from '../../lib/available.ts'
import type { AppState } from '../../lib/store.ts'
import { channelPath } from './moved.ts'

export type NavItem = { id: string; label: string; icon: string; to?: string; words?: string; hits?: string[] }

export type NavGroup = { group?: string; items: NavItem[] }

const CHANNELS: ReadonlySet<string> = new Set(['connections', 'email', 'telegram'])

export const mayOpen = (id: string, state?: Pick<AppState, 'workspace'>): boolean =>
  CHANNELS.has(id) ? may('channels', 'change', state) : id === 'import' ? may('importJob', 'create', state) : id !== 'factory' || may('workspace', 'change', state)

export const SETTINGS_GROUPS: readonly NavGroup[] = [
  { items: [{ id: 'overview', label: 'Overview', icon: 'sOverview', to: '/settings' }] },
  { group: 'My account', items: [
    { id: 'preferences', label: 'Preferences', icon: 'sPrefs', to: '/settings/preferences' },
    { id: 'account', label: 'Profile', icon: 'sAccount', to: '/settings/account' },
    { id: 'notifications', label: 'Notifications', icon: 'sNotif', to: '/settings/notifications' },
    { id: 'appearance', label: 'Appearance', icon: 'sAppearance', to: '/settings/appearance' },
    { id: 'connected-agents', label: 'Connected agents', icon: 'sAgents', to: '/settings/connected-agents' },
  ] },
  { group: 'Workspace', items: [
    { id: 'general', label: 'Workspace', icon: 'sGeneral', to: '/settings/workspace' },
    { id: 'members', label: 'Members', icon: 'people', to: '/members' },
    { id: 'teams', label: 'Teams', icon: 'teamClient', to: '/teams' },
    { id: 'router', label: 'Computers', icon: 'computer', to: '/router', words: 'router' },
    { id: 'import', label: 'Import', icon: 'sImport', to: '/settings/import' },
    { id: 'security', label: 'Security', icon: 'sSecurity', to: '/settings/security' },
    { id: 'billing', label: 'Billing', icon: 'finance', to: '/settings/billing' },
  ] },
  { group: 'Office', items: [
    { id: 'labels', label: 'Labels', icon: 'sLabels', to: '/settings/labels' },
    { id: 'templates', label: 'Templates', icon: 'teamOps', to: '/settings/templates' },
    { id: 'project-statuses', label: 'Project statuses', icon: 'projects', to: '/settings/project-statuses' },
    { id: 'project-updates', label: 'Project updates', icon: 'insights', to: '/settings/project-updates' },
    { id: 'documents', label: 'Documents', icon: 'documents', to: '/settings/documents' },
    { id: 'initiatives', label: 'Initiatives', icon: 'initiatives', to: '/settings/initiatives' },
    { id: 'reviews', label: 'Reviews', icon: 'railReviews', to: '/settings/reviews' },
    { id: 'automations', label: 'Automations', icon: 'automations', to: '/settings/automations' },
    { id: 'agents', label: 'AI & agents', icon: 'sAgents', to: '/settings/agents' },
    { id: 'work', label: 'Work', icon: 'railWork', to: '/settings/work' },
    { id: 'connections', label: 'Integrations', icon: 'sConn', to: '/settings/connections' },
    { id: 'gmail', label: 'Gmail', icon: 'sGmail', to: '/settings/connections/gmail' },
    { id: 'email', label: 'Email', icon: 'mail', to: channelPath('email') },
    { id: 'telegram', label: 'Telegram', icon: 'telegram', to: channelPath('telegram') },
  ] },
  { group: 'Factory', items: [
    { id: 'factory', label: 'Software factory', icon: 'gear', to: '/settings/factory' },
  ] },
]

const withoutOffice = (groups: readonly NavGroup[]): NavGroup[] => {
  const kept = groups.find(g => g.group === 'Office')?.items ?? []
  return groups.filter(g => g.group !== 'Office').map(g => g.group === 'Factory' ? { ...g, items: [...kept, ...g.items] } : g)
}

export const shownGroups = (groups: readonly NavGroup[], state?: Pick<AppState, 'workspace' | 'officeClosed'>): NavGroup[] => (officeOpen(state ?? {}) ? groups : withoutOffice(groups))
  .map(g => ({ ...g, items: g.items.filter(i => mayOpen(i.id, state) && (!i.to || (!hiddenPath(i.to) && mayShow(state ?? {}, i.to)))) }))
  .filter(g => g.items.length)
