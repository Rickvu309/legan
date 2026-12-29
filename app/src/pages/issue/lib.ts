import type { Issue, IssueStatusLabel, NewActivityItem } from '../../../../shared/index.ts'
import { getState, update, patch, insert, uid, useStore } from '../../lib/store.ts'
import { logAudit } from '../../lib/audit.ts'
import { nowIso } from '../../lib/feed.ts'
import { LABEL_COLORS, STATUSES, PRIORITIES, toast } from '../../design-system/index.ts'

import { cutTitle } from '../../lib/titles/titles.ts'
import { dueFields, issueIdSource } from '../../lib/issueFields.ts'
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
  const entry = { id: uid('act'), kind: 'event', who: me(), text, ...stamp(), ...extra } satisfies NewActivityItem
  update(s => ({ activity: { ...s.activity, [issueId]: [...(s.activity[issueId] || []), entry] } }))
}

const each = (ids: readonly string[], fn: (issue: Issue) => void): void => ids.forEach(id => { const i = issueOf(id); if (i) fn(i) })

export function setStatus(ids: readonly string[], status: string | null): void {
  const label = issueStatuses.find(s => s.id === status)?.label ?? status
  each(ids, i => {
    if (i.status === status) return
    patch('issues', i.id, { status: status as string })
    logAudit(me(), 'Changed status to ' + label, i.id)
    logActivity(i.id, status === 'done' ? `marked ${i.id} as Done` : `changed status to ${label}`,
      status === 'done' ? { link: { label: 'View audit log', to: '/settings/audit?q=' + encodeURIComponent(i.id) } } : {})
    if (status === 'done') {
      const children = getState().issues.filter(c => c.parent === i.id && c.status !== 'canceled')
      setStatus(children.map(c => c.id), 'done')
    }
  })
}

export function setPriority(ids: readonly string[], priority: string): void {
  const label = PRIORITIES.find(p => p.id === priority)?.label
  each(ids, i => {
    if (i.priority === priority) return
    patch('issues', i.id, { priority })
    logActivity(i.id, priority === 'none' ? 'removed the priority' : `set priority to ${label}`)
  })
}

export function setAssignee(ids: readonly string[], assignee: string | null): void {
  each(ids, i => {
    if ((i.assignee ?? null) === assignee) return
    patch('issues', i.id, { assignee })
    logActivity(i.id, assignee ? `assigned ${i.id} to ${personName(assignee)}` : 'removed the assignee')
  })
}

export function toggleLabel(ids: readonly string[], labelId: string): void {
  const name = getState().labels.find(l => l.id === labelId)?.name
  const all = ids.map(issueOf).filter((i): i is Issue => !!i).every(i => (i.labels || []).includes(labelId))
  each(ids, i => {
    const has = (i.labels || []).includes(labelId)
    if (all ? !has : has) return
    patch('issues', i.id, { labels: all ? i.labels.filter(l => l !== labelId) : [...(i.labels || []), labelId] })
    logActivity(i.id, `${all ? 'removed' : 'added'} the label ${name}`)
  })
}

export function setProject(ids: readonly string[], project: string | null): void {
  const name = getState().projects.find(p => p.id === project)?.name
  each(ids, i => {
    if ((i.project ?? null) === project) return
    patch('issues', i.id, { project })
    logActivity(i.id, project ? `moved ${i.id} to ${name}` : `removed ${i.id} from its project`)
  })
}

export function setDue(ids: readonly string[], iso: string | null | undefined): void {
  const f = dueFields(iso)
  each(ids, i => {
    patch('issues', i.id, f)
    logActivity(i.id, iso ? `set the due date to ${f.due}` : 'removed the due date')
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
