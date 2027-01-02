import type { MachineGitHub, MachineProxy, MachineRepository, WorkFailure, WorkSpec, WorkTarget } from './factory.ts'
import type { AccountOrder, RunChoice, SourcePick, SourceRoutes, WorkKind } from './router.ts'
import type { SubagentsTalkSign } from './subagents.ts'
import type { ActivityFile, ActivityLink, AgentSignature, WebAnswer } from './work.ts'

export type AgentId = 'claude' | 'codex' | 'grok'

export type RunState = 'queued' | 'running' | 'stopping' | 'waiting_input' | 'done' | 'failed' | 'stopped' | 'lost'

export type QueuedCause = 'no_computer' | 'all_offline' | 'agent_not_ready' | 'chosen_removed' | 'chosen_offline' | 'chosen_not_ready' | 'still_held' | 'all_paused' | 'chosen_paused' | 'sign_in' | 'source_gone' | 'hub_off' | 'hub_limit' | 'computer_full' | 'plan_limit'

export type FileTextStatus = 'ok' | 'none' | 'unsupported' | 'failed' | 'waiting' | 'unread'

export type PdfPagesRead = 500

export type RunFile = {
  fileId: string
  path: string
  text?: FileTextStatus
  document?: string
}

export type AgentProfile = {
  id: string
  name: string
  handle: string
  title: string
  joined: string
  teams: string[]
}

export type ChatStep = {
  title: string
  detail: string
}

export type ChatCite = {
  kind: 'issue' | 'project' | 'doc'
  id: string
  label: string
  to: string
  docKind?: string
}

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant' | 'agent'
  text: string
  time?: string
  at?: string
  files?: string[]
  connection?: string
  elapsed?: number
  steps?: ChatStep[]
  cites?: ChatCite[]
  task?: string | null
  worked?: number
  stopped?: boolean
}

export type AgentChat = {
  id: string
  kind: 'chat'
  title: string
  prompt: string
  issue: string | null
  team: string | null
  project: string | null
  status: string
  startedAt: string
  createdAt: string
  messages: ChatMessage[]
  sources: string[]
  model?: string
  files?: string[]
  connection?: string
  sessionOnly?: boolean
  live?: string
  busy?: boolean
  draft?: string
  updatedAt?: string
  askedAt?: string
  parent?: string | null
  doneAt?: string | null
  snooze?: string | null
  pinned?: boolean
  markedUnread?: boolean
  archivedAt?: string | null
}

export type ActivityAction = {
  tool: string
  label: string
  detail: string
  state: 'active' | 'done' | 'failed'
  folded?: { tools: Record<string, number>; failed: number }
}

export type MessageWriter = { by: 'agent'; chat: string } | { by: 'connection'; agent: AgentSignature; chat?: undefined } | { by: 'legan'; chat?: string }

export type SessionActivity = {
  id: string
  runId?: string
  requestId?: string
  at: string
  type: 'prompt' | 'thought' | 'action' | 'elicitation' | 'response' | 'error'
  body?: string
  action?: ActivityAction
  signal?: 'stop' | 'lost'
  title?: string
  computer?: string
  reason?: string
  files?: string[]
  about?: 'result'
  inside?: true
  wroteAt?: string
  attach?: ActivityFile[]
  connection?: string
  link?: ActivityLink
  choices?: string[]
  by?: MessageWriter
}

export type PlanItem = {
  text: string
  state: string
}

export type PlanLimit = {
  window?: string
  resetsAt?: string
}

export type SessionRun = {
  id: string
  requestId?: string
  state: RunState
  startedAt: string
  agent: AgentId
  claimedAt?: string
  lostAt?: string
  endedAt?: string
  model?: string
  sessionId?: string
  error?: string
  reason?: string
  limit?: PlanLimit
  costUsd?: number
  durationMs?: number
  agentDurationMs?: number
  interrupted?: true
  saving?: true
  notKept?: true
  noDocument?: true
  unchecked?: true
  continued?: true
  startedFrom?: string
  startedAgain?: 'mail'
  startedIn?: string
  startedBy?: AgentSignature
  read?: RunRead
  chats?: string[]
  toolsOff?: string
  tokens?: unknown
  moving?: RunMove
}

export type AgentSession = {
  id: string
  issue: string | null
  document: string | null
  project: string | null
  title: string
  agent: AgentId
  createdAt: string
  activities: SessionActivity[]
  runs: SessionRun[]
  plan: PlanItem[] | null
  sessionId: string | null
  documents?: string[]
  sources?: string[]
  folder?: string
  creator?: string | null
  model?: string
  parent?: string | null
  moveSuggestion?: { id: string; run: string } | null
  wishes?: string[]
  outside?: true
  brought?: true
  web?: WebAnswer | null
  talks?: SubagentsTalkSign[]
  line?: WaitingItem[]
  fromMain?: { later: number; next: number } | null
  seenAt?: string
  doneAt?: string | null
  snooze?: string | null
  pinned?: boolean
  markedUnread?: boolean
  archivedAt?: string | null
}

export type NotNow = 'agent' | 'file' | 'quote' | 'document' | 'other_ai' | 'costs' | 'stopping' | 'full'

export type WaitingItem = { id: string; requestId: string; at: string; state: 'waiting' | 'paused' | 'refused' | 'handed' | 'unclear'; run?: string; notNow?: NotNow; leaving?: true; reason?: string; says?: string; revision?: string }

export type WaitingAnswer = { id: string; requestId: string; state: WaitingItem['state'] | 'read' | 'started' | 'removed' | 'question'; run?: string; notNow?: NotNow; leaving?: true; reason?: string; says?: string; revision?: string }

export type WaitingText = WaitingAnswer & {
  text: string
  withoutQuotes?: true
  sent: {
    issueId?: string | null
    documentId?: string | null
    projectId?: string | null
    sources?: string[]
    addedByHand?: string[]
    files?: { fileId: string; name?: string; size?: number }[]
    quote?: { run: string | null; document: string | null }[]
    pick?: SourcePick | null
    agent?: AgentId
    model?: string | null
    machineId?: string | null
    factory?: { record: string | null } | null
    tool?: { id: string; template?: string } | null
  }
}

export type NotReadHere = 'no_computer' | 'signed_out' | 'offline' | 'paused' | 'computer_not_ready' | 'elsewhere'

export type RunRead = { repository: string; commit?: string; leftOut?: number; reason?: NotReadHere | 'old_runner' | 'too_large' | 'not_ready' | 'failed'; computer?: string }

export type LateAnswer = { at: string; text: string; files: RunFile[]; again?: true; missing?: true; read?: RunRead }

export type TokenCounts = { fresh: number; cached: number; written: number; output: number }

export type JobTokens = TokenCounts & { model: string }

export type TokenWeek = {
  from: string
  first: string | null
  rows: (TokenCounts & { day: string; machine: string; agent: AgentId; kind: WorkKind; source: string | null; label: string | null; model: string | null; notCounted: number })[]
}

export type AgentRun = {
  id: string
  session: string
  requestId: string | null
  issue: string | null
  document: string | null
  state: RunState
  agent: AgentId
  model: string | null
  requestedModel: string | null
  machine: string | null
  requestedMachine: string | null
  choice?: RunChoice
  queuedReason: string | null
  queuedCause: QueuedCause | null
  stopRequested: boolean
  interrupted: boolean
  moving?: RunMove
  takesMessages?: true
  messagesStay?: true
  lostWhile: 'running' | 'stopping' | null
  writtenBy?: MessageWriter
  sources: string[]
  inputs?: RunFile[]
  agentSessionId: string | null
  question: string | null
  text: string | null
  error: string | null
  reason: string | null
  files: RunFile[]
  costUsd: number | null
  tokens?: JobTokens[]
  durationMs: number | null
  agentDurationMs: number | null
  events: number
  createdAt: string
  claimedAt: string | null
  unconfirmed?: true
  lostAt: string | null
  endedAt: string | null
  saving: boolean
  notKept: boolean
  unchecked?: boolean
  work?: Pick<WorkSpec, 'action' | 'order' | 'key' | 'attempt'> & { repository?: string }
  read?: RunRead
  late?: LateAnswer
}

export type RunMove = {
  id?: string
  waits?: { why: 'no_word' | 'out_of_reach' | 'not_kept' | 'not_yet'; text: string }
  sent?: true
  state: 'stopping' | 'starting' | 'moved' | 'finished' | 'canceled' | 'refused'
  machine: string
  computer: string
  agent: AgentId
  next?: string
  text?: string
}

export type LocalAgentCheck = {
  version: string | null
  state: string
  model?: string | null
  models?: string[]
  only?: string | null
}

export type SubagentSettings = { on: boolean; agent?: AgentId; source?: string; model?: string; not?: string[] }

export type OtherChats = 'named' | 'ask'

export type ThisComputer = {
  status: 'online' | 'not_connected'
  name: string | null
  os: string | null
  worker: string | null
  agent: AgentId
  agents: Partial<Record<AgentId, LocalAgentCheck>>
  enabled: Partial<Record<AgentId, boolean>>
  models: Partial<Record<AgentId, string>>
  machine?: string
  routes?: SourceRoutes
  subagents?: SubagentSettings
  otherChats?: OtherChats | undefined
  order?: AccountOrder
}

export type ComputerSettings = {
  agent: AgentId
  models: Partial<Record<AgentId, string>>
  machine?: string
  routes?: SourceRoutes
  subagents?: SubagentSettings
  otherChats?: OtherChats | undefined
  order?: AccountOrder
}

export type ComputerAgent = {
  id: string
  name: string
  version: string
  model: string | null
  problem?: string
  settings?: 'too_wide'
  models?: string[]
  outside?: true
  takesPictures?: true
}

export type Computer = {
  id: string
  name: string
  os: string
  status: 'online' | 'offline'
  lastSeenAt: string | null
  detailsOld?: boolean
  lookedAt?: string | null
  pausedAt?: string | null
  atOnce?: number
  agents: ComputerAgent[]
  repos?: MachineRepository[] | null
  commands?: boolean | null
  proxy?: MachineProxy | null
  github?: MachineGitHub | null
  runnerVersion: string | null
  pullOptions?: true
  readsGithub?: true
  readsIssues?: true
  updateAvailable: boolean
  notTaken?: { version: string; why: 'went_back' | 'not_started' | 'needs_command' }
  updateCommand?: string
  sameAs?: SameComputer
} & ComputerSharing

export type ComputerAudienceKind = 'person' | 'team' | 'workspace'
export type SharingText = { code: string; text: string }
export type ComputerSharing = {
  audience?: { kind: ComputerAudienceKind; team?: string | null; teamName: string | null }
  connectedBy?: string | null
  may?: { share: boolean; pause: boolean; limit: boolean; remove: boolean; answer: boolean }
  shareMode?: 'request' | 'set' | null
  mayMakePersonal?: boolean
  shareRequest?: { kind: Exclude<ComputerAudienceKind, 'person'>; team: string | null; teamName: string | null; requestedAt: string } | null
  shareBlock?: SharingText | null
  shareSources?: { agent: AgentId; kind: 'key' | 'local'; ready: boolean }[]
  keepsSharing?: SharingText
}

export type SameComputer = { id: string; lastSeenAt: string; holds: boolean; hub: boolean }

export type Automation = {
  id: string
  name: string
  team: string
  owner: string
  reviewer: string
  description: string
  trigger: string
  frequency: string
  schedule: string
  sources: string[]
  instructions: string
  runs: number
  lastRun: string
  nextRun: string
  paused: boolean
  favorite: boolean
  rulesSince?: string | null
}

export type AutomationRun = {
  id: string
  date: string
  time: string
  items: number
  result: 'empty' | 'unavailable' | 'review' | 'reviewed'
  reviewId?: string
}

export type ChannelStatus = 'connected' | 'connecting' | 'error' | 'not_connected'

export type EmailChannel = {
  status: ChannelStatus
  team: string | null
  address: string | null
  allowedSenders: string[]
  pendingSenders: string[]
  connectedAt: string | null
  lastMessageAt: string | null
  error: string | null
}

export type TelegramChannel = {
  status: ChannelStatus
  team: string | null
  username: string | null
  displayName: string | null
  linkedAt: string | null
  lastMessageAt: string | null
  code: string | null
  error: string | null
}

export type Channels = {
  email: EmailChannel
  telegram: TelegramChannel
}

export type ChannelMessage = {
  id: string
  channel: 'email' | 'telegram'
  from: string
  fromName: string
  subject?: string | null
  text: string
  attachments: unknown[]
  receivedAt: string
  routing: 'held' | 'ignored' | 'triage'
  match: string
  issue: string | null
  demo?: boolean
  autoReply?: boolean
}

export type WorkBlock = { reason: WorkFailure; about: 'computer' | 'account'; text: string; detail?: string }

export type WorkAvailability = { block: WorkBlock | null; warning: string | null }

export type TargetAsk = { machine: string; account: string; repository: string; model: string | null }

export type TargetAnswer = { target: WorkTarget; warning: string | null } | { target: null; block: WorkBlock }

export type TargetComputer = WorkAvailability & { resolveBlock?: WorkBlock; id: string; accounts: Record<string, WorkAvailability> }

export type WorkTargets = { repository: string | null; computers: TargetComputer[]; accounts: Record<string, WorkAvailability>; sharedSources?: import('./router.ts').AiSource[] }
