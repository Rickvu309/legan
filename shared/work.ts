export type IssueStatusLabel = 'Triage' | 'Backlog' | 'Todo' | 'In Progress' | 'In Review' | 'Done' | 'Canceled'

export type IssueDraftRef = { name: string; revision: number }

export type IssueReviewer = { person: string; role: string }

export type MaxFileBytes = 52_428_800

export type IssueFile = { fileId: string; name: string; size: number; text: string; lineCount: number | null; truncated: boolean; damaged?: true }

export type IssueBuild = { agent: string; model: string | null; usualModel?: boolean; at: string }

export type MessageSource = { kind: string; from: string; name: string | null }

export type IssueSource = MessageSource & { message: string; at: string }

export type IssueDeclined = { reason?: string }

export type WebAnswer = { by: string; at: string; covers?: string[] }

export type Issue = {
  id: string
  team: string | null
  title: string
  description?: string
  status: string
  priority: string
  assignee: string | null
  creator: string | null
  labels: string[]
  project?: string | null
  parent?: string | null
  due?: string | null
  dueFull?: string | null
  dueSort?: number | null
  dueDate?: string | null
  subscribed?: boolean
  created?: string
  createdAt?: string
  changedAt?: string
  finishedAt?: string | null
  draft?: boolean
  drafts?: IssueDraftRef[]
  reviewers?: IssueReviewer[]
  links?: string[]
  files?: IssueFile[]
  reactions?: Record<string, string[]>
  build?: IssueBuild
  delegate?: string | null
  importedPrivate?: boolean
  declined?: IssueDeclined
  source?: IssueSource
  outside?: boolean
  web?: WebAnswer | null
  agentWords?: string
  document?: string
}

export type CreatedIssue = Issue & { createdAt: string }

export type NewIssueInput = Issue & Required<Pick<Issue, 'dueDate' | 'dueSort'>>

export type ActivityFile = { fileId: string; name: string; path?: string }

export type ActivityAttachment = string | ActivityFile | IssueFile

export type ActivityLink = { label: string; to: string }

export type Delivery = {
  channel: string
  what: 'result' | 'question' | 'stopped' | 'failed'
  outcome: 'sent' | 'part' | 'not_sent' | 'unknown'
  reason: 'not_connected' | 'refused' | 'lost_contact' | 'held_back' | null
}

export type AgentSignature = { id: string; name: string }

export type ActivityReply = {
  id: string
  who: string
  agent?: AgentSignature
  text: string
  edited?: true
  time: string
  at?: string
  attach?: ActivityAttachment[]
  draft?: IssueDraftRef
}

export type ActivityItem = {
  id: string
  kind: 'event' | 'comment' | 'session'
  who: string | null
  agent?: AgentSignature
  text?: string
  time?: string
  at?: string
  issue?: string
  replies?: ActivityReply[]
  attach?: ActivityAttachment[]
  link?: ActivityLink
  session?: string
  run?: string
  unsent?: true | null
  edited?: true
  reactions?: Record<string, string[]>
  delivery?: Delivery
  source?: MessageSource
  outside?: boolean
  document?: string
  version?: number
}

export type NewActivityReply = ActivityReply & { at: string }

export type NewActivityItem = ActivityItem & { issue: string; at: string; replies?: NewActivityReply[] }

export type RunOutcome = 'queued' | 'working' | 'waiting_input' | 'done' | 'failed' | 'stopped' | 'interrupted' | 'lost'

export type InboxCard = { icon: string; title: string; meta: string[]; to: string }

export type InboxBody = { time: string; text: string; card?: InboxCard; actions: string[]; reply: string }

export type NewInboxItem = InboxItem & { at: string }

export type InboxItem = {
  id: string
  issue: string | null
  who: string
  agent?: AgentSignature
  kind: 'mention' | 'agent' | 'assigned' | 'triage'
  line: string
  time?: string
  at?: string
  read: boolean
  archived: boolean
  snoozed: string | null
  body?: InboxBody
  session?: string
  run?: string
  outcome?: RunOutcome
  detail?: string | null
  comment?: string
}

export type ListFilter = {
  id: string
  key: string
  val: string
  field: string
  fieldIcon: string
  operator: 'is' | 'is not'
  value: string
}

export type InboxView = {
  unreadOnly: boolean
  filters: ListFilter[]
  order: 'new' | 'old' | 'priority'
  grouping: 'none' | 'type'
  priorityInbox: boolean
  showSnoozed: boolean
  unreadFirst: boolean
}

export type SearchView = {
  order: 'relevance' | 'updated' | 'created'
  done: boolean
  filters: ListFilter[]
}

export type ListView = {
  ordering: string
  dir: 'asc' | 'desc'
  props: Record<string, boolean>
}

export type ProjectsView = ListView & {
  layout: 'list' | 'board'
  grouping: string
  closed: string
  collapsed: Record<string, boolean>
}

export type ViewsView = ListView & { mine: boolean }

export type IssueFilter = { field: string; values: string[]; not?: boolean }

export type IssueListPrefs = {
  view: 'list' | 'board'
  grouping: string
  subGrouping: string
  ordering: string
  orderDirection: 'asc' | 'desc'
  completedByRecency: boolean
  subIssues: boolean
  completed: string
  nested: string
  props: Record<string, boolean>
  collapsed: Record<string, boolean>
  boardShow?: string[]
  boardHide?: string[]
}

export type IssuesList = {
  prefs: Record<string, IssueListPrefs>
  filters: Record<string, IssueFilter[]>
}

export type SavedViewBase = {
  id: string
  name: string
  owner: string
  shared: string
  updated: string
  favorite: boolean
  filters: string[]
}

export type SavedIssueView = SavedViewBase & {
  kind: 'issues'
  team: string | null
  spec: IssueFilter[]
  tab?: string
  prefs: IssueListPrefs
  count: number
}

export type SavedProjectView = SavedViewBase & {
  kind: 'projects'
  rules: string[]
}

export type SavedView = SavedIssueView | SavedProjectView

export type WorkRunWith = { agent?: string; pickedAgent?: true; model: string | null; usualModel?: boolean; machine?: string | null }

export type WorkView = {
  collapseRunning: boolean
  tip: boolean
  ordering: 'activity' | 'created'
  autoArchive: 'never' | '12h' | '1d' | '1w'
  doneOpen: boolean
  show?: 'all' | 'chat' | 'action'
  grouping?: 'project' | 'none'
  hidden?: string[]
  closedGroups?: string[]
  doneSize?: number
  runWith?: WorkRunWith
}

export type TeamActivityEntry = {
  id: string
  who: string
  text: string
  sub?: string
  sub2?: string
  ref?: string
  to?: string
  time: string
  group?: string
}

export type IssueTemplate = {
  id: string
  type: 'draft' | 'issue'
  name: string
  subject: string
  body: string
  team?: string
  owner: string
  updated: string
}

export type UpdateLink = { type: 'issue' | 'doc'; id: string }

export type Update = {
  id: string
  kind: 'project' | 'initiative'
  target: string
  who: string
  date: string
  time?: string
  health: string
  style: 'plain' | 'bullets'
  lines: string[]
  summary: string
  links: UpdateLink[]
  pct?: number
  agent?: AgentSignature
  outside?: boolean
}

export type UpdateDraft = {
  health: string
  by: string | null
  author: string
  lines: string[]
  links: UpdateLink[]
}

export type ReviewStatus = 'draft' | 'ready' | 'waiting' | 'needs-input' | 'failed' | 'changes-requested' | 'changes' | 'audience-approved' | 'recovered' | 'delivering' | 'partial' | 'sent' | 'approved' | 'canceled' | 'discarded'

export type ReviewKind = 'email' | 'doc' | 'digest'

export type ReviewRevision = { n: number; by: string; at: string; body: string; prompt?: string; promptBy?: string; promptAt?: string }

export type ReviewProposal = { n: number; body: string; prompt: string; at: string; by: string }

export type ReviewLocalEdit = { body: string; at: string }

export type ReviewConflict = { mine: string; mineAt: string; online: string; onlineRev: number }

export type ReviewRecipient = { name: string; address: string }

export type ReviewAudienceTarget = { audience: true; label: string }

export type ReviewGroupTarget = { label: string | undefined; count: string }

export type ReviewEmail = { from: string; fromAddress: string; subject: string; to: ReviewRecipient | ReviewAudienceTarget | ReviewGroupTarget | null }

export type ReviewAudienceRemoval = { id: number; at: string }

export type ReviewAudience = { label: string; snapshot: string; extraUnsub: number[]; previous: number | null; removed: ReviewAudienceRemoval[] }

export type ReviewReviewer = { person: string; role: string; requested: boolean; decision: 'approved' | 'changes' | null; at?: string | null; note?: string | null; passive?: true }

export type ReviewFeedback = { by: string; text: string; at: string }

export type ReviewLogEntry = { id: string; state: 'ok' | 'wait' | 'bad'; title: string; sub: string; time: string; who?: string }

export type ReviewBrief = { title: string; rev: number; to: string }

export type ReviewInputOption = { name: string; address: string; note: string; label: string }

export type ReviewInvoice = { file: string; client: string; due: string }

export type ReviewInputReply = { name: string; initials: string; date: string; time: string; text: string }

export type ReviewInput = { invoice: ReviewInvoice; reply: ReviewInputReply; options: ReviewInputOption[] }

export type ReviewAttachment = { file: string; note: string }

export type ReviewFailure = { reason: string; detail: string; label: string; saved: string }

export type ReviewRecipientNote = { title: string; sub: string }

export type ReviewDocSection = { q: string; a: string }

export type ReviewDocLink = { icon: string; label: string; to: string }

export type ReviewDoc = { name: string; rev: number; requestedAt: string; sections: ReviewDocSection[]; links: ReviewDocLink[] }

export type ReviewDigestCard = { icon: string; title: string; sub: string; to: string }

export type ReviewDigest = { date: string; cards: ReviewDigestCard[] }

export type Review = {
  id: string
  issue: string | null
  kind: ReviewKind
  name?: string
  title: string
  creator: string
  owner: string
  status: ReviewStatus
  age: number
  rev?: number
  revisions?: ReviewRevision[]
  email?: ReviewEmail
  proposal?: ReviewProposal | null
  local?: ReviewLocalEdit | null
  conflict?: ReviewConflict | null
  brief?: ReviewBrief
  audience?: ReviewAudience
  reviewers: ReviewReviewer[]
  feedback: ReviewFeedback | null
  log: ReviewLogEntry[]
  sentAt?: string | null
  gmail?: string
  failed?: number[]
  accepted?: number
  input?: ReviewInput
  attachment?: ReviewAttachment
  recipientNote?: ReviewRecipientNote | null
  failure?: ReviewFailure
  doc?: ReviewDoc
  digest?: ReviewDigest
}
