import type { SyncedKey } from './synced.ts'

type Everybody = readonly ['Owner', 'Admin', 'Member']
type Leads = readonly ['Owner', 'Admin']
type Owner = readonly ['Owner']
type Nobody = readonly []

type Row = { by: 'role' | 'factory' | 'record' | 'person' | 'server'; create: Everybody | Leads | Owner | Nobody; change: Everybody | Leads | Owner | Nobody; delete: Everybody | Leads | Owner | Nobody }
type Each<By extends Row['by'], Roles extends Row['create']> = { by: By; create: Roles; change: Roles; delete: Roles }
type Part = 'subscriptions' | 'teamHome' | 'region'
type Exactly<T> = Record<SyncedKey | Part, Row> & Record<Exclude<keyof T, SyncedKey | Part>, never>
type Complete<T extends Exactly<T>> = T

export type Writers = Complete<{
  labels: { by: 'role'; create: Everybody; change: Leads; delete: Leads }
  labelGroups: Each<'role', Leads>
  labelMeta: Each<'role', Leads>
  templates: Each<'role', Leads>
  documentTemplates: Each<'role', Leads>
  workspace: Each<'role', Owner>
  region: Each<'role', Owner>
  pins: Each<'role', Owner>
  importJob: Each<'role', Owner>
  initiatives: Each<'role', Owner>
  teamHome: Each<'role', Everybody>
  subscriptions: Each<'role', Nobody>
  accessRequests: Each<'role', Nobody>
  auditLog: Each<'role', Nobody>
  reviews: Each<'role', Nobody>
  reviewsPending: Each<'role', Nobody>
  issues: Each<'record', Everybody>
  activity: Each<'record', Everybody>
  projects: Each<'record', Everybody>
  teams: Each<'record', Everybody>
  documents: Each<'record', Everybody>
  savedViews: Each<'record', Everybody>
  orgViews: Each<'record', Everybody>
  people: { by: 'record'; create: Nobody; change: Everybody; delete: Nobody }
  agentSessions: { by: 'record'; create: Nobody; change: Everybody; delete: Nobody }
  settings: Each<'person', Everybody>
  favorites: Each<'person', Everybody>
  sidebar: Each<'person', Everybody>
  recents: Each<'person', Everybody>
  issuesList: Each<'person', Everybody>
  inbox: Each<'person', Everybody>
  inboxView: Each<'person', Everybody>
  searchView: Each<'person', Everybody>
  projectsView: Each<'person', Everybody>
  initiativesView: Each<'person', Everybody>
  viewsView: Each<'person', Everybody>
  workView: Each<'person', Everybody>
  documentView: Each<'person', Everybody>
  factoryViews: Each<'person', Everybody>
  agentModel: Each<'person', Everybody>
  agentStarred: Each<'person', Everybody>
  homeDocumentViews: Each<'person', Everybody>
  drafts: Each<'person', Everybody>
  teamActivity: Each<'server', Nobody>
  runs: Each<'server', Nobody>
  agentRuns: Each<'server', Nobody>
  computers: Each<'server', Nobody>
  agentAccounts: Each<'server', Nobody>
  hubs: Each<'server', Nobody>
  aiSources: Each<'server', Nobody>
  hubUses: Each<'server', Nobody>
  hubPlans: Each<'server', Nobody>
  documentVersions: Each<'server', Nobody>
  factoryRevisions: Each<'server', Nobody>
  workAttempts: Each<'server', Nobody>
  workReviews: Each<'server', Nobody>
  specProposals: Each<'server', Nobody>
  guidanceNotes: Each<'server', Nobody>
  workDeliveries: Each<'server', Nobody>
  checkTries: Each<'server', Nobody>
  factorySuggestions: Each<'server', Nobody>
  updates: Each<'record', Everybody>
  deletedDocuments: Each<'record', Everybody>
  library: Each<'record', Everybody>
  channelMessages: Each<'role', Nobody>
  requirements: { by: 'record'; create: Nobody; change: Everybody; delete: Nobody }
  blueprints: { by: 'record'; create: Nobody; change: Everybody; delete: Nobody }
  workOrders: { by: 'record'; create: Nobody; change: Everybody; delete: Nobody }
  factoryPhases: Each<'record', Everybody>
  factoryComments: Each<'record', Everybody>
  testCases: { by: 'record'; create: Nobody; change: Everybody; delete: Nobody }
  testRuns: { by: 'record'; create: Nobody; change: Everybody; delete: Nobody }
  testResults: { by: 'record'; create: Everybody; change: Nobody; delete: Everybody }
  feedback: { by: 'factory'; create: Nobody; change: Everybody; delete: Nobody }
  feedbackThemes: { by: 'factory'; create: Nobody; change: Everybody; delete: Nobody }
  agent: Each<'role', Owner>
  computer: Each<'role', Owner>
  channels: Each<'role', Owner>
  orgPeople: Each<'role', Owner>
  invites: Each<'role', Owner>
  automations: Each<'role', Owner>
  automationRuns: Each<'role', Owner>
  sessions: Each<'role', Owner>
  connections: Each<'role', Owner>
  invoices: Each<'role', Owner>
  documentGuidelines: Each<'role', Leads>
  deckTemplates: Each<'role', Leads>
}>
