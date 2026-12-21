import { useDisplayPeople } from '../../lib/presentation.ts'
import { useMemo, useState } from 'react'
import { Avatar, DatePopover, Icon, LeganLogo, Menu, PriorityIcon, StatusIcon, STATUSES, PRIORITIES, parseDate, toDate, formatDate } from '../../design-system'
import { useStore, getState } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { agentIssue } from '../assist/access.js'
import { canStartWork, undelegate } from '../assist/sessions.js'
import { todayISO } from '../../lib/issueFields.ts'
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
const isOn = (controlled, value, sel, f, v) => controlled ? value === v : same(sel, f, v)
const WIDTH = 260

const MENU_STATUSES = [...STATUSES.filter(s => s.id !== 'triage'), ...STATUSES.filter(s => s.id === 'triage')]

export function useStatusMenu({ ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const rows = MENU_STATUSES.map((s, n) => ({ id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, shortcut: s.id === 'triage' ? '0' : String(n + 1), radio: true, checked: isOn(!!onPick, value, sel, i => i.status, s.id), onSelect: () => (onPick ? onPick(s.id) : setStatus(ids, s.id)) }))
  return { search: true, placeholder: 'Change status…', searchShortcut: 'S', items: rows }
}
export function StatusMenu({ anchor, onClose, ...props }) {
  return <Menu anchor={anchor} onClose={onClose} width={WIDTH} {...useStatusMenu(props)} />
}

export function usePriorityMenu({ ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const rows = PRIORITIES.map((p, n) => ({ id: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} />, shortcut: String(n), radio: true, checked: isOn(!!onPick, value, sel, i => i.priority || 'none', p.id), onSelect: () => (onPick ? onPick(p.id) : setPriority(ids, p.id)) }))
  return { search: true, placeholder: 'Set priority to…', searchShortcut: 'P', items: rows }
}
export function PriorityMenu({ anchor, onClose, ...props }) {
  return <Menu anchor={anchor} onClose={onClose} width={WIDTH} {...usePriorityMenu(props)} />
}

export function useAssigneeMenu({ ids = [], value, onPick, delegate, onDelegate }) {
  const sel = useSelected(ids)
  const people = useDisplayPeople()
  const me = useStore(s => s.session.me)
  const c = !!onPick
  const agentCan = useStore(s => c ? !!onDelegate : sel.length > 0 && sel.every(i => agentIssue(s, i)))
  const delegated = c ? !!delegate : sel.length > 0 && sel.every(i => i.delegate === 'legan')
  const toggleLegan = () => {
    if (c) return onDelegate(!delegated)
    if (delegated) return ids.forEach(undelegate)
    if (canStartWork()) ids.forEach(id => actions.startWork?.({ issue: id }))
  }
  const person = p => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, radio: true, checked: isOn(c, value, sel, i => i.assignee, p.id), onSelect: () => (c ? onPick(p.id) : setAssignee(ids, p.id)) })
  const rows = [
    { id: 'none', label: 'No assignee', icon: 'isCAssignee', radio: true, checked: isOn(c, value ?? null, sel, i => i.assignee ?? null, null), onSelect: () => (c ? onPick(null) : setAssignee(ids, null)) },
    ...people.filter(p => p.id === me).map(person),
    ...(agentCan ? [{ id: 'legan', label: 'Legan', iconNode: <LeganLogo size={16} />, checked: delegated, onSelect: toggleLegan }] : []),
    ...people.filter(p => p.id !== me).map(person),
  ].map((row, n) => (n < 10 ? { ...row, shortcut: String(n) } : row))
  return { search: true, placeholder: 'Assign to…', searchShortcut: 'A', items: rows }
}
export function AssigneeMenu({ anchor, onClose, ...props }) {
  return <Menu anchor={anchor} onClose={onClose} width={WIDTH} {...useAssigneeMenu(props)} />
}

const ORDER = ['email', 'brief', 'audience', 'invoice', 'report', 'meeting', 'event', 'budget']
const rank = id => { const i = ORDER.indexOf(id); return i < 0 ? ORDER.length : i }

const frequentLabels = ({ issues, labels }) => {
  const count = {}
  issues.forEach(i => (i.labels || []).forEach(id => { count[id] = (count[id] || 0) + 1 }))
  return labels.filter(l => count[l.id]).sort((a, b) => count[b.id] - count[a.id] || rank(a.id) - rank(b.id)).slice(0, 3).map(l => l.id)
}

export function useLabelsMenu({ ids = [], value, onPick }) {
  const sel = useSelected(ids)
  const labels = useStore(s => s.labels)
  const [frequent] = useState(() => frequentLabels(getState()))
  const c = !!onPick
  const toggle = id => c ? onPick(value.includes(id) ? value.filter(x => x !== id) : [...value, id]) : toggleLabel(ids, id)
  const row = l => ({
    id: l.id, label: l.name, iconNode: <span className="is-label-dot" style={{ background: l.color }} />, keepOpen: true,
    checked: c ? value.includes(l.id) : sel.length > 0 && sel.every(i => (i.labels || []).includes(l.id)), onSelect: () => toggle(l.id),
  })
  const sorted = [...labels].sort((a, b) => rank(a.id) - rank(b.id))
  const top = frequent.flatMap(id => sorted.filter(l => l.id === id))
  const rest = sorted.filter(l => !frequent.includes(l.id))
  const rows = top.length && rest.length
    ? [{ header: 'Frequently used' }, ...top.map(row), { separator: true }, { header: 'Workspace labels' }, ...rest.map(row)]
    : sorted.map(row)
  const create = { label: 'Create label', placeholder: 'Label name', keepOpen: true, onCreate: name => toggle(createLabel(name)) }
  return { search: true, placeholder: 'Add labels…', searchShortcut: 'L', checkboxes: true, items: rows, create }
}
export function LabelsMenu({ anchor, onClose, side, ...props }) {
  return <Menu anchor={anchor} onClose={onClose} side={side} width={WIDTH} {...useLabelsMenu(props)} />
}

export function useProjectMenu({ ids = [], team: teamOverride, value, onPick, allowedTeams }) {
  const sel = useSelected(ids)
  const projects = useStore(s => s.projects)
  const c = !!onPick
  const teams = [...new Set(sel.map(i => i.team))]
  const team = teamOverride ?? (teams.length === 1 ? teams[0] : null)
  const pick = v => (c ? onPick(v) : setProject(ids, v))
  const rows = [
    { id: 'none', label: 'No project', icon: 'issue', shortcut: '0', radio: true, checked: c ? !value : sel.length > 0 && sel.every(i => !i.project), onSelect: () => pick(null) },
    ...projects.filter(p => (!team || p.team === team) && (!allowedTeams || allowedTeams.includes(p.team))).map(p => ({ id: p.id, label: p.name, icon: 'project', radio: true, checked: isOn(c, value, sel, i => i.project, p.id), onSelect: () => pick(p.id) })),
  ]
  const createTeam = team || (allowedTeams || getState().teams.map(t => t.id))[0]
  const create = createTeam && { header: 'New project', label: 'Create new project…', placeholder: 'Project name', onCreate: name => pick(createProject(name, createTeam)) }
  return { search: true, placeholder: 'Move to project…', searchShortcut: '⇧ P', items: rows, create }
}
export function ProjectMenu({ anchor, onClose, ...props }) {
  return <Menu anchor={anchor} onClose={onClose} width={WIDTH} {...useProjectMenu(props)} />
}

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
  return <DatePopover weekStart={weekStart} anchor={anchor} onClose={onClose} label="Due date" value={selected} today={todayISO()} onChange={apply} />
}

const WEEKDAY_NAMES = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export function useDueMenu({ ids = [], onCustom }) {
  const weekStart = useStore(s => s.settings.preferences.weekStart)
  const start = Math.max(0, WEEKDAY_NAMES.indexOf(String(weekStart).toLowerCase()))
  const today = toDate(todayISO())
  const when = d => `${DAY[d.getDay()]}, ${formatDate(d, today)}`
  const pick = d => ({ icon: 'calendar', trail: when(d), onSelect: () => setDue(ids, dayKey(d)) })
  const quick = [['tomorrow', 'Tomorrow'], ['friday', 'End of this week'], ['in 1 week', 'In one week']]
  const items = [
    { id: 'custom', label: 'Custom…', icon: 'calendar', onSelect: onCustom },
    ...quick.map(([phrase, label]) => ({ id: phrase, label, ...pick(parseDate(phrase, today, start)) })),
  ]
  const emptyItem = text => {
    const d = parseDate(text, today, start)
    return d ? { id: 'typed', label: when(d), searchText: text, ...pick(d), trail: undefined } : { id: 'none', label: 'No matching date', disabled: true }
  }
  return { search: true, placeholder: 'Try: 24h, 7 days, Feb 9', items, emptyItem }
}

export const PROP_MENUS = {
  status: StatusMenu, priority: PriorityMenu, assignee: AssigneeMenu,
  labels: LabelsMenu, project: ProjectMenu, due: DueDateMenu,
}
