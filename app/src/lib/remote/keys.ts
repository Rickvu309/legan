import type { InboxItem, SyncedKey, SyncedKinds, SyncedValues } from '../../../../shared/index.ts'
import { nextWake, unreadCount } from '../inbox.ts'

export const SYNCED: SyncedKinds = {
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
  projectsView: 'value',
  initiativesView: 'value',
  viewsView: 'value',
  recents: 'value',
  homeDocumentViews: 'map',
  workView: 'value',
  documentView: 'value',
  agentModel: 'value',
  runs: 'records',
  agentSessions: 'records',
  agentStarred: 'value',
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
  requirements: 'records',
  blueprints: 'records',
  factoryRevisions: 'records',
  workOrders: 'records',
  workAttempts: 'records',
  workReviews: 'records',
  specProposals: 'records',
  guidanceNotes: 'records',
  workDeliveries: 'records',
  checkTries: 'records',
  agentAccounts: 'records',
  hubs: 'records',
  aiSources: 'records',
  hubUses: 'records',
  hubPlans: 'records',
  factoryPhases: 'records',
  factoryComments: 'records',
  factorySuggestions: 'records',
  testCases: 'records',
  testRuns: 'records',
  testResults: 'records',
  feedback: 'records',
  feedbackThemes: 'records',
  factoryViews: 'value',
}

export type Mirror<K extends keyof SyncedValues> = { collection: string; id: string; fields: readonly (keyof SyncedValues[K] & string)[] }

export const MIRRORS: { [K in keyof SyncedValues]?: Mirror<K> } = {
  computer: { collection: 'settings', id: 'computer', fields: ['agent', 'models', 'machine', 'routes', 'subagents', 'otherChats'] },
}

export const FOLDS: Partial<Record<keyof SyncedKinds, string>> = {
  activity: 'issue',
}

export const NEWEST_FIRST: Partial<Record<keyof SyncedKinds, string>> = {
  inbox: 'at',
}

export type Derived = { from: 'inbox'; value: (inbox: readonly InboxItem[]) => number; next: (inbox: readonly InboxItem[]) => number | null }

export const DERIVED: Record<string, Derived> = {
  inboxUnread: { from: 'inbox', value: inbox => unreadCount(inbox), next: inbox => nextWake(inbox) },
}

export const STRICT: Partial<Record<string, readonly string[]>> = {
  documents: ['body', 'slides', 'design'],
}

export const JOINED: Partial<Record<string, readonly string[]>> = {
  activity: ['text', 'replies', 'reactions'],
  issues: ['reactions', 'labels', 'files', 'links'],
  projects: ['comments', 'activity', 'milestones', 'files', 'resources', 'labels', 'members'],
  initiatives: ['comments', 'activity', 'projects'],
  documents: ['access', 'visibility'],
  documentTemplates: ['fields'],
  teams: ['members'],
  people: ['teams'],
  favorites: ['value'],
}

export const ALONGSIDE: Partial<Record<string, readonly string[]>> = {
  documents: ['draft', 'owner'],
}

export const ASKED: Partial<Record<string, readonly string[]>> = {
  issues: ['title', 'status', 'description', 'priority', 'assignee', 'project', 'due', 'dueFull', 'dueSort', 'dueDate'],
  projects: ['name', 'summary', 'status'],
  factoryPhases: ['name'],
  documents: ['title', 'status'],
}

export const ASKED_ON_PAGE: ReadonlySet<string> = new Set<SyncedKey>(['requirements', 'blueprints', 'workOrders', 'testCases', 'testRuns', 'feedback', 'feedbackThemes'])
export const NEVER_ASKED: ReadonlySet<string> = new Set(['order', 'updatedAt'])

export const TOGETHER: Partial<Record<string, { by: string; fields: readonly string[] }>> = {
  issues: { by: 'dueDate', fields: ['due', 'dueFull', 'dueSort', 'dueDate'] },
}

export const VALUES = 'storeValues'
export const ORDER = 'storeOrder'
