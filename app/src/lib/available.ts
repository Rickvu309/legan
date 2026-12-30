import type { FeatureSettings } from '../../../shared/index.ts'
import { remoteMode } from './mode.ts'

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

const DATA_PATHS: ReadonlySet<Feature> = new Set<Feature>(['demoCalendar', 'localDocuments', 'localFiles', 'localChannels', 'localSessions'])

const liveFeatures = (): boolean => import.meta.env?.['VITE_LEGAN_LIVE_FEATURES'] === '1'

const hidden = (feature: Feature): boolean => remoteMode() || (liveFeatures() && !DATA_PATHS.has(feature))

type Membership = { workspaceInvites?: boolean; people: readonly unknown[]; workspace: { isShared?: boolean; role?: string } }

export function available(feature: string, state?: Membership): boolean {
  if (remoteMode() || state?.workspaceInvites !== undefined) {
    if (feature === 'invites') return state?.workspaceInvites === true
    if (feature === 'roles') return !!state?.workspace.isShared || (state?.people.length ?? 0) > 1
  }
  return NEEDS_SERVER.has(feature) ? remoteMode() : !(feature in NO_SERVER) || !hidden(feature as Feature)
}

export function canSeeInvitations(state: Membership): boolean {
  if (state.workspaceInvites === undefined) return available('invites')
  return (state.workspace.role === 'Owner' || state.workspace.role === 'Admin') && (available('invites', state) || available('roles', state))
}

export const hiddenPath = (path: string): boolean => (Object.entries(NO_SERVER) as [Feature, readonly string[]][])
  .some(([feature, paths]) => hidden(feature) && paths.some(p => path === p || path.startsWith(p + '/') || path.startsWith(p + '?')))

export const factoryOn = (state: { settings: { features?: FeatureSettings } }): boolean => state.settings.features?.factory?.enabled ?? !remoteMode()
