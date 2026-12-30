import type { AgentSignature } from './work.ts'

export type NotificationSettings = {
  draftReady: boolean
  agentInput: boolean
  connectionLost?: boolean
  emailSent?: boolean
  assigned?: boolean
  mentions?: boolean
  digest?: 'Off' | 'Daily' | 'Weekly'
}

export type HomeView = 'My issues' | 'Team issues' | 'Home' | 'Inbox' | 'Work' | 'Reviews'

export type PreferenceSettings = {
  home: HomeView
  names: 'Full name' | 'First name'
  weekStart: 'Monday' | 'Sunday' | 'Saturday'
  theme: 'System' | 'Light' | 'Dark'
  language: 'English' | 'Tiếng Việt'
  timeFormat: '12-hour' | '24-hour'
  sourcesBeside: boolean
  pointerCursors: boolean
}

export type Month =
  | 'January' | 'February' | 'March' | 'April' | 'May' | 'June'
  | 'July' | 'August' | 'September' | 'October' | 'November' | 'December'

export type WorkspaceSettings = {
  fiscalMonth: Month
  timeZone: string
  region: string
}

export type SecuritySettings = {
  emailCode: boolean
  google: boolean
  domains: string[]
  invite: 'Admins' | 'Members'
  session: '7 days' | '30 days' | '90 days'
}

export type AgentSettings = {
  enabled: boolean
  assigners: 'Team members' | 'Admins only' | 'Anyone'
  feedback: boolean
  approver: 'Issue owner' | 'Team lead' | 'Any admin'
  teams: string[]
  sources: 'Linked only' | 'Linked and team files'
  sendThrough: 'Gmail' | 'Drafts only'
  draftsUsed: number
}

export type Plan = 'Free' | 'Team' | 'Business'

export type BillingSettings = {
  plan: Plan
  paymentMethod: string
  billingEmail: string
  renews: string
}

export type ProjectUpdatesFeature = {
  reminders?: boolean
  cadence?: 'Weekly' | 'Every two weeks' | 'Monthly'
  day?: 'Monday' | 'Wednesday' | 'Friday'
}

export type ProjectStatusesFeature = {
  health?: boolean
}

export type WorkFeature = {
  enabled?: boolean
  retention?: '30 days' | '90 days' | '1 year' | 'Forever'
}

export type AutomationsFeature = {
  enabled?: boolean
  who?: 'All members' | 'Admins only'
  notify?: boolean
}

export type ReviewsFeature = {
  expire?: 'Never' | 'After 7 days' | 'After 30 days'
}

export type InitiativesFeature = {
  enabled?: boolean
  updates?: 'Off' | 'Weekly' | 'Monthly'
}

export type DocumentAccess = 'Workspace' | 'Team' | 'Only me'

export type DocumentsFeature = {
  access?: DocumentAccess
  history?: boolean
  export?: boolean
}

export type FactoryFeature = { enabled?: boolean }

export type FeatureSettings = {
  'project-updates'?: ProjectUpdatesFeature
  'project-statuses'?: ProjectStatusesFeature
  work?: WorkFeature
  automations?: AutomationsFeature
  reviews?: ReviewsFeature
  initiatives?: InitiativesFeature
  documents?: DocumentsFeature
  factory?: FactoryFeature
}

export type Settings = {
  username: Record<string, string>
  notifications: NotificationSettings
  preferences: PreferenceSettings
  workspace: WorkspaceSettings
  security: SecuritySettings
  agent: AgentSettings
  billing: BillingSettings
  features?: FeatureSettings
}

export type DeviceSession = {
  id: string
  browser: string | null
  signedInAt: string
  lastUsedAt: string
  current: boolean
}

export type ConnectionStatus = 'connected' | 'available' | 'needs-signin'

export type Connection = {
  id: string
  name: string
  description: string
  status: ConnectionStatus
  account?: string
  reconnectedAt?: string | null
  draftRestored?: boolean
}

export type Invoice = {
  id: string
  date: string
  amount: number
  status: string
}

export type AuditEntry = {
  id: string
  date: string
  time: string
  actor: string
  agent?: AgentSignature
  event: string
  issue: string | null
}

export type ImportField = 'Title' | 'Description' | 'Owner' | 'Team' | 'Due date' | 'Creation date' | 'Priority'

export type ImportError =
  | 'Missing title'
  | 'Unknown team'
  | 'Use YYYY-MM-DD for the due date'
  | 'Unknown priority'
  | 'Unknown owner'
  | 'Missing owner'

export type ImportRow = {
  row: number
  title: string
  description: string
  team?: string
  assignee?: string | null
  dueDate: string | null
  createdAt?: string
  priority: string
}

export type ImportSkippedRow = ImportRow & {
  error: ImportError
}

export type ImportJob = {
  file: string
  startedBy: string
  started: string
  finished: string | null
  team?: string | null
  rows: number
  total: number
  created: number
  processed?: number
  pending?: ImportRow[]
  status: 'running' | 'done'
  columns: ImportField[]
  skipped: ImportSkippedRow[]
}
