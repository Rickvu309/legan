import type { ComponentProps, ComponentType, ReactNode } from 'react'
import type { AgentSession, Computer, Doc, Issue, Team, ThisComputer } from '../../../shared/index.ts'
import type { CommandMenu, Menu, usePopover } from '../design-system/index.ts'
import type { AppState } from '../lib/store.ts'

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
  project: string
  place: string
  done: boolean
  lead: string | null
  created: string
  updated: string
}

type Finding = {
  project: string | null
  records: FoundRecord[]
  commands: NonNullable<ComponentProps<typeof CommandMenu>['items']>
  shortcuts: { label: string; keys: string }[]
}

type PopoverMenu = (popover: Popover) => ReactNode

type NewIssueOptions = Partial<Pick<Issue, 'team' | 'status' | 'priority' | 'assignee' | 'labels' | 'project' | 'parent' | 'title' | 'description'>> & {
  due?: string | null
  mode?: 'issue' | 'chat' | 'action'
}

type StartWorkOptions = {
  issue?: string | null
  prompt?: string
  project?: string | null
  document?: string | null
  agent?: string
  model?: string | null
  sources?: string[]
}

type PromptExtras = {
  tools: ReactNode
  attachments: ReactNode
  uploading: boolean
  sent: () => { sources: string[]; files: unknown[] }
  clear: () => void
}

type ProjectFiles = { upload: (project: string, files: Iterable<File>) => void; dismiss: (id: string) => void; resume: () => void }

type Actions = {
  projectFiles: ProjectFiles | null
  newIssue: ((options?: NewIssueOptions) => void) | null
  newProject: ((options?: { team?: string; initiative?: string; onCreated?: (id: string) => void }) => void) | null
  newDocument: (() => void) | null
  workspaceMenu: PopoverMenu | null
  homeMenu: PopoverMenu | null
  teamMenu: PopoverMenu | null
  moreMenu: PopoverMenu | null
  commandMenu: (() => void) | null
  shortcuts: (() => void) | null
  finding: ((state: AppState, path: string) => Finding | null) | null
  NotFound: ComponentType<{ path: string }> | null
  startWork: ((options: StartWorkOptions) => unknown) | null
  stopWork: ((sessionId: string) => unknown) | null
  canStartWork: (() => boolean) | null
  canMakeDeckFrom: ((doc: Doc, state: AppState) => boolean) | null
  makeDeckFrom: ((doc: Doc, work: unknown) => unknown) | null
  askLegan: ((prompt?: string, context?: AgentContext) => unknown) | null
  addComputer: (() => void) | null
  FeedingChannels: ComponentType<{ teamId: string; children: (channels: unknown) => ReactNode }> | null
  ModelChip: ComponentType<Record<string, unknown>> | null
  modelChoice: ((computer: ThisComputer | undefined, listed: Computer[] | undefined, pick: unknown) => unknown) | null
  PromptExtras: ComponentType<{ draft: string; project: string; children: (extras: PromptExtras) => ReactNode }> | null
  BuildSends: ComponentType<{ issueId: string }> | null
  SessionBody: ComponentType<{ session: AgentSession; skipFirstPrompt?: boolean; hideEnding?: boolean; onReply?: () => void }> | null
  IssueForm?: ComponentType<Record<string, unknown>> | null
  teamItems?: ((team: Team) => MenuItems) | null
  toggleTeamFavorite?: ((team: Team) => void) | null
  help?: (() => void) | null
}

export const actions: Actions = {
  projectFiles: null,
  newIssue: null,
  newProject: null,
  newDocument: null,
  workspaceMenu: null,
  homeMenu: null,
  teamMenu: null,
  moreMenu: null,
  commandMenu: null,
  shortcuts: null,
  finding: null,
  NotFound: null,
  startWork: null,
  stopWork: null,
  canStartWork: null,
  canMakeDeckFrom: null,
  makeDeckFrom: null,
  askLegan: null,
  addComputer: null,
  FeedingChannels: null,
  ModelChip: null,
  modelChoice: null,
  PromptExtras: null,
  BuildSends: null,
  SessionBody: null,
}
