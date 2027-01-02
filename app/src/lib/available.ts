import type { FeatureSettings } from '../../../shared/index.ts'
import { remoteMode } from './mode.ts'
import { productOf } from './places/places.ts'

const NO_SERVER = {
  automations: ['/automations', '/automation', '/settings/automations'],
  reviews: ['/reviews', '/review', '/settings/reviews'],
  integrations: ['/settings/connections/gmail'],
  invites: [],
  roles: [],
  privateTeams: [],
  sharing: [],
  guests: [],
  following: [],
  security: ['/settings/security', '/settings/audit'],
  billing: ['/settings/billing'],
  usage: [],
  agentAccess: ['/settings/agents/legan'],
  demoCalendar: [],
  localDocuments: [],
  localProjectUpdates: [],
  localRunner: [],
  localFiles: [],
  localChannels: [],
  reminders: [],
  presence: [],
  localWorkspace: ['/settings/workspace/delete'],
  supportInbox: [],
  localSessions: [],
  localSettings: ['/settings/project-updates', '/settings/projects/updates'],
} satisfies Record<string, readonly string[]>

const NEEDS_SERVER: ReadonlySet<string> = new Set(['conversation'])

type Feature = keyof typeof NO_SERVER

const DATA_PATHS: ReadonlySet<Feature> = new Set<Feature>(['demoCalendar', 'localDocuments', 'localProjectUpdates', 'localFiles', 'localChannels', 'localSessions'])

const liveFeatures = (): boolean => import.meta.env?.['VITE_LEGAN_LIVE_FEATURES'] === '1'

const hidden = (feature: Feature): boolean => remoteMode() || (liveFeatures() && !DATA_PATHS.has(feature))

type Membership = { workspaceInvites?: boolean; people: readonly unknown[]; workspace: { isShared?: boolean; role?: string } }

type Workspace = { workspaceInvites?: boolean; workspaceFactory?: boolean; workspace?: Membership['workspace'] }

const personal = (state: Workspace) => (!remoteMode() && state.workspaceInvites === undefined) || state.workspace?.role === 'Owner'

export function available(feature: string, state?: Membership): boolean {
  if (feature === 'personalWorkspace') return !!state && personal(state)
  if (remoteMode() || state?.workspaceInvites !== undefined) {
    if (feature === 'conversation' && state) return personal(state)
    if (feature === 'invites') return state?.workspaceInvites === true
    if (feature === 'guests' || feature === 'following') return false
    const shared = !!state?.workspace.isShared || (state?.people.length ?? 0) > 1
    if (feature === 'roles' || feature === 'sharing') return shared
    if (feature === 'privateTeams') return shared || state?.workspaceInvites === true
  }
  return NEEDS_SERVER.has(feature) ? remoteMode() : !(feature in NO_SERVER) || !hidden(feature as Feature)
}

export const hiddenPath = (path: string): boolean => (Object.entries(NO_SERVER) as [Feature, readonly string[]][])
  .some(([feature, paths]) => hidden(feature) && paths.some(p => path === p || path.startsWith(p + '/') || path.startsWith(p + '?')))

const ACCOUNT_PAGES = [
  '/members', '/person', '/invitation', '/invitations', '/teams',
  '/settings/preferences', '/settings/account', '/settings/notifications', '/settings/appearance', '/settings/connected-agents',
  '/settings/workspace', '/settings/teams', '/settings/import', '/settings/security', '/settings/audit', '/settings/billing',
  '/settings/factory', '/settings/documents', '/settings/agents',
] as const

export const officeOpen = (state: { officeClosed?: boolean }): boolean => state.officeClosed !== true

function isOfficePage(to: string): boolean {
  const path = to.split(/[?#]/)[0]!
  const product = productOf(path)
  if (!product || (product.open && product.pages !== '*')) return false
  return path !== '/settings' && !ACCOUNT_PAGES.some(page => path === page || path.startsWith(page + '/'))
}

export const mayShow = (state: { officeClosed?: boolean }, to: string): boolean => officeOpen(state) || !isOfficePage(to)

export function productShown(state: { officeClosed?: boolean }, path: string) {
  const product = productOf(path)
  return !officeOpen(state) && product?.pages === '*' && mayShow(state, path) ? productOf('/factory') : product
}

export const hasFactory = (state: Workspace): boolean => state.workspaceFactory ?? personal(state)

export const factoryOn = (state: Workspace & { settings: { features?: FeatureSettings } }): boolean =>
  hasFactory(state) && (state.settings.features?.factory?.enabled ?? !remoteMode())
