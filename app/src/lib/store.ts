import { useSyncExternalStore } from 'react'
import type { ChatBuild, CreatedIssue, HubPlan, Issue, ProjectHistory, Synced, WaitingItem } from '../../../shared/index.ts'
import { fresh, seed } from '../data/seed.ts'
import { withDemoTimes } from './demoTimes.ts'
import { remoteMode } from './mode.ts'

type Session = ReturnType<typeof seed>['session'] & { account?: string; email?: string; invited?: boolean }

type FreshInfo = Parameters<typeof fresh>[1]

type WorkspaceEntry = {
  id: string
  name: string
  initials: string
  color?: string
  slug?: string
  role?: 'Owner' | 'Admin' | 'Member'
  own?: true
  current?: boolean
}

type Quote = { label: string; text: string; runId?: string | undefined; documentId?: string | undefined }

type AgentContext = ({ type: 'document'; id?: string | null } | { type?: string; id?: string }) & {
  kind?: string
  title?: string
  issue?: string | null
  project?: string
  team?: string
  sources?: string[]
  files?: unknown[]
  connection?: string
  quote?: Quote | null
}

type Typed = { text: string; from: number; to: number }

type AgentPanel = {
  key: string
  path: string
  session?: string | undefined
  prompt?: string | undefined
  send?: boolean
  title?: string | undefined
  issue?: string | null | undefined
  project?: string | undefined
  team?: string | undefined
  document?: string | undefined
  sources?: string[]
  files?: unknown[] | undefined
  connection?: string | undefined
  quote?: Quote | null
  quoteKey?: string | undefined
  talk?: 'asking' | 'on'
  context?: AgentContext | undefined
  words?: string | undefined
  typed?: Typed | undefined
}

type IssueDraft = {
  team: string
  outside?: true
  importedPrivate?: true
  filled?: true
  status: string
  priority: string
  assignee: string | null
  labels: string[]
  project: string | null
  due: string | null
  parent: string | null
  title: string
  description: string
  delegate: boolean
  links: string[]
  subs: string[]
  tool?: unknown
}

type ImportDraft = { file: string; source: string; headers: string[]; rows: string[][]; spreadsheetRows?: number[] }

type ReviewsUi = { tab: string | null; order: string; showDone: boolean; kind: string; collapsed: Record<string, boolean> }

type ProjectUpload = {
  id: string
  fileId: string
  project: string
  name: string
  kind: string | null
  size: number
  progress: number
  error: string | null
  excerpt?: string[]
}

type PendingStart = { code?: string | undefined; input?: unknown; at?: string; error?: string | null; sent?: boolean; stopping?: boolean; stoppedAt?: string }

type PendingReply = { code?: string | undefined; requestId: string; text: string; quote?: Quote | null; at: string; state: string; reason?: string | null; note?: string | null; saved?: boolean }

type Rerun = { from: string; at: string }

type AreaState = {
  session: Session
  workspaces: WorkspaceEntry[]
  workspaceSnapshots: Record<string, WorkspaceSnapshot>
  inboxUnread: number
  composerDrafts: Record<string, string>
  issueDrafts: Record<string, IssueDraft>
  agentPanel: AgentPanel | null
  workDraft: AgentContext | null
  importDraft: ImportDraft | null
  reviewsAs: string
  reviewsUi: ReviewsUi
  reviewsOffline: boolean
  projectUploads: ProjectUpload[]
}

type LaterState = {
  retiredIssues?: string[]
  issueNumbers?: Record<string, number>
  keptEdits?: Record<string, number>
  askedChanges?: AskedChange[]
  leaving?: { pending?: boolean; changed?: boolean; state: 'saving' | 'asking' | 'offline'; reachable: boolean; endsWithPage?: boolean; left: { collection: string; id: string; stuck: boolean; app?: string; where?: string; at?: string; title?: string; history?: true }[] } | null
  projectHistory?: ProjectHistory | 'failed'
  historyAsk?: Record<string, number>
  pendingReplies?: Record<string, PendingReply>
  olderReplies?: Record<string, PendingReply>
  pendingWork?: Record<string, PendingStart>
  stoppedWork?: Record<string, PendingStart>
  refusedRuns?: Record<string, { run: string; text: string; code: string | undefined } | null>
  rerunning?: Record<string, Rerun | null>
  remote?: { status: string }
  conversation?: boolean
  workspaceInvites?: boolean
  workspaceFactory?: boolean
  workspaceFactoryMembers?: boolean
  officeClosed?: boolean
  subagentsHere?: boolean
  chatBuilds?: Record<string, readonly ChatBuild[]>
  linesUp?: boolean
  waitingTexts?: Record<string, { session: string; text?: string; files: string[]; id?: string; at: string; isNew?: boolean; insteadOf?: string[]; refused?: string; inside?: Omit<WaitingItem, 'id' | 'requestId' | 'at'> }>
  takenBack?: string[]
  hubPlanNews?: { plan: HubPlan | null; ended: readonly string[]; elsewhere: boolean }
}

export type AppState = Synced & AreaState & LaterState & { workspace: { isShared?: boolean; role?: 'Owner' | 'Admin' | 'Member' } }

type WorkspaceSnapshot = Omit<AppState, 'session' | 'workspaces' | 'workspaceSnapshots'>

type Patch = Partial<AppState>

type AreaModule = {
  data?: Patch | ((state: AppState) => Patch)
  fresh?: (state: AppState, info: FreshInfo) => Patch
}

type Listener = () => void

let areas: readonly AreaModule[] = []
let seeded: AppState | null = null

function initial(): AppState {
  if (remoteMode()) return (seeded ??= build())
  return build()
}

function build(): AppState {
  const state = seed() as AppState
  for (const mod of areas) {
    if (!mod.data) continue
    Object.assign(state, typeof mod.data === 'function' ? mod.data(state) : mod.data)
  }
  return state
}

let state: AppState
const listeners = new Set<Listener>()

export function startStore(areaModules: readonly AreaModule[]): void {
  areas = areaModules
  seeded = null
  state = initial()
  if (remoteMode()) return
  const qs = new URLSearchParams(location.search)
  if (qs.has('in')) state = { ...state, session: { ...state.session, signedIn: true } }
  if (qs.has('fresh')) startFresh({ name: 'Tuấn Đỗ', workspace: 'Kestrel Co', email: 'tuan@kestrel.example' })
}

export const getState = (): AppState => state

export function update(fn: Patch | ((s: AppState) => Patch)): void {
  const next = typeof fn === 'function' ? fn(state) : fn
  state = { ...state, ...next }
  listeners.forEach(l => l())
}

export function freshState(info: FreshInfo): AppState {
  const base = initial()
  const next: AppState = { ...base, ...fresh(base, { ...info, signedIn: remoteMode() }), session: { ...base.session, ...(info.me && { me: info.me }), signedIn: state.session.signedIn } }
  for (const mod of areas) {
    if (!mod.fresh) continue
    Object.assign(next, mod.fresh(next, info))
  }
  return next
}

export function startFresh(info: FreshInfo): void {
  if (remoteMode()) return
  state = freshState(info)
  listeners.forEach(l => l())
}

export function changeWorkspace(targetId: string | null, { discardCurrent = false }: { discardCurrent?: boolean } = {}): WorkspaceEntry | undefined {
  if (remoteMode()) return
  const { session, workspaces, workspaceSnapshots, ...current } = state
  let list = workspaces.filter(w => !discardCurrent || w.id !== session.workspace)
    .map(w => w.id === session.workspace ? { ...w, name: current.workspace.name, initials: current.workspace.initials, ...(current.workspace.color && { color: current.workspace.color }) } : w)
  if (!list.length && discardCurrent) list = [{ id: uid('workspace'), name: 'Personal', initials: 'P' }]
  const target = discardCurrent ? list[0] : list.find(w => w.id === targetId)
  if (!target || target.id === session.workspace) return
  const snapshots = { ...workspaceSnapshots }
  if (!discardCurrent) snapshots[session.workspace] = { ...current, agentPanel: null, reviewsAs: session.me }
  const me = current.people.find(p => p.id === session.me)!
  const next = snapshots[target.id] || freshState({ name: me.name, workspace: target.name, email: me.email })
  delete snapshots[target.id]
  state = {
    ...next, workspace: { ...next.workspace, id: target.id, name: target.name, initials: target.initials },
    session: { ...session, workspace: target.id, signedIn: !discardCurrent && session.signedIn },
    workspaces: list, workspaceSnapshots: snapshots,
  }
  listeners.forEach(l => l())
  return target
}

export function reset(): void {
  if (remoteMode()) return
  state = initial()
  listeners.forEach(l => l())
}

export const subscribe = (l: Listener): (() => boolean) => { listeners.add(l); return () => listeners.delete(l) }

export function useStore(): AppState
export function useStore<T>(select: (s: AppState) => T): T
export function useStore<T>(select: (s: AppState) => T = s => s as T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
export const uid = (prefix = 'id'): string => `${prefix}-${Array.from(crypto.getRandomValues(new Uint8Array(14)), b => ID_ALPHABET[b % 36]).join('')}`

type AskedChange = { id: string; collection: string; record: string; kind: 'changed' | 'taken' | 'gone' | 'refused' | 'old'; mine: Record<string, unknown>; theirs: Record<string, unknown> | null; stays?: { issues: string[]; documents: number }; said?: { what: 'comment' | 'edit'; why: 'long' | 'deleted' | 'edited' | 'other' } }

type Lists = { [K in keyof AppState as NonNullable<AppState[K]> extends readonly { id: string }[] ? K : never]-?: NonNullable<AppState[K]> }

type ListKey = keyof Lists

type ListItem<K extends ListKey> = Lists[K][number]

type Insertion = { [K in ListKey]: [key: K, item: ListItem<K>, atStart?: boolean] }[ListKey]

type Change<K extends ListKey> = Partial<ListItem<K>> | ((item: ListItem<K>) => Partial<ListItem<K>>)

const listOf = <K extends ListKey>(s: AppState, key: K): ListItem<K>[] => s[key] as ListItem<K>[]

export function patch<K extends ListKey>(key: K, id: string, changes: Change<K>): void {
  const changed = (x: ListItem<K>): ListItem<K> => {
    const next = { ...x, ...(typeof changes === 'function' ? changes(x) : changes) }
    return key === 'issues' && !remoteMode() ? withDemoTimes(x as Issue, next as Issue, new Date().toISOString()) as ListItem<K> : next
  }
  update(s => ({ [key]: listOf(s, key).map(x => x.id === id ? changed(x) : x) }))
}

export function insert(...[key, item, atStart]: Insertion): void {
  const added = key === 'issues' ? { createdAt: new Date().toISOString(), ...item } satisfies CreatedIssue : item
  update(s => ({ [key]: atStart ? [added, ...listOf(s, key)] : [...listOf(s, key), added] }))
}
export function remove<K extends ListKey>(key: K, id: string): void {
  update(s => ({ [key]: listOf(s, key).filter(x => x.id !== id) }))
}
