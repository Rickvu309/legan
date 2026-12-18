import { nextWake, unreadCount } from '../inbox.js'

export const SYNCED = {
  workspace: 'value',
  people: 'records',
  agent: 'value',
  teams: 'records',
  labels: 'records',
  projects: 'records',
  initiatives: 'records',
  issues: 'records',
  activity: 'map',
  documents: 'records',
  favorites: 'value',
  savedViews: 'records',
  issuesList: 'value',
  inbox: 'records',
  inboxView: 'value',
  searchView: 'value',
  recents: 'value',
  homeDocumentViews: 'map',
  workView: 'value',
  documentView: 'value',
  agentModel: 'value',
  runs: 'records',
  agentSessions: 'records',
  agentStarred: 'value',
  issueFiles: 'map',
  orgPeople: 'map',
  invites: 'records',
  accessRequests: 'map',
  sidebar: 'value',
  orgViews: 'records',
  automations: 'records',
  automationRuns: 'map',
  teamActivity: 'map',
  computer: 'value',
  computers: 'records',
  agentRuns: 'records',
  documentVersions: 'records',
  channels: 'value',
  channelMessages: 'records',
  reviews: 'records',
  reviewsPending: 'value',
  settings: 'value',
  sessions: 'records',
  connections: 'records',
  labelMeta: 'map',
  labelGroups: 'records',
  templates: 'records',
  invoices: 'records',
  auditLog: 'records',
  importJob: 'value',
  documentTemplates: 'records',
  documentGuidelines: 'records',
  deckTemplates: 'records',
  deletedDocuments: 'records',
  library: 'records',
  updates: 'records',
  drafts: 'map',
  pins: 'value',
}

export const MIRRORS = {
  computer: { collection: 'settings', id: 'computer', fields: ['agent', 'models'] },
}

export const FOLDS = {
  activity: 'issue',
}

export const NEWEST_FIRST = {
  inbox: 'at',
}

export const DERIVED = {
  inboxUnread: { from: 'inbox', value: inbox => unreadCount(inbox), next: inbox => nextWake(inbox) },
}

export const STRICT = {
  documents: ['body', 'slides'],
}

export const VALUES = 'storeValues'
export const ORDER = 'storeOrder'
