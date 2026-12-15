import { getState, update, patch, insert, uid } from '../../lib/store.js'
import { STATUSES, PRIORITIES } from '../../design-system'

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MON = MONTHS.map(m => m.slice(0, 3))

export const clock = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
export const me = () => getState().session.me
export const personName = id => id === 'legan' ? 'Legan' : getState().people.find(p => p.id === id)?.name ?? ''
const issueOf = id => getState().issues.find(i => i.id === id)

export function logActivity(issueId, text, extra = {}) {
  const entry = { id: uid('act'), kind: 'event', who: me(), text, time: clock(), ...extra }
  update(s => ({ activity: { ...s.activity, [issueId]: [...(s.activity[issueId] || []), entry] } }))
}

/* ---------- due dates ---------- */

export function dueISO(issue) {
  if (!issue) return null
  if (issue.dueDate) return issue.dueDate
  const m = /^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?$/.exec(issue.due || '')
  if (!m) return null
  const mo = MON.indexOf(m[1])
  if (mo < 0) return null
  return `${m[3] || 2027}-${String(mo + 1).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`
}

export function dueFields(iso) {
  if (!iso) return { due: null, dueFull: null, dueSort: null, dueDate: null }
  const [y, m, d] = iso.split('-').map(Number)
  const label = `${MON[m - 1]} ${d}` + (y !== 2027 ? `, ${y}` : '')
  return { due: label, dueFull: `${label}, 9:00 AM ICT`, dueSort: (y - 2027) * 372 + (m - 1) * 31 + d, dueDate: iso }
}

/* ---------- applying a choice to many issues ---------- */

const each = (ids, fn) => ids.forEach(id => { const i = issueOf(id); if (i) fn(i) })

export function setStatus(ids, status) {
  const label = STATUSES.find(s => s.id === status)?.label ?? status
  each(ids, i => {
    if (i.status === status) return
    patch('issues', i.id, { status })
    logActivity(i.id, status === 'done' ? `marked ${i.id} as Done` : `changed status to ${label}`,
      status === 'done' ? { link: { label: 'View audit log', to: '/settings/audit' } } : {})
    if (status === 'done') {
      getState().issues.filter(c => c.parent === i.id && c.status !== 'done' && c.status !== 'canceled').forEach(c => {
        patch('issues', c.id, { status: 'done' })
        logActivity(c.id, `marked ${c.id} as Done`)
      })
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
  const palette = ['#43987C', '#CD8654', '#BA6666', '#8A8F95', '#367E91', '#9C77C5', '#7394B8', '#96733E']
  const labels = getState().labels
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'label'
  const id = labels.some(l => l.id === slug) ? uid('label') : slug
  insert('labels', { id, name, color: palette[labels.length % palette.length] })
  return id
}

export function createProject(name, team) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project'
  const projects = getState().projects
  const id = projects.some(p => p.id === slug) ? uid('project') : slug
  insert('projects', { id, name, team, health: 'On track', priority: 'none', lead: me(), target: '', issues: 0, progress: 0, status: 'planned', initiative: null })
  return id
}

export function nextIssueId(teamId) {
  const s = getState()
  const key = s.teams.find(t => t.id === teamId)?.key || 'ISS'
  const max = s.issues.reduce((n, i) => {
    const m = new RegExp('^' + key + '-(\\d+)$').exec(i.id)
    return m ? Math.max(n, +m[1]) : n
  }, 0)
  return `${key}-${max + 1}`
}
