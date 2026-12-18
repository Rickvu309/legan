import { remoteMode } from './mode.js'

const NO_SERVER = {
  automations: ['/automations', '/automation', '/settings/automations'],
  reviews: ['/reviews', '/review', '/settings/reviews'],
  integrations: ['/settings/connections/gmail'],
  members: ['/invitation'],
  security: ['/settings/security', '/settings/audit'],
  billing: ['/settings/billing'],
  usage: [],
  sessions: [],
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
  localSettings: ['/settings/project-updates', '/settings/projects/updates'],
}

export const available = feature => !remoteMode() || !(feature in NO_SERVER)

export const hiddenPath = path => remoteMode() && Object.values(NO_SERVER).some(paths => paths.some(p => path === p || path.startsWith(p + '/') || path.startsWith(p + '?')))
