import { SESSION_MARK, STATE_LABEL, firstLine, isLive, isUnread, latestRun, sessionMark, sessionState, statusLine } from '../../lib/agent/agentSession.ts'
import { besideOthers, isOwnChat } from '../../lib/rights/rights.ts'
import { waitingOf } from '../../lib/waiting/waiting.ts'
import { checkingOn, waitingForComputer, withConfirmation } from './waiting.ts'
import { askedText } from './kit/quote.ts'
import { withRerun } from './rerun.ts'
import { sessionDocumentIds } from './sessionDocuments.ts'
import { plainLabel } from './resultDraft.ts'
import { documentMark } from '../../lib/documentMark.ts'
import type { AppState } from '../../lib/store.ts'
import type { Start } from './pendingWork.ts'
import { waitsNow, type Known } from './builds.ts'
import { countOf, stillWorks, subagentsOf } from './subagents.ts'
import { firstAsked, startedByChat } from './writer.ts'
import type { AgentChat, AgentSession, Issue, Project, Team } from '../../../../shared/index.ts'

type ShownState = ReturnType<typeof sessionState>

type WorkItem = {
  id: string
  kind: 'session' | 'chat'
  pending?: true
  title: string
  subtitle: string
  status: string
  statusLabel?: string | null
  state?: ShownState
  unread: boolean
  icon: string | null
  issue: string | null
  issueStatus: string | null
  time: string | null
  createdAt: string | null
  live: boolean
  done: boolean
  doneAt: string | null
  pinned: boolean
  snooze: string | null
  archivedAt: string | null
  project: string | null
  parent: string | null
  children: WorkItem[]
  faded?: boolean
  isSubagent?: boolean
  goesOn?: boolean
}

type WorkGroup = { id: string; name: string; items: WorkItem[]; base?: string; suffix?: string | null; hint?: string | null }

type WorkListResult = { groups: WorkGroup[]; loose: WorkItem[]; running: WorkItem[]; done: WorkItem[]; live: number; total: number }

type IssueRef = Pick<Issue, 'id' | 'status'> & { title?: string }

type ChatRef = Pick<AgentChat, 'id' | 'title'> & Partial<Omit<AgentChat, 'id' | 'title'>>

type ProjectRef = Pick<Project, 'id' | 'name'> & { team?: string | undefined; target?: string | undefined; client?: string | undefined }

type TeamRef = Pick<Team, 'id' | 'key'>

type DeckRef = { kind?: string | undefined }

type Decks = ReadonlyMap<string, DeckRef>

type AgentRuns = Parameters<typeof waitingOf>[1]

type Computers = Parameters<typeof checkingOn>[2]

type Rerun = Parameters<typeof withRerun>[1]

type Reruns = Readonly<Partial<Record<string, Rerun>>> | null | undefined

type StartInput = { title?: string | null; message?: string; documentId?: string | null; issueId?: string | null; projectId?: string | null }


type NameParts = { name: string; base: string; suffix: string | null; hint: string | null }

type ItemState = Known & {
  agentSessions: readonly AgentSession[]
  runs: readonly ChatRef[]
  issues: readonly IssueRef[]
  agentRuns?: AgentRuns
  documents?: readonly (DeckRef & { id: string })[]
  rerunning?: Reruns
}

export const MARK = SESSION_MARK
const SPAN: Partial<Record<string, number>> = { '12h': 12 * 3600e3, '1d': 24 * 3600e3, '1w': 7 * 24 * 3600e3 }

const after = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && (!b || a > b)
const MEANINGFUL = new Set(['prompt', 'response', 'elicitation', 'error'])
const latest = (times: readonly (string | null | undefined)[]) => times.reduce<string | null | undefined>((max, t) => after(t, max) ? t : max, null)

const activityAt = (s: AgentSession): string => latest([s.activities.findLast(a => MEANINGFUL.has(a.type))?.at, ...s.runs.map(r => r.endedAt)]) ?? s.createdAt

export const isDeck = (doc: DeckRef | null | undefined): boolean => doc?.kind === 'deck'

export function threadDocumentId(session: Pick<AgentSession, 'document' | 'documents'>): string | null {
  const ids: readonly (string | null)[] = sessionDocumentIds(session)
  return ids.includes(session.document) ? session.document : ids.at(-1) ?? null
}

export const sessionName = (s: Pick<AgentSession, 'title' | 'activities'>, issue?: { title?: string } | null): string => s.title?.trim() || issue?.title || firstLine(askedText(firstAsked(s.activities)?.body)) || 'Untitled chat'

export const ownSessions = <S extends { agent?: unknown; runs: readonly { agent?: unknown }[] }>(sessions: readonly S[], beside = besideOthers()): readonly S[] =>
  beside ? sessions.filter(one => one.agent || one.runs.some(run => run.agent)) : sessions

function lookupById<T extends { id: string }>(items: readonly T[]): (id: string) => T | undefined {
  let searched = false
  let index: Map<string, T> | undefined
  return id => {
    if (!searched) {
      searched = true
      return items.find(item => item.id === id)
    }
    if (!index) {
      index = new Map()
      for (const item of items) if (!index.has(item.id)) index.set(item.id, item)
    }
    return index.get(id)
  }
}

function sessionItem(s: AgentSession, subagents: readonly AgentSession[], state: Known, issueFor: (id: string) => IssueRef | undefined, agentRuns: AgentRuns, decks?: Decks | null, computers?: Computers): WorkItem {
  const run = latestRun(s)
  const live = isLive(run)
  const waiting = waitingOf(run, agentRuns)
  const checking = !waiting && checkingOn(run, agentRuns, computers)
  const named = threadDocumentId(s)
  const asked = s.activities.findLast(a => a.type === 'prompt')?.at
  const issue = s.issue ? issueFor(s.issue) : null
  const shown = sessionState(s)
  const waits = waitsNow(s, subagents, state)
  const isSubagent = startedByChat(s) !== null
  const status = waiting || checking ? 'waiting' : waits ? waits.asks ? 'needs-review' : 'waiting' : sessionMark(s)
  const line = statusLine(s, waiting)
  return {
    id: s.id, kind: 'session', title: sessionName(s, issue), subtitle: waits ? waits.label : checking ? waitingForComputer(checking, { short: true }) : live ? plainLabel(line) : line, status,
    statusLabel: waits ? waits.label : status === MARK[shown] && status !== 'idle' ? STATE_LABEL[shown] : null, state: shown,
    unread: isOwnChat(s) && (!!s.markedUnread || (isUnread(s) && (!isSubagent || shown === 'awaitingInput'))), icon: named ? documentMark(decks?.get(named)) : 'server', issue: s.issue ?? null, issueStatus: issue?.status ?? null,
    time: activityAt(s), createdAt: s.createdAt, live, done: !!s.doneAt && !after(asked, s.doneAt),
    doneAt: s.doneAt ?? null, pinned: !!s.pinned, snooze: s.snooze ?? null, archivedAt: s.archivedAt ?? null,
    project: s.project ?? null, parent: s.parent ?? null, children: [], ...(isSubagent && { isSubagent, goesOn: stillWorks(s) }),
  }
}

function pendingItem(id: string, { input: started, at, error, stopping, stoppedAt, unsent: kept, elsewhere, waitingForFirst }: Start, decks: Decks | null): WorkItem {
  const input = started as StartInput
  const unsent = kept && !elsewhere
  return {
    id, kind: 'session', pending: true, title: input.title?.trim() || firstLine(askedText(input.message)) || 'Untitled chat',
    subtitle: stoppedAt ? 'Stopped' : stopping ? 'Stopping…' : error ? 'Couldn’t start' : unsent ? 'Not sent' : waitingForFirst ? STATE_LABEL.waiting : 'Sending…',
    status: stoppedAt ? MARK.stopped : stopping ? MARK.stopping : error || unsent ? 'failed' : waitingForFirst ? 'waiting' : 'running', unread: false, icon: input.documentId ? documentMark(decks?.get(input.documentId)) : 'server', issue: input.issueId ?? null, issueStatus: null,
    time: at!, createdAt: at!, live: false, done: false, doneAt: null, pinned: false, snooze: null, archivedAt: null,
    project: input.projectId ?? null, parent: null, children: [],
  }
}

function chatItem(r: ChatRef): WorkItem {
  const live = !!r.busy
  return {
    id: r.id, kind: 'chat', title: r.title, subtitle: r.live || (r.busy ? 'Working…' : firstLine(askedText(r.messages?.at(-1)?.text)) || 'New chat'),
    status: live ? 'running' : 'idle', unread: !!r.markedUnread, icon: null, issue: r.issue ?? null, issueStatus: null,
    time: r.updatedAt ?? r.createdAt ?? null, createdAt: r.createdAt ?? null, live, done: !!r.doneAt && !after(r.askedAt, r.doneAt),
    doneAt: r.doneAt ?? null, pinned: !!r.pinned, snooze: r.snooze ?? null, archivedAt: r.archivedAt ?? null,
    project: r.project ?? null, parent: r.parent ?? null, children: [],
  }
}

export const isSnoozed = (item: Pick<WorkItem, 'snooze' | 'live'>, now: string): boolean => item.snooze === 'attention' ? item.live : !!item.snooze && item.snooze > now

function archived(item: WorkItem, autoArchive: string, now: string): boolean {
  if (item.archivedAt) return true
  const span = SPAN[autoArchive]
  return !!span && item.done && !!item.doneAt && Date.parse(now) - Date.parse(item.doneAt) > span
}

function sorter(ordering: string): (a: WorkItem, b: WorkItem) => number {
  const key = (item: WorkItem): string => (ordering === 'created' ? item.createdAt : item.time) ?? ''
  return (a, b) => (Number(b.pinned) - Number(a.pinned)) || (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0)
}

function nest(items: readonly WorkItem[], everyone: ReadonlyMap<string | null, WorkItem>, sort: (a: WorkItem, b: WorkItem) => number): WorkItem[] {
  const here = new Map<string | null, WorkItem>(items.map(i => [i.id, i]))
  const ghosts = new Map<string | null, WorkItem>()
  const top: WorkItem[] = []
  for (const item of [...items].sort(sort)) {
    const parentId = item.parent !== item.id ? item.parent : null
    if (parentId && here.has(parentId)) { here.get(parentId)!.children.push(item); continue }
    const elsewhere = parentId && everyone.get(parentId)
    if (!elsewhere) { top.push(item); continue }
    let ghost = ghosts.get(parentId)
    if (!ghost) {
      ghost = { ...elsewhere, faded: true, children: [] }
      ghosts.set(parentId, ghost)
      top.push(ghost)
    }
    ghost.children.push(item)
  }
  return top
}

const dayOf = (value: string | null): string | null => {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value || null
  return new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

const filled = (value: string | null | undefined): string | null => typeof value === 'string' ? value.trim() || null : value ?? null

function tellApart<P>(set: readonly P[], ways: readonly ((p: P) => string | null)[], parts: Map<P, (string | null)[]>, numbers: Map<P, number>): void {
  if (set.length < 2) return
  const [way, ...rest] = ways
  if (!way) {
    set.forEach((p, i) => { if (i) numbers.set(p, i + 1) })
    return
  }
  const bySame = new Map<string | null, P[]>()
  for (const p of set) bySame.set(way(p), [...(bySame.get(way(p)) ?? []), p])
  if (bySame.size > 1) for (const p of set) if (way(p) != null) parts.get(p)!.push(way(p))
  for (const same of bySame.values()) tellApart(same, rest, parts, numbers)
}

export function projectNames<P extends ProjectRef>(projects: readonly P[], teams: readonly TeamRef[] = []): Map<string, NameParts> {
  const ways: ((p: P) => string | null)[] = [
    p => filled(teams.find(t => t.id === p.team)?.key ?? p.team?.toUpperCase()),
    p => filled(dayOf(filled(p.target))),
    p => filled(p.client),
  ]
  const byName = new Map<string, P[]>()
  for (const p of projects) {
    const name = p.name.trim().toLowerCase()
    byName.set(name, [...(byName.get(name) ?? []), p])
  }
  const names = new Map<string, NameParts>()
  for (const same of byName.values()) {
    if (same.length < 2) continue
    const parts = new Map<P, (string | null)[]>(same.map(p => [p, []]))
    const numbers = new Map<P, number>()
    tellApart(same, ways, parts, numbers)
    const seen = new Set<string>()
    for (const p of same) {
      const hint = parts.get(p)!.join(', ')
      let n: number | null = numbers.get(p) ?? null
      while (seen.has(hint + '|' + n)) n = (n ?? 1) + 1
      seen.add(hint + '|' + n)
      const suffix = n ? '(' + n + ')' : null
      names.set(p.id, { name: suffix ? p.name.trim() + ' ' + suffix : p.name, base: suffix ? p.name.trim() : p.name, suffix, hint: hint || null })
    }
  }
  return names
}

export const projectLabel = (name: string, hint?: string | null): string => hint ? name + ', ' + hint : name

export function workList({
  sessions = [], pending = {}, chats = [], projects = [], teams = [], issues = [], agentRuns = [], decks = null, computers = [], rerunning = {}, builds = {}, show = 'all', grouping = 'project', ordering = 'activity',
  query = '', collapseRunning = false, autoArchive = 'never', archive = false, now = new Date().toISOString(),
}: {
  sessions?: readonly AgentSession[]
  pending?: Readonly<Record<string, Start>> | null
  chats?: readonly ChatRef[]
  projects?: readonly ProjectRef[]
  teams?: readonly TeamRef[]
  issues?: readonly IssueRef[]
  agentRuns?: AgentRuns
  decks?: Decks | null
  computers?: Computers
  rerunning?: Reruns
  builds?: Known
  show?: string
  grouping?: string
  ordering?: string
  query?: string
  collapseRunning?: boolean
  autoArchive?: string
  archive?: boolean
  now?: string
}): WorkListResult {
  const q = query.trim().toLowerCase()
  const sort = sorter(ordering)
  const issueFor = lookupById(issues)
  const all = [
    ...(show === 'chat' ? [] : sessions.map(s => sessionItem(withConfirmation(withRerun(s, rerunning?.[s.id]), agentRuns), subagentsOf(sessions, s.id), builds, issueFor, agentRuns, decks, computers))),
    ...(show === 'chat' ? [] : Object.entries(pending ?? {}).filter(([id]) => !sessions.some(s => s.id === id)).map(([id, p]) => pendingItem(id, p, decks))),
    ...(show === 'action' ? [] : chats.map(chatItem)),
  ]
  const kept = all.filter(i => archive === archived(i, autoArchive, now))
  const everyone = new Map<string | null, WorkItem>(kept.map(i => [i.id, i]))
  const listed = kept.filter(i => (archive || !isSnoozed(i, now)) && (!q || i.title.toLowerCase().includes(q)))
  if (archive) return { groups: [], loose: listed.sort(sort), running: [], done: [], live: 0, total: listed.length }

  const shown = new Map<string | null, WorkItem>(listed.map(i => [i.id, i]))
  const own = (i: WorkItem): string => i.done ? 'done' : collapseRunning && i.live ? 'running' : 'open'
  const section = (i: WorkItem, seen = new Set<string>()): string => {
    const parent = i.parent !== i.id && !seen.has(i.id) && shown.get(i.parent)
    if (parent && i.isSubagent && !i.goesOn) return section(parent, seen.add(i.id))
    if (!i.done || !parent) return own(i)
    const above = section(parent, seen.add(i.id))
    return above === 'done' ? 'done' : above
  }
  const pick = (name: string): WorkItem[] => nest(listed.filter(i => section(i) === name), everyone, sort)

  const projectFor = lookupById(projects)
  const byProject = new Map<string, WorkGroup>()
  const loose: WorkItem[] = []
  for (const item of pick('open')) {
    const project = grouping === 'project' && item.project && projectFor(item.project)
    if (!project) { loose.push(item); continue }
    let group = byProject.get(project.id)
    if (!group) {
      group = { id: project.id, name: project.name, items: [] }
      byProject.set(project.id, group)
    }
    group.items.push(item)
  }
  const groups = [...byProject.values()]
  const names = projectNames(projects.filter(p => byProject.has(p.id)), teams)
  for (const group of groups) Object.assign(group, { base: group.name, suffix: null, hint: null }, names.get(group.id))
  return {
    groups,
    loose,
    running: pick('running'),
    done: pick('done'),
    live: listed.filter(i => i.live).length,
    total: listed.length,
  }
}

export function itemFor(state: ItemState, id: string): WorkItem | null {
  const session = state.agentSessions.find(s => s.id === id)
  if (session) return sessionItem(withConfirmation(withRerun(session, state.rerunning?.[id]), state.agentRuns), subagentsOf(state.agentSessions, id), state, lookupById(state.issues), state.agentRuns, new Map((state.documents ?? []).filter(isDeck).map(d => [d.id, d])))
  const chat = state.runs.find(r => r.id === id)
  return chat ? chatItem(chat) : null
}

function rankOf(list: WorkListResult): Map<string, number> {
  const rank = new Map<string, number>()
  const walk = (items: readonly WorkItem[]): void => items.forEach(i => { rank.set(i.id, rank.size); walk(i.children) })
  list.groups.forEach(g => { rank.set('group:' + g.id, rank.size); walk(g.items) })
  for (const items of [list.loose, list.running, list.done]) walk(items)
  return rank
}

function keep<T extends { id: string }>(items: readonly T[], rank: ReadonlyMap<string, number>, key: (i: T) => string = i => i.id): T[] {
  const known = items.filter(i => rank.has(key(i))).sort((a, b) => rank.get(key(a))! - rank.get(key(b))!)
  let next = 0
  return items.map(i => rank.has(key(i)) ? known[next++]! : i)
}

export function holdOrder(list: WorkListResult, shown: WorkListResult): WorkListResult {
  const rank = rankOf(shown)
  const rows = (items: readonly WorkItem[]): WorkItem[] => keep(items, rank).map(i => i.children.length ? { ...i, children: rows(i.children) } : i)
  return {
    ...list,
    groups: keep(list.groups, rank, g => 'group:' + g.id).map(g => ({ ...g, items: rows(g.items) })),
    loose: rows(list.loose),
    running: rows(list.running),
    done: rows(list.done),
  }
}

export const foldOf = (children: readonly WorkItem[]): { startsFolded: boolean; childrenName: string } | null =>
  children.length > 0 && children.every(one => one.isSubagent) ? { startsFolded: !children.some(one => one.goesOn), childrenName: countOf(children.length) } : null

export const chatCount = (items: readonly WorkItem[]): number => items.reduce((n, i) => n + (i.faded ? 0 : 1) + chatCount(i.children), 0)

export function visibleIds(list: WorkListResult, { closedGroups = [], runningOpen = false, doneOpen = true }: { closedGroups?: readonly string[]; runningOpen?: boolean; doneOpen?: boolean } = {}): string[] {
  const ids: string[] = []
  const walk = (items: readonly WorkItem[]): void => items.forEach(i => { if (!i.faded) ids.push(i.id); walk(i.children) })
  list.groups.forEach(g => { if (!closedGroups.includes(g.id)) walk(g.items) })
  walk(list.loose)
  if (runningOpen) walk(list.running)
  if (doneOpen) walk(list.done)
  return ids
}
