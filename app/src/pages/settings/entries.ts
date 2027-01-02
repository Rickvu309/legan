import { may } from '../../lib/rights/rights.ts'
import { hiddenPath, mayShow, officeOpen } from '../../lib/available.ts'
import type { AppState } from '../../lib/store.ts'
import { sourceOf } from '../../lib/triage.ts'
import { channelPath } from './moved.ts'

export const CONNECTED = 'connected-agents'

type Entry = { label: string; beside?: string; icon: string; to: string; words?: string }

const channel = (kind: 'email' | 'telegram'): Entry => {
  const { label, icon } = sourceOf(kind)
  return { label, icon, to: channelPath(kind) }
}

const ENTRIES = {
  overview: { label: 'Overview', icon: 'sOverview', to: '/settings' },
  preferences: { label: 'Preferences', icon: 'sPrefs', to: '/settings/preferences' },
  account: { label: 'Profile', icon: 'sAccount', to: '/settings/account' },
  notifications: { label: 'Notifications', icon: 'sNotif', to: '/settings/notifications' },
  appearance: { label: 'Appearance', icon: 'sAppearance', to: '/settings/appearance' },
  'connected-agents': { label: 'Connected agents', icon: 'sAgents', to: '/settings/connected-agents' },
  general: { label: 'Workspace', beside: 'General', icon: 'sGeneral', to: '/settings/workspace' },
  members: { label: 'Members', icon: 'people', to: '/members' },
  teams: { label: 'Teams', icon: 'teamClient', to: '/teams' },
  router: { label: 'Computers', icon: 'computer', to: '/router', words: 'router' },
  import: { label: 'Import', icon: 'sImport', to: '/settings/import' },
  security: { label: 'Security', icon: 'sSecurity', to: '/settings/security' },
  billing: { label: 'Billing', icon: 'finance', to: '/settings/billing' },
  labels: { label: 'Labels', icon: 'sLabels', to: '/settings/labels' },
  templates: { label: 'Templates', icon: 'teamOps', to: '/settings/templates' },
  'project-statuses': { label: 'Project statuses', icon: 'projects', to: '/settings/project-statuses' },
  'project-updates': { label: 'Project updates', icon: 'insights', to: '/settings/project-updates' },
  documents: { label: 'Documents', icon: 'documents', to: '/settings/documents' },
  initiatives: { label: 'Initiatives', icon: 'initiatives', to: '/settings/initiatives' },
  reviews: { label: 'Reviews', icon: 'railReviews', to: '/settings/reviews' },
  automations: { label: 'Automations', icon: 'automations', to: '/settings/automations' },
  agents: { label: 'AI & agents', icon: 'sAgents', to: '/settings/agents' },
  work: { label: 'Work', icon: 'railWork', to: '/settings/work' },
  connections: { label: 'Integrations', icon: 'sConn', to: '/settings/connections' },
  gmail: { label: 'Gmail', icon: 'sGmail', to: '/settings/connections/gmail' },
  email: channel('email'),
  telegram: channel('telegram'),
  factory: { label: 'Software factory', icon: 'gear', to: '/settings/factory' },
} satisfies Record<string, Entry>

type EntryId = keyof typeof ENTRIES

type Menu = readonly { group?: string; ids: readonly EntryId[] }[]

const OFFICE_MENU: Menu = [
  { ids: ['overview'] },
  { group: 'My account', ids: ['preferences', 'account', 'notifications', 'appearance', CONNECTED] },
  { group: 'Workspace', ids: ['general', 'members', 'teams', 'router', 'import', 'security', 'billing'] },
  { group: 'Office', ids: ['labels', 'templates', 'project-statuses', 'project-updates', 'documents', 'initiatives', 'reviews', 'automations', 'agents', 'work', 'connections', 'gmail', 'email', 'telegram'] },
  { group: 'Factory', ids: ['factory'] },
]

const FACTORY_MENU: Menu = [
  { group: 'Account', ids: ['account', 'preferences', 'notifications', 'appearance', CONNECTED] },
  { group: 'Workspace', ids: ['general', 'members', 'teams', 'router', 'import', 'security', 'billing'] },
  { group: 'Factory', ids: ['agents', 'documents', 'factory'] },
]

export type NavItem = { id: string; label: string; icon: string; to: string; words?: string; hits?: string[] }

export type NavGroup = { group?: string; items: NavItem[] }

type Viewer = Partial<Pick<AppState, 'workspace' | 'officeClosed'>> & { agentsListed?: boolean }

const CHANNELS: ReadonlySet<string> = new Set(['connections', 'email', 'telegram'])

export const mayOpen = (id: string, state?: Pick<AppState, 'workspace'>): boolean =>
  CHANNELS.has(id) ? may('channels', 'change', state) : id === 'import' ? may('importJob', 'create', state) : id !== 'factory' || may('workspace', 'change', state)

const menuOf = (state: Viewer): NavGroup[] => {
  const office = officeOpen(state)
  return (office ? OFFICE_MENU : FACTORY_MENU).map(({ group, ids }) => ({ ...(group && { group }), items: ids.map(id => {
    const { beside, ...entry }: Entry = ENTRIES[id]
    return { id, ...entry, ...(beside && !office && { label: beside }) }
  }) }))
}

export const shownGroups = (state: Viewer = {}): NavGroup[] => menuOf(state)
  .map(g => ({ ...g, items: g.items.filter(i => (i.id !== CONNECTED || state.agentsListed) && mayOpen(i.id, state as AppState) && !hiddenPath(i.to) && mayShow(state, i.to)) }))
  .filter(g => g.items.length)

export function entryAt(path: string): string {
  const [, area, section, id] = path.split('/')
  if (area !== 'settings') return area === 'teams' || area === 'invitations' ? area : 'members'
  if (!section) return 'overview'
  if (section === 'workspace') return 'general'
  if (section === 'audit') return 'security'
  if (section === 'connections') return id === 'gmail' ? id : 'connections'
  if (section === 'projects') return id === 'updates' ? 'project-updates' : 'project-statuses'
  return section
}

export function crumbsAt(path: string, state: Viewer, below?: string): { label: string; to?: string }[] {
  const entry = entryAt(path)
  const group = menuOf(state).find(({ items }) => items.some(item => item.id === entry))
  const page = group?.items.find(item => item.id === entry)
  if (!group?.group || !page) return []
  const first = shownGroups(state).find(one => one.group === group.group)?.items[0] ?? page
  return [{ label: group.group, to: first.to }, ...below ? [{ label: page.label, to: page.to }, { label: below }] : [{ label: page.label }]]
}
