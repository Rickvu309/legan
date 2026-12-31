import type { AgentChat, AgentProfile, AgentRun, AgentSession, Automation, AutomationRun, Channels, ChannelMessage, Computer, ComputerSettings, ThisComputer } from './agents.ts'
import type { DeckTemplate, DeletedDocument, Doc, DocumentGuideline, DocumentTemplate, DocumentVersion, DocumentViewChoice, HomeDocumentView, LibraryItem } from './documents.ts'
import type {
  AgentAccount, Blueprint, CheckTry, FactoryComment, FactoryPhase, FactorySuggestion, FactoryViews, Feedback, FeedbackTheme, GuidanceNote, Requirement, SpecProposal, SpecRevision, TestCase, TestResult, TestRun, WorkAttempt, WorkDelivery, WorkOrder, WorkReview,
} from './factory.ts'
import type { Hub, HubUse } from './hub.ts'
import type { HubPlan } from './hubPlan.ts'
import type { AccessRequest, Favorite, Initiative, Invite, Label, LabelGroup, LabelMeta, OrgPerson, OrgView, Person, Project, Sidebar, Team, Workspace } from './org.ts'
import type { AiSource } from './router.ts'
import type { AuditEntry, Connection, DeviceSession, ImportJob, Invoice, Settings } from './settings.ts'
import type { ActivityItem, InboxItem, InboxView, Issue, IssuesList, IssueTemplate, ListView, ProjectsView, Review, SavedView, SearchView, TeamActivityEntry, Update, UpdateDraft, ViewsView, WorkView } from './work.ts'

export type SyncedRecords = {
  people: Person
  teams: Team
  labels: Label
  projects: Project
  initiatives: Initiative
  issues: Issue
  documents: Doc
  savedViews: SavedView
  inbox: InboxItem
  runs: AgentChat
  agentSessions: AgentSession
  invites: Invite
  orgViews: OrgView
  automations: Automation
  computers: Computer
  agentRuns: AgentRun
  documentVersions: DocumentVersion
  channelMessages: ChannelMessage
  reviews: Review
  sessions: DeviceSession
  connections: Connection
  labelGroups: LabelGroup
  templates: IssueTemplate
  invoices: Invoice
  auditLog: AuditEntry
  documentTemplates: DocumentTemplate
  documentGuidelines: DocumentGuideline
  deckTemplates: DeckTemplate
  deletedDocuments: DeletedDocument
  library: LibraryItem
  updates: Update
  requirements: Requirement
  blueprints: Blueprint
  factoryRevisions: SpecRevision
  workOrders: WorkOrder
  workAttempts: WorkAttempt
  workReviews: WorkReview
  specProposals: SpecProposal
  guidanceNotes: GuidanceNote
  workDeliveries: WorkDelivery
  checkTries: CheckTry
  agentAccounts: AgentAccount
  hubs: Hub
  aiSources: AiSource
  hubUses: HubUse
  hubPlans: HubPlan
  factoryPhases: FactoryPhase
  factoryComments: FactoryComment
  factorySuggestions: FactorySuggestion
  testCases: TestCase
  testRuns: TestRun
  testResults: TestResult
  feedback: Feedback
  feedbackThemes: FeedbackTheme
}

export type SyncedValues = {
  workspace: Workspace
  agent: AgentProfile
  favorites: Favorite[]
  issuesList: IssuesList
  inboxView: InboxView
  searchView: SearchView
  projectsView: ProjectsView
  initiativesView: ListView
  viewsView: ViewsView
  recents: string[]
  workView: WorkView
  documentView: DocumentViewChoice
  agentModel: string
  agentStarred: boolean
  sidebar: Sidebar
  computer: ThisComputer
  channels: Channels
  reviewsPending: number
  settings: Settings
  importJob: ImportJob | null
  pins: string[]
  factoryViews: FactoryViews
}

export type SyncedMaps = {
  activity: ActivityItem[]
  homeDocumentViews: HomeDocumentView
  orgPeople: OrgPerson
  accessRequests: AccessRequest
  automationRuns: AutomationRun[]
  teamActivity: TeamActivityEntry[]
  labelMeta: LabelMeta
  drafts: UpdateDraft
}

export type SyncKind = 'records' | 'value' | 'map'

export type SyncedKey = keyof SyncedRecords | keyof SyncedValues | keyof SyncedMaps

export type SyncedKinds = { [K in keyof SyncedRecords]: 'records' } & { [K in keyof SyncedValues]: 'value' } & { [K in keyof SyncedMaps]: 'map' }

export type SyncedState = { [K in keyof SyncedRecords]: SyncedRecords[K][] } & { [K in keyof SyncedValues]: SyncedValues[K] } & { [K in keyof SyncedMaps]: Record<string, SyncedMaps[K]> }

export type FactoryKey =
  | 'requirements' | 'blueprints' | 'factoryRevisions' | 'workOrders' | 'workAttempts' | 'workReviews' | 'specProposals' | 'guidanceNotes' | 'workDeliveries' | 'checkTries' | 'agentAccounts'
  | 'factoryPhases' | 'factoryComments' | 'factorySuggestions' | 'testCases' | 'testRuns' | 'testResults' | 'feedback' | 'feedbackThemes' | 'factoryViews'

export type UnseededKey = 'agentModel' | 'documentView' | 'projectsView' | 'initiativesView' | 'viewsView' | 'agentRuns' | 'computers' | 'hubs' | 'hubUses' | 'hubPlans' | 'aiSources' | 'documentVersions' | FactoryKey

export type Synced = Omit<SyncedState, UnseededKey> & Partial<Pick<SyncedState, UnseededKey>>

export type Stored<T> = T extends { id: string } ? Omit<T, 'id'> & { id?: string } : T

export type FoldedActivity = Stored<ActivityItem> & { issue: string }

export type ValueRecord<K extends keyof SyncedValues = keyof SyncedValues> = { value: SyncedValues[K] }

export type OrderRecord = { ids: string[] }

export type CollectionData =
  & { [K in keyof SyncedRecords]: Stored<SyncedRecords[K]> }
  & { [K in Exclude<keyof SyncedMaps, 'activity'>]: { value: SyncedMaps[K] } }
  & {
    activity: { value: ActivityItem[] } | FoldedActivity
    storeValues: ValueRecord
    storeOrder: OrderRecord
    settings: ComputerSettings
  }

export type Collection = keyof CollectionData

export type DataOf<C extends string> = C extends Collection ? CollectionData[C] : Record<string, unknown>
