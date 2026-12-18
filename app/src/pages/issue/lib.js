import { getState, update, patch, insert, uid, useStore } from '../../lib/store.js'
import { logAudit } from '../../lib/audit.js'
import { nowIso } from '../../lib/feed.js'
import { LABEL_COLORS, STATUSES, PRIORITIES } from '../../design-system'

import { dueFields, issueIdSource } from '../../lib/issueFields.js'
export { dueFields, dueISO, MONTHS } from '../../lib/issueFields.js'

export const clock = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
export const stamp = () => ({ time: clock(), at: nowIso() })
export const me = () => getState().session.me
export function personName(id) {
  if (id === 'legan') return 'Legan'
  const s = getState()
  const person = s.people.find(p => p.id === id)
  return (s.settings.preferences.names === 'First name' && person?.first) || person?.name || ''
}
const issueOf = id => getState().issues.find(i => i.id === id)

function saveDraft(key, text) {
  update(s => {
    const drafts = { ...s.composerDrafts }
    if (text) drafts[key] = text
    else delete drafts[key]
    return { composerDrafts: drafts }
  })
}
export function useDraft(key) {
  const text = useStore(s => s.composerDrafts?.[key] ?? '')
  return [text, value => saveDraft(key, value)]
}

export const isSubscribed = (issue, who = me()) => issue.subscribed ?? (issue.assignee === who || issue.creator === who)

export function logActivity(issueId, text, extra = {}) {
  const entry = { id: uid('act'), kind: 'event', who: me(), text, ...stamp(), ...extra }
  update(s => ({ activity: { ...s.activity, [issueId]: [...(s.activity[issueId] || []), entry] } }))
}

const each = (ids, fn) => ids.forEach(id => { const i = issueOf(id); if (i) fn(i) })

export function setStatus(ids, status) {
  const label = STATUSES.find(s => s.id === status)?.label ?? status
  each(ids, i => {
    if (i.status === status) return
    patch('issues', i.id, { status })
    logAudit(me(), 'Changed status to ' + label, i.id)
    logActivity(i.id, status === 'done' ? `marked ${i.id} as Done` : `changed status to ${label}`,
      status === 'done' ? { link: { label: 'View audit log', to: '/settings/audit?q=' + encodeURIComponent(i.id) } } : {})
    if (status === 'done') {
      const children = getState().issues.filter(c => c.parent === i.id && c.status !== 'canceled')
      setStatus(children.map(c => c.id), 'done')
    }
  })
}

export function setPriority(ids, priority) {
  const label = PRIORITIES.find(p => p.id === priority)?.label
  each(ids, i => {
    if (i.priority === priority) return
    patch('issues', i.id, { priority })
    logActivity(i.id, priority === 'none' ? 'removed the priority' : `set priority to ${label}`)
  })
}

export function setAssignee(ids, assignee) {
  each(ids, i => {
    if ((i.assignee ?? null) === assignee) return
    patch('issues', i.id, { assignee })
    logActivity(i.id, assignee ? `assigned ${i.id} to ${personName(assignee)}` : 'removed the assignee')
  })
}

export function toggleLabel(ids, labelId) {
  const name = getState().labels.find(l => l.id === labelId)?.name
  const all = ids.map(issueOf).filter(Boolean).every(i => (i.labels || []).includes(labelId))
  each(ids, i => {
    const has = (i.labels || []).includes(labelId)
    if (all ? !has : has) return
    patch('issues', i.id, { labels: all ? i.labels.filter(l => l !== labelId) : [...(i.labels || []), labelId] })
    logActivity(i.id, `${all ? 'removed' : 'added'} the label ${name}`)
  })
}

export function setProject(ids, project) {
  const name = getState().projects.find(p => p.id === project)?.name
  each(ids, i => {
    if ((i.project ?? null) === project) return
    patch('issues', i.id, { project })
    logActivity(i.id, project ? `moved ${i.id} to ${name}` : `removed ${i.id} from its project`)
  })
}

export function setDue(ids, iso) {
  const f = dueFields(iso)
  each(ids, i => {
    patch('issues', i.id, f)
    logActivity(i.id, iso ? `set the due date to ${f.due}` : 'removed the due date')
  })
}

export function createLabel(name) {
  const labels = getState().labels
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'label'
  const id = labels.some(l => l.id === slug) ? uid('label') : slug
  insert('labels', { id, name, color: LABEL_COLORS[labels.length % LABEL_COLORS.length] })
  return id
}

export function createProject(name, team) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project'
  const projects = getState().projects
  const id = projects.some(p => p.id === slug) ? uid('project') : slug
  insert('projects', { id, name, team, health: 'On track', priority: 'none', lead: me(), creator: me(), target: '', issues: 0, progress: 0, status: 'planned', initiative: null })
  return id
}

export function nextIssueId(teamId) {
  return issueIdSource(getState())(teamId)
}
