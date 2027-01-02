import type { useDraft } from '../lib/drafts.ts'
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import type { AgentSession, ChatBuild, Computer, Doc, Issue, Team } from '../../../shared/index.ts'
import type { CommandMenu, Menu, usePopover, WorkSessionMark } from '../design-system/index.ts'
import type { AppState } from '../lib/store.ts'
import type { AgentId, Label } from '../../../shared/index.ts'

type Typed = NonNullable<NonNullable<AppState['agentPanel']>['typed']>

type AgentContext = NonNullable<AppState['workDraft']>

type Popover = ReturnType<typeof usePopover>

type MenuItems = ComponentProps<typeof Menu>['items']

type FoundRecord = {
  id: string
  kind: string
  key: string
  title: string
  to: string
  icon: string
  words: () => string
  lines: () => string[]
  when: () => string
  project: string
  place: string
  done: boolean
  lead: string | null
  created: string
  updated: string
}

type Finding = {
  project: string | null
  recent: string[]
  inside: boolean
  results: ((words: string, kind: string | null) => string) | null
  records: FoundRecord[]
  commands: NonNullable<ComponentProps<typeof CommandMenu>['items']>
  shortcuts: { label: string; keys: string }[]
}

type PopoverMenu = (popover: Popover) => ReactNode

type NewIssueOptions = Partial<Pick<Issue, 'team' | 'status' | 'priority' | 'assignee' | 'labels' | 'project' | 'parent' | 'title' | 'description' | 'outside' | 'importedPrivate'>> & {
  due?: string | null
  mode?: 'issue' | 'chat' | 'action'
}

type StartWorkOptions = {
  includeIssueInputs?: boolean
  issue?: string | null
  prompt?: string
  project?: string | null
  document?: string | null
  agent?: string
  model?: string | null
  touched?: { agent?: string | undefined; model?: string | null | undefined } | null
  sources?: string[]
  files?: readonly (string | { fileId: string })[]
  tool?: { id: string; template?: string }
  toolDraft?: string
}

type PromptExtras = {
  tools: ReactNode
  attachments: ReactNode
  uploading: boolean
  sent: () => { sources: string[]; files: unknown[] }
  clear: () => void
}

type ProjectFiles = { upload: (project: string, files: Iterable<File>) => void; dismiss: (id: string) => void; resume: () => void }

type RecordLink = { title: string; icon: string; to: string }

type AgentPlace = { project: string; record: string | null; title: string; icon: string; to: string; chat: string | null; chats: string; starts: readonly { icon: string; label: string; prompt: string }[] }

type BuildLine = {
  status: ComponentProps<typeof WorkSessionMark>['status']
  done: boolean
  name: string
  to: string
  agent?: AgentId
  model?: string | null
  run?: string
  facts: readonly (string | null)[]
  stop: { label: string; name: string; of: string | undefined; isStopping: boolean; act: () => Promise<boolean> } | null
}

type FactoryAgent = {
  place: (path: string, state: AppState) => AgentPlace | null
  find: (project: string, words: string, state: AppState) => readonly { key: string; title: string; icon: string }[]
  link: (key: string, state: AppState) => RecordLink | null
  mentioned: (text: string, state: AppState) => string[]
  saved: (record: string) => Promise<unknown> | null
  Suggestions: ComponentType<{ session: string }>
  BuildRows: ComponentType<{ project: string; builds: readonly ChatBuild[]; Row: ComponentType<BuildLine> }>
}

type IssueResult = { kind: 'document' | 'deck' | 'file'; id: string; title: string; at: string; says: string[]; kept: boolean }

type ResultFacts = Pick<AppState, 'activity' | 'documents' | 'documentVersions'> & { session: Pick<AppState['session'], 'me' | 'alone'> }

type ComputersAt = {
  part?: 'computers' | 'shared' | 'ai' | 'work' | 'models' | 'hub'
  defaultOnHome?: boolean
  jobs?: (computer: string, around?: (rows: ReactNode) => ReactNode) => ReactNode
  leaves?: (computer: string) => string | null
  list: string
  one: (id: string) => string
  sub?: { list: string; one: string }
  add?: 'primary' | 'secondary'
  defaults?: { title: string; description: string }
  says?: { ready: (agent: AgentId, builds: boolean) => string }
  router?: (computer: string | null) => string
  show?: string | undefined
  ready?: (computer: string | null) => ReactNode
  mayBuild?: boolean | null
}

type Actions = {
  sidebars: Partial<Record<string, ComponentType>>
  crumbsAt: ((path: string, state: Partial<Pick<AppState, 'workspace' | 'officeClosed'>>, below?: string) => { label: string; to?: string }[]) | null
  projectFiles: ProjectFiles | null
  factoryAgent: FactoryAgent | null
  newIssue: ((options?: NewIssueOptions) => void) | null
  newProject: ((options?: { team?: string; initiative?: string; onCreated?: (id: string) => void }) => void) | null
  factoryProject: ((options?: { team?: string; onCreated?: (id: string) => void }) => void) | null
  newDocument: (() => void) | null
  workspaceMenu: PopoverMenu | null
  switchWorkspace: (() => void) | null
  homeMenu: PopoverMenu | null
  teamMenu: PopoverMenu | null
  moreMenu: PopoverMenu | null
  commandMenu: (() => void) | null
  shortcuts: (() => void) | null
  finding: ((state: AppState, path: string) => Finding | null) | null
  NotFound: ComponentType<{ path: string }> | null
  PageBoundary: ComponentType<{ at: string; panel?: boolean; children: ReactNode }> | null
  ProjectResults: ComponentType<{ project: string; query: { q?: string; type?: string } }> | null
  ProjectChat: ComponentType<{ project: string; session?: string; chatId?: string; onOpen: (id: string | null) => void }> | null
  startWork: ((options: StartWorkOptions) => unknown) | null
  stopWork: ((sessionId: string) => unknown) | null
  markSeen: ((sessionId: string) => void) | null
  canStartWork: (() => boolean) | null
  computerNeeded: (() => string | null) | null
  ComputerNeeded: ComponentType<{ held: boolean; field: () => HTMLElement | null | undefined }> | null
  issuesMoved: ((ids: ReadonlyMap<string, string | null>) => void) | null
  canUseTools: (() => boolean) | null
  canMakeDeckFrom: ((doc: Doc, state: AppState) => boolean) | null
  makeDeckFrom: ((doc: Doc, work: unknown) => unknown) | null
  askLegan: ((prompt?: string, context?: AgentContext) => unknown) | null
  Conversation: ComponentType<{ typed: Typed | null; onOff: () => void }> | null
  readConversation: (() => Promise<boolean | null>) | null
  addComputer: (() => void) | null
  editLabel: ((label: Label | null) => void) | null
  Computers: ComponentType<{ at: ComputersAt; id: string | null }> | null
  ComputerState: ComponentType<{ computer: Computer }> | null
  OrderRows: ComponentType | null
  openOrder: ((agent: AgentId) => void) | null
  FeedingChannels: ComponentType<{ teamId: string; children: (channels: unknown) => ReactNode }> | null
  ModelChip: ComponentType<Record<string, unknown>> | null
  AccountLine: ComponentType<Record<string, unknown>> | null
  PromptExtras: ComponentType<{ draft: Parameters<typeof useDraft>[0]; project: string; children: (extras: PromptExtras) => ReactNode }> | null
  assigneeInputs: ((state: AppState, ids: readonly string[]) => string) | null
  BuildSends: ComponentType<{ issueId: string } | { draft: Pick<Issue, 'project' | 'files'> }> | null
  IssueResults: ComponentType<{ issueId: string }> | null
  resultsOf: ((issues: readonly string[], facts: ResultFacts) => IssueResult[]) | null
  SessionBody: ComponentType<{ session: AgentSession; skipFirstPrompt?: boolean; hideEnding?: boolean; follow?: boolean; onReply?: () => void }> | null
  IssueForm?: ComponentType<Record<string, unknown>> | null
  teamItems?: ((team: Team) => MenuItems) | null
  TeamDoor?: ComponentType<{ id: string | undefined; children: ReactNode }> | null
  joinTeam?: ((team: Team) => void) | null
  editTeam?: ((team: Team) => void) | null
  teamVisibility?: ((team: Team, value: string) => void) | null
  toggleTeamFavorite?: ((team: Team) => void) | null
  help?: (() => void) | null
}

export const actions: Actions = {
  sidebars: {},
  crumbsAt: null,
  projectFiles: null,
  factoryAgent: null,
  newIssue: null,
  newProject: null,
  factoryProject: null,
  newDocument: null,
  workspaceMenu: null,
  switchWorkspace: null,
  homeMenu: null,
  teamMenu: null,
  moreMenu: null,
  commandMenu: null,
  shortcuts: null,
  finding: null,
  NotFound: null,
  PageBoundary: null,
  ProjectResults: null,
  ProjectChat: null,
  startWork: null,
  stopWork: null,
  markSeen: null,
  canStartWork: null,
  computerNeeded: null,
  ComputerNeeded: null,
  issuesMoved: null,
  canUseTools: null,
  canMakeDeckFrom: null,
  makeDeckFrom: null,
  askLegan: null,
  Conversation: null,
  readConversation: null,
  addComputer: null,
  editLabel: null,
  Computers: null,
  ComputerState: null,
  OrderRows: null,
  openOrder: null,
  FeedingChannels: null,
  ModelChip: null,
  AccountLine: null,
  PromptExtras: null,
  assigneeInputs: null,
  BuildSends: null,
  IssueResults: null,
  resultsOf: null,
  SessionBody: null,
}
