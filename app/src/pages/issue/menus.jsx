import { useDisplayPeople } from '../../lib/presentation.js'
import { useMemo } from 'react'
import { Avatar, DatePopover, Icon, LeganLogo, Menu, PriorityIcon, StatusIcon, STATUSES, PRIORITIES } from '../../design-system'
import { useStore, getState } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { agentIssue } from '../assist/access.js'
import { undelegate } from '../assist/sessions.js'
import { TODAY } from '../../data/seed.js'
import './icons.js'
import './issue.css'
import {
  dueISO, setStatus, setPriority, setAssignee, toggleLabel, setProject, setDue, createLabel, createProject,
} from './lib.js'

const useSelected = ids => {
  const issues = useStore(s => s.issues)
  return useMemo(() => issues.filter(i => ids.includes(i.id)), [issues, ids])
}
const same = (sel, f, v) => sel.length > 0 && sel.every(i => f(i) === v)
// Menus work on stored issues (`ids`) or, when `onPick` is given, on a draft whose current value is `value`.
const isOn = (controlled, value, sel, f, v) => controlled ? value === v : same(sel, f, v)

export function StatusMenu({ anchor, onClose, ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const rows = STATUSES.map(s => ({ id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, radio: true, checked: isOn(!!onPick, value, sel, i => i.status, s.id), onSelect: () => (onPick ? onPick(s.id) : setStatus(ids, s.id)) }))
  return <Menu anchor={anchor} onClose={onClose} search width={272} placeholder="Change status" items={rows} />
}

export function PriorityMenu({ anchor, onClose, ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const rows = PRIORITIES.map(p => ({ id: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} />, radio: true, checked: isOn(!!onPick, value, sel, i => i.priority || 'none', p.id), onSelect: () => (onPick ? onPick(p.id) : setPriority(ids, p.id)) }))
  return <Menu anchor={anchor} onClose={onClose} search width={272} placeholder="Set priority" items={rows} />
}

// People are assignees. Legan, under Agents, is a delegate: the person stays the assignee and Legan works on the issue.
// A draft passes delegate and onDelegate(on); stored issues start or stop Legan's session.
export function AssigneeMenu({ anchor, onClose, ids = [], value, onPick, delegate, onDelegate }) {
  const sel = useSelected(ids)
  const people = useDisplayPeople()
  const c = !!onPick
  const agentCan = useStore(s => c ? !!onDelegate : sel.length > 0 && sel.every(i => agentIssue(s, i)))
  const delegated = c ? !!delegate : sel.length > 0 && sel.every(i => i.delegate === 'legan')
  const toggleLegan = () => {
    if (c) return onDelegate(!delegated)
    ids.forEach(id => (delegated ? undelegate(id) : actions.startWork?.({ issue: id })))
  }
  const rows = [
    { id: 'none', label: 'Unassigned', icon: 'person', radio: true, checked: isOn(c, value ?? null, sel, i => i.assignee ?? null, null), onSelect: () => (c ? onPick(null) : setAssignee(ids, null)) },
    ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={18} />, radio: true, checked: isOn(c, value, sel, i => i.assignee, p.id), onSelect: () => (c ? onPick(p.id) : setAssignee(ids, p.id)) })),
    ...(agentCan ? [
      { header: 'Agents' },
      { id: 'legan', label: delegated ? 'Legan is working on this' : 'Delegate to Legan', iconNode: <LeganLogo size={18} />, checked: delegated, onSelect: toggleLegan },
    ] : []),
  ]
  return <Menu anchor={anchor} onClose={onClose} search width={272} placeholder="Assign to" items={rows} />
}

const ORDER = ['email', 'brief', 'audience', 'invoice', 'report', 'meeting', 'event', 'budget']
const rank = id => { const i = ORDER.indexOf(id); return i < 0 ? ORDER.length : i }

export function LabelsMenu({ anchor, onClose, ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const labels = useStore(s => s.labels)
  const c = !!onPick
  const toggle = id => c ? onPick(value.includes(id) ? value.filter(x => x !== id) : [...value, id]) : toggleLabel(ids, id)
  const rows = [...labels].sort((a, b) => rank(a.id) - rank(b.id)).map(l => ({
    id: l.id, label: l.name, iconNode: <span className="is-label-dot" style={{ background: l.color }} />, keepOpen: true,
    checked: c ? value.includes(l.id) : sel.length > 0 && sel.every(i => (i.labels || []).includes(l.id)), onSelect: () => toggle(l.id),
  }))
  const create = { label: 'Create label', placeholder: 'Label name', keepOpen: true, onCreate: name => toggle(createLabel(name)) }
  return <Menu anchor={anchor} onClose={onClose} search width={272} placeholder="Apply labels" items={rows} create={create} />
}

export function ProjectMenu({ anchor, onClose, ids = [], team: teamOverride, value, onPick, allowedTeams }) {
  const sel = useSelected(ids)
  const projects = useStore(s => s.projects)
  const c = !!onPick
  const teams = [...new Set(sel.map(i => i.team))]
  const team = teamOverride ?? (teams.length === 1 ? teams[0] : null)
  const pick = v => (c ? onPick(v) : setProject(ids, v))
  const rows = [
    ...projects.filter(p => (!team || p.team === team) && (!allowedTeams || allowedTeams.includes(p.team))).map(p => ({ id: p.id, label: p.name, icon: 'project', radio: true, checked: isOn(c, value, sel, i => i.project, p.id), onSelect: () => pick(p.id) })),
    { id: 'none', label: 'No project', icon: 'issue', radio: true, checked: c ? !value : sel.length > 0 && sel.every(i => !i.project), onSelect: () => pick(null) },
  ]
  const createTeam = team || (allowedTeams || getState().teams.map(t => t.id))[0]
  const create = createTeam && { label: 'New project', placeholder: 'Project name', onCreate: name => pick(createProject(name, createTeam)) }
  return <Menu anchor={anchor} onClose={onClose} search width={272} placeholder="Move to project" items={rows} create={create} />
}

// The picker works with local calendar days. Store ISO days without a UTC conversion.
const dayKey = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')

export function DueDateMenu({ anchor, onClose, ids = [], value, onPick }) {
  const weekStart = useStore(s => s.settings.preferences.weekStart)
  const sel = useSelected(ids)
  const selected = value !== undefined ? value : (sel.length && sel.every(i => dueISO(i) === dueISO(sel[0])) ? dueISO(sel[0]) : null)
  const apply = date => {
    const day = date ? dayKey(date) : null
    if (onPick) onPick(day)
    else setDue(ids, day)
  }
  return <DatePopover weekStart={weekStart} anchor={anchor} onClose={onClose} label="Due date" value={selected} today={TODAY} onChange={apply} />
}

export const PROP_MENUS = {
  status: StatusMenu, priority: PriorityMenu, assignee: AssigneeMenu,
  labels: LabelsMenu, project: ProjectMenu, due: DueDateMenu,
}
