import type { AgentChat, AgentSession } from '../../../../../shared/index.ts'
import type { AppState } from '../../../lib/store.ts'
import { toast } from '../../../design-system/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { isLive, latestRun } from '../../../lib/agent/agentSession.ts'
import { isOwnChat } from '../../../lib/rights/rights.ts'
import { markSeen } from '../sessions.ts'
import { countOf, goesOn, subagentsOf } from '../subagents.ts'

type Kind = 'session' | 'chat'

type Items = Pick<AppState, 'agentSessions' | 'runs'>

type Item = AgentSession | AgentChat

type Changes = Partial<Pick<Item, 'doneAt' | 'snooze' | 'pinned' | 'markedUnread' | 'archivedAt' | 'title' | 'project' | 'parent'>>

const now = (): string => new Date().toISOString()
const KEY: Record<Kind, keyof Items> = { session: 'agentSessions', chat: 'runs' }

export function kindOf(state: Items, id: string): Kind | null {
  if (state.agentSessions.some(s => s.id === id)) return 'session'
  if (state.runs.some(r => r.id === id)) return 'chat'
  return null
}

export const itemOf = (state: Items, id: string): Item | null => state.agentSessions.find(s => s.id === id) ?? state.runs.find(r => r.id === id) ?? null

const isMine = (state: AppState, id: string): boolean => kindOf(state, id) !== 'session' || isOwnChat(itemOf(state, id), state)

export function patchItem(id: string, changes: Changes | ((item: Item) => Changes)): void {
  update(s => {
    const kind = kindOf(s, id)
    const key = kind ? KEY[kind] : undefined
    if (!key || !isMine(s, id)) return {}
    return { [key]: s[key].map((x: Item) => x.id === id ? { ...x, ...(typeof changes === 'function' ? changes(x) : changes) } : x) } as Partial<Items>
  })
}

export const markDone = (id: string, done = true): void => patchItem(id, done ? { doneAt: now(), snooze: null } : { doneAt: null })

const stillWorking = (id: string): string => {
  const state = getState()
  const n = subagentsOf(state.agentSessions, id).filter(one => goesOn(one, state)).length
  return n ? `. ${countOf(n)} still ${n === 1 ? 'works' : 'work'}.` : ''
}

export function markDoneWithUndo(id: string): void {
  if (!isMine(getState(), id)) return
  const snoozed = itemOf(getState(), id)?.snooze ?? null
  markDone(id)
  toast(`Marked as done${stillWorking(id)}`, { action: 'Undo', onAction: () => patchItem(id, { doneAt: null, snooze: snoozed }) })
}

export function snooze(id: string, until: string, label?: string): void {
  if (!isMine(getState(), id)) return
  patchItem(id, { snooze: until })
  toast(label ?? 'Snoozed', { action: 'Undo', onAction: () => patchItem(id, { snooze: null }) })
}

export const unsnooze = (id: string): void => patchItem(id, { snooze: null })
export const pin = (id: string, on = true): void => patchItem(id, { pinned: on })

export function markUnread(id: string, on = true): void {
  patchItem(id, { markedUnread: on })
  if (!on && kindOf(getState(), id) === 'session') markSeen(id)
}

export function archive(id: string): void {
  if (!isMine(getState(), id)) return
  const state = getState()
  const doneAt = itemOf(state, id)?.doneAt ?? null
  const subagents = subagentsOf(state.agentSessions, id).filter(one => one.parent === id && !one.archivedAt)
  const going = subagents.filter(one => goesOn(one, state)).length
  const at = now()
  for (const one of [id, ...subagents.map(({ id: sub }) => sub)]) patchItem(one, { archivedAt: at })
  toast(subagents.length ? `Archived with ${countOf(subagents.length)}.${going ? ` ${going} still ${going === 1 ? 'works' : 'work'}.` : ''}` : 'Archived', {
    action: 'Undo',
    onAction: () => {
      patchItem(id, { archivedAt: null, doneAt })
      for (const one of subagents) patchItem(one.id, { archivedAt: null })
    },
  })
}

export function unarchive(id: string): void {
  const state = getState()
  const at = itemOf(state, id)?.archivedAt
  for (const one of subagentsOf(state.agentSessions, id)) if (at && one.archivedAt === at) patchItem(one.id, { archivedAt: null })
  patchItem(id, { archivedAt: null, doneAt: null })
}

export const rename = (id: string, title: string): void => patchItem(id, { title })
export const setProject = (id: string, project: string | null): void => patchItem(id, { project })
export const offersProjects = ({ project }: { project?: string | null | undefined }, projects: readonly unknown[]): boolean => projects.length > 0 || !!project
export const removeFromParent = (id: string): void => patchItem(id, { parent: null })

export function markCompletedIssuesDone(): number {
  const s = getState()
  const closed = new Set(s.issues.filter(i => i.status === 'done' || i.status === 'canceled').map(i => i.id))
  const ids = s.agentSessions.filter(x => x.issue && closed.has(x.issue) && !x.doneAt && !isLive(latestRun(x)) && isOwnChat(x, s)).map(x => x.id)
  ids.forEach(id => markDone(id))
  toast(ids.length ? `Marked ${ids.length} as done` : 'No work on closed issues')
  return ids.length
}

export function snoozeUntil(choice: string, from: Date = new Date()): string {
  const d = new Date(from)
  if (choice === 'hour') d.setHours(d.getHours() + 1)
  if (choice === 'tomorrow') { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0) }
  if (choice === 'week') { d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0) }
  return d.toISOString()
}
