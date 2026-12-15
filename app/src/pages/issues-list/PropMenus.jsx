import { useMemo } from 'react'
import { Menu, Avatar, StatusIcon, PriorityIcon } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { STATUSES, PRIORITIES } from '../../design-system'
import { applyToIssues, dueChanges, TODAY_DAY } from './model.js'

// The issue area owns the shared property menus. Use them when that file exists, otherwise these small stand-ins.
const shared = Object.values(import.meta.glob('../issue/menus.jsx', { eager: true }))[0]

function useTargets(ids) {
  const issues = useStore(s => s.issues)
  return useMemo(() => issues.filter(i => ids.includes(i.id)), [issues, ids])
}
const same = (list, pick) => list.length > 0 && list.every(i => pick(i) === pick(list[0])) ? pick(list[0]) : undefined

function FallbackStatus({ anchor, onClose, ids }) {
  const t = useTargets(ids)
  const cur = same(t, i => i.status)
  const items = STATUSES.map((s, n) => ({ id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, shortcut: String(n), checked: cur === s.id, onSelect: () => applyToIssues(ids, { status: s.id }) }))
  return <Menu anchor={anchor} onClose={onClose} items={items} search placeholder="Change status…" width={232} />
}
function FallbackPriority({ anchor, onClose, ids }) {
  const t = useTargets(ids)
  const cur = same(t, i => i.priority || 'none')
  const items = PRIORITIES.map((p, n) => ({ id: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} />, shortcut: String(n), checked: cur === p.id, onSelect: () => applyToIssues(ids, { priority: p.id }) }))
  return <Menu anchor={anchor} onClose={onClose} items={items} search placeholder="Set priority…" width={232} />
}
function FallbackAssignee({ anchor, onClose, ids }) {
  const people = useStore(s => s.people)
  const agent = useStore(s => s.agent)
  const t = useTargets(ids)
  const cur = same(t, i => i.assignee ?? 'none')
  const items = [
    { id: 'none', label: 'No assignee', icon: 'user', checked: cur === 'none', onSelect: () => applyToIssues(ids, { assignee: null }) },
    ...[...people, agent].map(p => ({ id: p.id, label: p.name, iconNode: <Avatar id={p.id} size={18} />, checked: cur === p.id, onSelect: () => applyToIssues(ids, { assignee: p.id }) })),
  ]
  return <Menu anchor={anchor} onClose={onClose} items={items} search placeholder="Assign to…" width={232} />
}
function FallbackLabels({ anchor, onClose, ids }) {
  const labels = useStore(s => s.labels)
  const t = useTargets(ids)
  const has = id => t.length > 0 && t.every(i => (i.labels || []).includes(id))
  const items = labels.map(l => ({
    id: l.id, label: l.name, keepOpen: true, checked: has(l.id),
    iconNode: <span className="dot" style={{ width: 8, height: 8, borderRadius: '50%', background: l.color, margin: '0 3px' }} />,
    onSelect: () => applyToIssues(ids, i => ({ labels: has(l.id) ? (i.labels || []).filter(x => x !== l.id) : [...new Set([...(i.labels || []), l.id])] })),
  }))
  return <Menu anchor={anchor} onClose={onClose} items={items} search placeholder="Change labels…" width={232} />
}
function FallbackProject({ anchor, onClose, ids }) {
  const projects = useStore(s => s.projects)
  const t = useTargets(ids)
  const cur = same(t, i => i.project ?? 'none')
  const items = [
    { id: 'none', label: 'No project', icon: 'project', checked: cur === 'none', onSelect: () => applyToIssues(ids, { project: null }) },
    ...projects.map(p => ({ id: p.id, label: p.name, icon: 'project', checked: cur === p.id, onSelect: () => applyToIssues(ids, { project: p.id }) })),
  ]
  return <Menu anchor={anchor} onClose={onClose} items={items} search placeholder="Set project…" width={232} />
}
function FallbackDue({ anchor, onClose, ids }) {
  const pick = d => () => applyToIssues(ids, dueChanges(d))
  const items = [
    { id: 'today', label: 'Today', icon: 'calendar', trail: 'Jan ' + TODAY_DAY, onSelect: pick(TODAY_DAY) },
    { id: 'tomorrow', label: 'Tomorrow', icon: 'calendar', trail: 'Jan ' + (TODAY_DAY + 1), onSelect: pick(TODAY_DAY + 1) },
    { id: 'week', label: 'End of this week', icon: 'calendar', trail: 'Jan 17', onSelect: pick(17) },
    { id: 'next', label: 'In one week', icon: 'calendar', trail: 'Jan ' + (TODAY_DAY + 7), onSelect: pick(TODAY_DAY + 7) },
    { separator: true },
    { id: 'clear', label: 'No due date', icon: 'close', onSelect: pick(null) },
  ]
  return <Menu anchor={anchor} onClose={onClose} items={items} width={232} />
}

export const StatusMenu = shared?.StatusMenu ?? FallbackStatus
export const PriorityMenu = shared?.PriorityMenu ?? FallbackPriority
export const AssigneeMenu = shared?.AssigneeMenu ?? FallbackAssignee
export const LabelsMenu = shared?.LabelsMenu ?? FallbackLabels
export const ProjectMenu = shared?.ProjectMenu ?? FallbackProject
export const DueDateMenu = shared?.DueDateMenu ?? FallbackDue

export const PROP_MENUS = { status: StatusMenu, priority: PriorityMenu, assignee: AssigneeMenu, labels: LabelsMenu, project: ProjectMenu, due: DueDateMenu }
