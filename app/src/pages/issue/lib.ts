import type { Issue, IssueStatusLabel, NewActivityItem } from '../../../../shared/index.ts'
import { getState, update, patch, insert, uid, useStore } from '../../lib/store.ts'
import { logAudit } from '../../lib/audit.ts'
import { nowIso } from '../../lib/feed.ts'
import { LABEL_COLORS, STATUSES, PRIORITIES, toast } from '../../design-system/index.ts'

import { cutTitle, titleTooLong } from '../../lib/titles/titles.ts'
import { dueFields, dueISO, issueIdSource } from '../../lib/issueFields.ts'
import { labelId, projectId } from './creation.ts'
import { may } from '../../lib/rights/rights.ts'
export { dueFields, dueISO, MONTHS } from '../../lib/issueFields.ts'
export { useDraft } from '../../lib/drafts.ts'

type PageStatus = typeof STATUSES[number]['label']
const issueStatuses: [IssueStatusLabel, PageStatus] extends [PageStatus, IssueStatusLabel] ? typeof STATUSES : never = STATUSES

type ActivityExtra = { link?: { label: string; to: string } }

export const clock = (): string => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
export const stamp = (): { time: string; at: string } => ({ time: clock(), at: nowIso() })
export const me = (): string => getState().session.me
export function personName(id: string | null | undefined): string {
  if (id === 'legan') return 'Legan'
  const s = getState()
  const person = s.people.find(p => p.id === id)
  return (s.settings.preferences.names === 'First name' && person?.first) || person?.name || ''
}
export function usePersonName(): typeof personName {
  useStore(s => s.people)
  useStore(s => s.settings.preferences.names)
  return personName
}
const issueOf = (id: string): Issue | undefined => getState().issues.find(i => i.id === id)


export const isSubscribed = (issue: Pick<Issue, 'subscribed' | 'assignee' | 'creator'>, who: string = me()): boolean => (may('subscriptions') ? issue.subscribed : undefined) ?? (issue.assignee === who || issue.creator === who)

export function logActivity(issueId: string, text: string, extra: ActivityExtra = {}): void {
  const entry = { id: uid('act'), issue: issueId, kind: 'event', who: me(), text, ...stamp(), ...extra } satisfies NewActivityItem
  update(s => ({ activity: { ...s.activity, [issueId]: [...(s.activity[issueId] || []), entry] } }))
}

const each = (ids: readonly string[], fn: (issue: Issue) => void): void => ids.forEach(id => { const i = issueOf(id); if (i) fn(i) })

type Undo = Map<string, (issue: Issue) => void>

function changeAll(ids: readonly string[], change: (issue: Issue, undo: Undo) => void): void {
  const undo: Undo = new Map()
  each(ids, i => change(i, undo))
  if (undo.size > 1) toast(`${undo.size} issues changed`, { action: 'Undo', replaceKey: 'issues-changed', onAction: () => undo.forEach((back, id) => each([id], back)) })
}

export function saveTitle(issue: Pick<Issue, 'id' | 'title'>, typed: string): void {
  const title = typed.trim()
  if (title && title !== issue.title && !titleTooLong(title, issue.title)) patch('issues', issue.id, { title })
}

export function saveDescription(issue: Pick<Issue, 'id' | 'description'>, typed: string): void {
  if (typed !== (issue.description || '')) patch('issues', issue.id, { description: typed.trim() })
}

function writeStatus(i: Issue, status: string, finishedAt?: string | null): void {
  const label = issueStatuses.find(s => s.id === status)?.label ?? status
  const reopened = i.finishedAt && status !== 'done' && status !== 'canceled'
  patch('issues', i.id, { status, ...(reopened ? { finishedAt: null } : finishedAt && { finishedAt }) })
  logAudit(me(), 'Changed status to ' + label, i.id)
  logActivity(i.id, status === 'done' ? `marked ${i.id} as Done` : `changed status to ${label}`,
    status === 'done' ? { link: { label: 'View audit log', to: '/settings/audit?q=' + encodeURIComponent(i.id) } } : {})
}

function changeStatus(i: Issue, status: string, undo: Undo): void {
  if (i.status === status) return
  writeStatus(i, status)
  undo.set(i.id, now => { if (now.status === status) writeStatus(now, i.status, i.finishedAt) })
  if (status === 'done') getState().issues.filter(c => c.parent === i.id && c.status !== 'canceled').forEach(c => changeStatus(c, 'done', undo))
}

export const setStatus = (ids: readonly string[], status: string | null): void => changeAll(ids, (i, undo) => changeStatus(i, status as string, undo))

function writePriority(i: Issue, priority: string): void {
  patch('issues', i.id, { priority })
  logActivity(i.id, priority === 'none' ? 'removed the priority' : `set priority to ${PRIORITIES.find(p => p.id === priority)?.label}`)
}

export function setPriority(ids: readonly string[], priority: string): void {
  changeAll(ids, (i, undo) => {
    if (i.priority === priority) return
    writePriority(i, priority)
    undo.set(i.id, now => { if (now.priority === priority) writePriority(now, i.priority || 'none') })
  })
}

function writeAssignee(i: Issue, assignee: string | null): void {
  patch('issues', i.id, { assignee })
  logActivity(i.id, assignee ? `assigned ${i.id} to ${personName(assignee)}` : 'removed the assignee')
}

export function setAssignee(ids: readonly string[], assignee: string | null): void {
  changeAll(ids, (i, undo) => {
    if ((i.assignee ?? null) === assignee) return
    writeAssignee(i, assignee)
    undo.set(i.id, now => { if ((now.assignee ?? null) === assignee) writeAssignee(now, i.assignee ?? null) })
  })
}

const hasLabel = (i: Issue, id: string): boolean => (i.labels || []).includes(id)

function writeLabel(i: Issue, id: string, on: boolean, former: readonly string[] = []): void {
  const label = getState().labels.find(l => l.id === id)
  if (hasLabel(i, id) === on || (on && !label)) return
  const labels = on ? [...(i.labels || []), id] : i.labels.filter(l => l !== id)
  patch('issues', i.id, { labels: [...former.filter(l => labels.includes(l)), ...labels.filter(l => !former.includes(l))] })
  logActivity(i.id, `${on ? 'added' : 'removed'} the label ${label?.name}`)
}

export function toggleLabel(ids: readonly string[], id: string): void {
  const on = !ids.map(issueOf).filter((i): i is Issue => !!i).every(i => hasLabel(i, id))
  changeAll(ids, (i, undo) => {
    if (hasLabel(i, id) === on) return
    writeLabel(i, id, on)
    undo.set(i.id, now => writeLabel(now, id, !on, i.labels))
  })
}

function writeProject(i: Issue, project: string | null): void {
  const name = getState().projects.find(p => p.id === project)?.name
  patch('issues', i.id, { project })
  logActivity(i.id, project ? `moved ${i.id} to ${name}` : `removed ${i.id} from its project`)
}

export function setProject(ids: readonly string[], project: string | null): void {
  changeAll(ids, (i, undo) => {
    if ((i.project ?? null) === project) return
    writeProject(i, project)
    undo.set(i.id, now => {
      const former = i.project ?? null
      if ((now.project ?? null) === project && (former === null || getState().projects.some(p => p.id === former))) writeProject(now, former)
    })
  })
}

function writeDue(i: Issue, due: ReturnType<typeof dueFields>): void {
  patch('issues', i.id, due)
  logActivity(i.id, due.due ? `set the due date to ${due.due}` : 'removed the due date')
}

export function setDue(ids: readonly string[], iso: string | null | undefined): void {
  const day = iso || null
  changeAll(ids, (i, undo) => {
    writeDue(i, dueFields(day))
    if (dueISO(i) === day) return
    undo.set(i.id, now => { if (dueISO(now) === day) writeDue(now, dueFields(dueISO(i))) })
  })
}

export function createLabel(name: string): string {
  const labels = getState().labels
  const id = labelId(name, labels)
  insert('labels', { id, name, color: LABEL_COLORS[labels.length % LABEL_COLORS.length]! })
  return id
}

export function createProject(typed: string, team: string): string {
  const id = projectId(typed, getState().projects)
  const name = cutTitle(typed)
  insert('projects', { id, name, team, health: 'On track', priority: 'none', lead: me(), creator: me(), target: '', issues: 0, progress: 0, status: 'planned', initiative: null })
  if (name !== typed) toast('Name shortened to 500 characters')
  return id
}

export function nextIssueId(teamId: string | null | undefined): string {
  return issueIdSource(getState())(teamId)
}
