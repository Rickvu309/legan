import type { AgentSignature } from './work.ts'

export type HealthLabel = 'On track' | 'At risk' | 'Off track'

export type PriorityId = 'none' | 'urgent' | 'high' | 'medium' | 'low'

export type HomeDocumentResource = {
  id: string
  doc: string
}

export type HomeLinkResource = {
  id: string
  title: string
  url: string
}

export type HomeResource = HomeDocumentResource | HomeLinkResource

export type HomeSection = {
  id: string
  name: string
  items: HomeResource[]
  collapsed?: boolean
}

export type Workspace = {
  id: string
  name: string
  initials: string
  slug: string
  color?: string
  description: string
  homeSections?: HomeSection[]
}

export type PersonRole = 'Admin' | 'Member' | 'Guest'

export type Person = {
  id: string
  name: string
  first: string
  initials: string
  color: string
  email?: string
  title: string
  role: PersonRole
  factory?: boolean
  teams: string[]
  online: boolean
  lastSeen: string
  localTime: string
  joined?: string
  username?: string
}

export type TeamAccess = 'open' | 'invite'

export type Team = {
  id: string
  name: string
  key: string
  icon: string
  color?: string
  description: string
  lead: string | null
  members?: string[]
  joined: boolean
  pinned: boolean
  created: string
  access?: TeamAccess
  archived?: boolean
  pinnedBeforeArchive?: boolean
  homeSections?: HomeSection[]
}

export type Label = {
  id: string
  name: string
  color: string
  group?: string
}

export type LabelMeta = {
  description: string
  issues?: number
  seedCount?: number
  applied?: string
  created?: string
  order?: number
}

export type LabelGroup = {
  id: string
  name: string
}

export type ActivityNote = {
  id: string
  who: string
  text: string
  time: string
  agent?: AgentSignature
}

export type Milestone = {
  id: string
  name: string
  date: string
  done: boolean
  count: number
  total: number
}

export type ProjectCounts = {
  done: number
  active: number
  todo: number
}

export type ProjectDay = ProjectCounts & { day: string }

export type ProjectHistory = Record<string, ProjectDay[]>

export type ProjectFile = {
  id: string
  fileId?: string
  name: string
  kind: string | null
  size: number
  addedAt: string
  addedBy: string
  usedByLegan: boolean
  excerpt?: string[]
  text?: string
  lineCount?: number | null
  truncated?: boolean
  damaged?: true
  closed?: true
}

export type ProjectStatus = 'backlog' | 'planned' | 'active' | 'completed' | 'canceled'

export type ProjectReminder = 'In one hour' | 'Tomorrow' | 'Next week'

export type Project = {
  id: string
  name: string
  team: string
  health: HealthLabel
  priority: PriorityId
  lead: string | null
  target: string
  issues: number
  progress: number
  status: ProjectStatus
  initiative: string | null
  creator?: string
  start?: string
  summary?: string
  description?: string
  descriptionBody?: unknown[]
  outside?: boolean
  agentWords?: string
  members?: string[]
  labels?: string[]
  color?: string | null
  resources?: string[]
  milestones?: Milestone[]
  counts?: ProjectCounts
  activity?: ActivityNote[]
  files?: ProjectFile[]
  repository?: string | null
  starred?: boolean
  unsubscribed?: boolean
  reminder?: ProjectReminder | null
  reviewLimit?: number
  factoryModules?: { order: string[]; hidden: string[] } | null
}

export type InitiativeStatus = 'planned' | 'active' | 'completed' | 'canceled'

export type Initiative = {
  id: string
  name: string
  health: HealthLabel
  owner: string
  target: string
  progress: number
  status: InitiativeStatus
  projects: string[]
  creator?: string
  summary?: string
  description?: string
  descriptionBody?: unknown[]
  activity?: ActivityNote[]
  color?: string | null
  starred?: boolean
  unsubscribed?: boolean
}

export type OrgPerson = {
  joined: string
  reportsTo: string | null
}

export type InviteRole = 'Member' | 'Guest'

export type Invite = {
  id: string
  email: string
  role: InviteRole
  teams: string[]
  sentAt: string
}

export type AccessRequest = {
  at: string
  note: string
}

export type OrgView = {
  id: string
  kind: string
  name: string
  rules: string[]
  owner: string
  shared: string
  updated: string
  favorite?: boolean
}

export type SidebarFolder = {
  id: string
  name: string
  items: string[]
}

export type Sidebar = {
  hidden: string[]
  folders: SidebarFolder[]
}

export type FavoriteKind = 'issue' | 'team' | 'team-issues' | 'team-projects' | 'team-triage'

export type Favorite = {
  kind: FavoriteKind
  id: string
  label?: string
}
