import { useDisplayPeople } from '../../lib/presentation.ts'
import { useMemo, useState, type ComponentProps } from 'react'
import { Avatar, confirmDialog, DatePopover, LeganLogo, Menu, PriorityIcon, StatusIcon, STATUSES, PRIORITIES, parseDate, parseDates, toDate, toast, formatDate } from '../../design-system/index.ts'
import { useStore, getState, update, type AppState } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { agentIssue } from '../assist/access.ts'
import { canStartWork, stopIssueWork, undelegate, workOnIssue } from '../assist/sessions.ts'
import { copyOf, detachIssue } from './lifecycle.ts'
import { todayISO } from '../../lib/issueFields.ts'
import type { Issue, Label, Person } from '../../../../shared/index.ts'
import './icons.ts'
import './issue.css'
import {
  dueISO, setStatus, setPriority, setAssignee, toggleLabel, setProject, setDue, createLabel, createProject,
} from './lib.ts'

type MenuProps = ComponentProps<typeof Menu>
type MenuItem = Extract<NonNullable<MenuProps['items']>, unknown[]>[number]
type MenuCreate = NonNullable<MenuProps['create']>
type Anchor = MenuProps['anchor']
type Placed = { anchor: Anchor; onClose: () => void }

const useSelected = (ids: readonly string[]) => {
  const issues = useStore(s => s.issues)
  return useMemo(() => {
    if (!ids.length) return []
    if (ids.length === 1) return issues.filter(i => i.id === ids[0])
    const selected = new Set(ids)
    return issues.filter(i => selected.has(i.id))
  }, [issues, ids])
}
const same = <V,>(sel: readonly Issue[], f: (i: Issue) => V, v: V) => sel.length > 0 && sel.every(i => f(i) === v)
const isOn = <V,>(controlled: boolean, value: V | undefined, sel: readonly Issue[], f: (i: Issue) => V, v: V) => controlled ? value === v : same(sel, f, v)
const WIDTH = 260

type Deleted = { gone: () => void; back?: () => void }

function removeIssues(ids: readonly string[], { gone, back }: Deleted): void {
  const removed = ids.flatMap(id => {
    const state = getState()
    const issue = state.issues.find(i => i.id === id)
    if (!issue) return []
    const { changes, restore } = detachIssue(state, issue)
    update(changes)
    return [{ id, restore }]
  })
  if (!removed.length) return
  gone()
  toast(removed.length === 1 ? `${removed[0]!.id} deleted` : `${removed.length} issues deleted`, {
    action: 'Undo', duration: 6000,
    onAction: () => {
      const restored = [...removed].reverse().filter(({ restore }) => {
        const changes = restore(getState())
        if (changes) update(changes)
        return changes
      })
      if (restored.length) back?.()
    },
  })
}

export function deleteIssues(ids: readonly string[], then: Deleted): void {
  const busy = ids.filter(id => workOnIssue(id).length > 0).length
  if (!busy) return removeIssues(ids, then)
  const one = ids.length === 1
  void confirmDialog({
    title: one ? `Delete ${ids[0]}?` : `Delete ${ids.length} issues?`,
    body: one ? 'Legan is working on this issue. Deleting it stops the work.' : `Legan is working on ${busy === ids.length ? 'all' : busy} of them. Deleting them stops the work.`,
    confirm: 'Stop and delete',
    tone: 'danger',
    afterFailure: { retry: 'Try again', anyway: 'Delete anyway' },
    onConfirm: () => Promise.all(ids.map(stopIssueWork)),
  }).then(confirmed => { if (confirmed) removeIssues(ids, then) })
}

export function copyIssue(id: string): void {
  const issue = getState().issues.find(i => i.id === id)
  if (issue) actions.newIssue?.({ ...copyOf(issue), status: issue.status })
}

const MENU_STATUSES = [...STATUSES.filter(s => s.id !== 'triage'), ...STATUSES.filter(s => s.id === 'triage')]

type StatusOptions = { ids?: string[]; value?: string; onPick?: (status: string) => void }

export function useStatusMenu({ ids = [], value, onPick }: StatusOptions) {
  const sel = useSelected(ids)
  const rows: MenuItem[] = MENU_STATUSES.map((s, n) => ({ id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, shortcut: s.id === 'triage' ? '0' : String(n + 1), radio: true, checked: isOn(!!onPick, value, sel, i => i.status, s.id), onSelect: () => (onPick ? onPick(s.id) : setStatus(ids, s.id)) }))
  return { search: true, placeholder: 'Change status…', searchShortcut: 'S', items: rows }
}
export function StatusMenu({ anchor, onClose, ...props }: Placed & StatusOptions) {
  return <Menu anchor={anchor} onClose={onClose} width={WIDTH} label="Status" {...useStatusMenu(props)} />
}

type PriorityOptions = { ids?: string[]; value?: string; onPick?: (priority: string) => void }

export function usePriorityMenu({ ids = [], value, onPick }: PriorityOptions) {
  const sel = useSelected(ids)
  const rows: MenuItem[] = PRIORITIES.map((p, n) => ({ id: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} />, shortcut: String(n), radio: true, checked: isOn(!!onPick, value, sel, i => i.priority || 'none', p.id), onSelect: () => (onPick ? onPick(p.id) : setPriority(ids, p.id)) }))
  return { search: true, placeholder: 'Set priority to…', searchShortcut: 'P', items: rows }
}
export function PriorityMenu({ anchor, onClose, ...props }: Placed & PriorityOptions) {
  return <Menu anchor={anchor} onClose={onClose} width={WIDTH} label="Priority" {...usePriorityMenu(props)} />
}

type AssigneeOptions = { ids?: string[]; value?: string | null; onPick?: (person: string | null) => void; delegate?: boolean; onDelegate?: ((on: boolean) => void) | undefined }

export function useAssigneeMenu({ ids = [], value, onPick, delegate, onDelegate }: AssigneeOptions) {
  const sel = useSelected(ids)
  const people = useDisplayPeople()
  const me = useStore(s => s.session.me)
  const c = !!onPick
  const agentCan = useStore(s => c ? !!onDelegate : sel.length > 0 && sel.every(i => agentIssue(s, i)))
  const delegated = c ? !!delegate : sel.length > 0 && sel.every(i => i.delegate === 'legan')
  const counts = useStore(s => !c && agentCan && !delegated ? actions.assigneeInputs?.(s, ids) : '')
  const toggleLegan = () => {
    if (c) return onDelegate!(!delegated)
    if (delegated) return ids.forEach(undelegate)
    if (canStartWork()) ids.forEach(id => actions.startWork?.({ issue: id, includeIssueInputs: true }))
  }
  const person = (p: Person): MenuItem => ({ id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, radio: true, checked: isOn(c, value, sel, i => i.assignee, p.id), onSelect: () => (onPick ? onPick(p.id) : setAssignee(ids, p.id)) })
  const rows = ([
    { id: 'none', label: 'No assignee', icon: 'isCAssignee', radio: true, checked: isOn<string | null>(c, value ?? null, sel, i => i.assignee ?? null, null), onSelect: () => (onPick ? onPick(null) : setAssignee(ids, null)) },
    ...people.filter(p => p.id === me).map(person),
    ...(agentCan ? [{ id: 'legan', label: 'Legan', iconNode: <LeganLogo size={16} />, checked: delegated, ...(counts && { trail: <span className="iss-input-counts">{counts}</span>, ariaLabel: 'Legan, ' + counts }), onSelect: toggleLegan }] : []),
    ...people.filter(p => p.id !== me).map(person),
  ] satisfies MenuItem[]).map((row, n): MenuItem => (n < 10 ? { ...row, shortcut: String(n) } : row))
  return { search: true, placeholder: 'Assign to…', searchShortcut: 'A', items: rows }
}
export function AssigneeMenu({ anchor, onClose, ...props }: Placed & AssigneeOptions) {
  return <Menu anchor={anchor} onClose={onClose} width={WIDTH} label="Assignee" {...useAssigneeMenu(props)} />
}

const ORDER = ['email', 'brief', 'audience', 'invoice', 'report', 'meeting', 'event', 'budget']
const rank = (id: string) => { const i = ORDER.indexOf(id); return i < 0 ? ORDER.length : i }

const frequentLabels = ({ issues, labels }: Pick<AppState, 'issues' | 'labels'>) => {
  const count: Record<string, number> = {}
  issues.forEach(i => (i.labels || []).forEach(id => { count[id] = (count[id] || 0) + 1 }))
  return labels.filter(l => count[l.id]).sort((a, b) => count[b.id]! - count[a.id]! || rank(a.id) - rank(b.id)).slice(0, 3).map(l => l.id)
}

type LabelsOptions = { ids?: string[]; value?: string[]; onPick?: (labels: string[]) => void }

export function useLabelsMenu({ ids = [], value, onPick }: LabelsOptions) {
  const sel = useSelected(ids)
  const labels = useStore(s => s.labels)
  const [frequent] = useState(() => frequentLabels(getState()))
  const c = !!onPick
  const toggle = (id: string) => onPick ? onPick(value!.includes(id) ? value!.filter(x => x !== id) : [...value!, id]) : toggleLabel(ids, id)
  const row = (l: Label): MenuItem => ({
    id: l.id, label: l.name, iconNode: <span className="is-label-dot" style={{ background: l.color }} />, keepOpen: true,
    checked: c ? value!.includes(l.id) : sel.length > 0 && sel.every(i => (i.labels || []).includes(l.id)), onSelect: () => toggle(l.id),
  })
  const sorted = [...labels].sort((a, b) => rank(a.id) - rank(b.id))
  const top = frequent.flatMap(id => sorted.filter(l => l.id === id))
  const rest = sorted.filter(l => !frequent.includes(l.id))
  const rows: MenuItem[] = top.length && rest.length
    ? [{ header: 'Frequently used' }, ...top.map(row), { separator: true }, { header: 'Workspace labels' }, ...rest.map(row)]
    : sorted.map(row)
  const create: MenuCreate = { label: 'Create label', placeholder: 'Label name', keepOpen: true, onCreate: name => toggle(createLabel(name)) }
  return { search: true, placeholder: 'Add labels…', searchShortcut: 'L', checkboxes: true, items: rows, create }
}
export function LabelsMenu({ anchor, onClose, side, ...props }: Placed & LabelsOptions & Pick<MenuProps, 'side'>) {
  return <Menu anchor={anchor} onClose={onClose} side={side} width={WIDTH} label="Labels" {...useLabelsMenu(props)} />
}

type ProjectOptions = { ids?: string[]; team?: string | null; value?: string | null; onPick?: (project: string | null) => void; allowedTeams?: string[] }

export function useProjectMenu({ ids = [], team: teamOverride, value, onPick, allowedTeams }: ProjectOptions) {
  const sel = useSelected(ids)
  const projects = useStore(s => s.projects)
  const c = !!onPick
  const teams = [...new Set(sel.map(i => i.team))]
  const team = teamOverride ?? (teams.length === 1 ? teams[0] : null)
  const pick = (v: string | null) => (onPick ? onPick(v) : setProject(ids, v))
  const rows: MenuItem[] = [
    { id: 'none', label: 'No project', icon: 'issue', shortcut: '0', radio: true, checked: c ? !value : sel.length > 0 && sel.every(i => !i.project), onSelect: () => pick(null) },
    ...projects.filter(p => (!team || p.team === team) && (!allowedTeams || allowedTeams.includes(p.team))).map(p => ({ id: p.id, label: p.name, icon: 'project', radio: true, checked: isOn(c, value, sel, i => i.project, p.id), onSelect: () => pick(p.id) })),
  ]
  const createTeam = team || (allowedTeams || getState().teams.map(t => t.id))[0]
  const create: MenuCreate | undefined = createTeam ? { header: 'New project', label: 'Create new project…', placeholder: 'Project name', onCreate: name => pick(createProject(name, createTeam)) } : undefined
  return { search: true, placeholder: 'Move to project…', searchShortcut: '⇧ P', items: rows, create }
}
export function ProjectMenu({ anchor, onClose, ...props }: Placed & ProjectOptions) {
  return <Menu anchor={anchor} onClose={onClose} width={WIDTH} label="Project" {...useProjectMenu(props)} />
}

const dayKey = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')

type DueOptions = { ids?: string[]; value?: string | null; onPick?: (day: string | null) => void }

export function DueDateMenu({ anchor, onClose, ids = [], value, onPick }: Placed & DueOptions) {
  const weekStart = useStore(s => s.settings.preferences.weekStart)
  const sel = useSelected(ids)
  const selected = value !== undefined ? value : (sel.length && sel.every(i => dueISO(i) === dueISO(sel[0])) ? dueISO(sel[0]) : null)
  const apply = (date: Date | null) => {
    const day = date ? dayKey(date) : null
    if (onPick) onPick(day)
    else setDue(ids, day)
  }
  return <DatePopover weekStart={weekStart} anchor={anchor} onClose={onClose} label="Due date" value={selected} today={todayISO()} onChange={apply} />
}

const WEEKDAY_NAMES = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export function useDueMenu({ ids = [], onCustom }: { ids?: string[]; onCustom?: () => void }) {
  const weekStart = useStore(s => s.settings.preferences.weekStart)
  const start = Math.max(0, WEEKDAY_NAMES.indexOf(String(weekStart).toLowerCase()))
  const today = toDate(todayISO())!
  const when = (d: Date) => `${DAY[d.getDay()]}, ${formatDate(d, today)}`
  const pick = (d: Date) => ({ icon: 'calendar', trail: when(d), onSelect: () => setDue(ids, dayKey(d)) })
  const day = today.getDay()
  const endOfWeek = day === 0 || day === 6 ? [] : [[day === 5 ? 'today' : 'friday', 'End of this week']] as const
  const quick = [['tomorrow', 'Tomorrow'], ...endOfWeek, ['in 1 week', 'In one week']] as const
  const items: MenuItem[] = [
    { id: 'custom', label: 'Custom…', icon: 'calendar', onSelect: onCustom },
    ...quick.map(([phrase, label]) => ({ id: phrase, label, ...pick(parseDate(phrase, today, start)!) })),
  ]
  const emptyItem = (text: string): MenuItem[] => {
    const typed = parseDates(text, today, start).map(d => ({ id: 'typed-' + dayKey(d), label: when(d), searchText: text, ...pick(d), trail: undefined }))
    return typed.length ? typed : [{ id: 'none', label: 'No matching date', disabled: true }]
  }
  return { search: true, placeholder: 'Try: 24h, 7 days, Feb 9', items, emptyItem }
}

export const PROP_MENUS = {
  status: StatusMenu, priority: PriorityMenu, assignee: AssigneeMenu,
  labels: LabelsMenu, project: ProjectMenu, due: DueDateMenu,
}
