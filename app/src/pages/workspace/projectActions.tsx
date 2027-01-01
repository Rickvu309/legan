import { removeActivityDrafts } from './activityDrafts.ts'
import type { ComponentProps } from 'react'
import type { Initiative, Label, Person, Project, Team } from '../../../../shared/index.ts'
import { Avatar, PRIORITIES, copyWithToast, toast, type Menu } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { besideOthers, may } from '../../lib/rights/rights.ts'
import { getState, patch, update } from '../../lib/store.ts'
import { pageLink } from '../../lib/pageLink.ts'
import { availableTeam } from '../../lib/teamState.ts'
import { available, hiddenPath } from '../../lib/available.ts'
import { addActivity } from './Updates.tsx'
import { documentRole } from './documents/index.ts'
import { detachProject } from './projectDelete.ts'
import { ALT, PRIORITY_LABEL, projectStatusItems } from './common.tsx'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type PickerLists = { people: Person[]; teams: Team[]; labels: Label[]; initiatives: Initiative[] }

export const teamIcon = (t: Pick<Team, 'id' | 'icon'> | null | undefined) => (t?.id === 'fin' ? 'finance' : t?.icon)

export function setProject(id: string, changes: Partial<Project>, note?: string | null) {
  patch('projects', id, changes)
  if (note) addActivity('projects', id, note)
}

const myFirst = () => {
  const s = getState()
  return s.people.find(x => x.id === s.session.me)?.first || 'Someone'
}

export function deleteProject(id: string, { onRestore }: { onRestore?: () => void } = {}) {
  const { session } = getState()
  const detached = detachProject(getState(), id, doc => !besideOthers() || ['Owner', 'Can edit'].includes(documentRole(doc, session) ?? ''))
  const project = getState().projects.find(x => x.id === id)
  if (!detached || !project) return
  const { name, files = [] } = project
  const restoreDrafts = removeActivityDrafts('project', id)
  update(detached.changes)
  toast(files.length ? `${name} deleted with ${files.length === 1 ? '1 file' : files.length + ' files'}` : `${name} deleted`, {
    action: 'Undo', duration: 6000, replaceKey: 'project-delete-' + id,
    onAction: () => {
      const restored = detached.restore(getState())
      if (!restored) return
      update(restored)
      restoreDrafts()
      onRestore?.()
    },
  })
}

export const toggleFavorite = (p: Pick<Project, 'id' | 'starred'>) => {
  patch('projects', p.id, { starred: !p.starred })
  toast(p.starred ? 'Removed from favorites' : 'Added to favorites')
}
export const toggleSubscribed = (p: Pick<Project, 'id' | 'unsubscribed'>) => {
  patch('projects', p.id, { unsubscribed: !p.unsubscribed })
  toast(p.unsubscribed ? 'Subscribed to project' : 'Unsubscribed from project')
}

function setInitiative(p: Pick<Project, 'id'>, id: string | null) {
  update(s => ({
    projects: s.projects.map(x => (x.id === p.id ? { ...x, initiative: id } : x)),
    initiatives: s.initiatives.map(i => ({ ...i, projects: i.id === id ? [...new Set([...(i.projects || []), p.id])] : (i.projects || []).filter(x => x !== p.id) })),
  }))
}

export function projectPickers(p: Project, { people, teams, labels, initiatives }: PickerLists) {
  const who = myFirst()
  const set = (changes: Partial<Project>, note?: string) => setProject(p.id, changes, note)
  const members = p.members ?? []
  const { session, workspace, workspaceInvites } = getState()
  const inside = workspaceInvites === undefined || !!p.team || p.lead === session.me || members.includes(session.me)
  const canAddSelf = workspace.role === 'Owner'
  return {
    status: projectStatusItems(p.status, s => set({ status: s.id }, `${who} changed status to ${s.label}`)),
    priority: PRIORITIES.map(({ id, label, icon }, i) => ({
      id, label, icon, checked: (p.priority || 'none') === id, shortcut: String(i),
      onSelect: () => set({ priority: id }, `${who} changed priority to ${PRIORITY_LABEL[id]}`),
    })),
    lead: [
      { id: 'nolead', disabled: !inside, label: 'No lead', icon: 'person', checked: !p.lead, onSelect: () => set({ lead: null }, `${who} removed the lead`) },
      ...people.map(x => ({
        id: x.id, label: x.name, iconNode: <Avatar person={x} size={16} />, checked: p.lead === x.id, disabled: !inside,
        onSelect: () => set({ lead: x.id, members: [...new Set([x.id, ...members])] }, `${who} changed the lead to ${x.first}`),
      })),
    ],
    members: people.map(x => ({
      id: x.id, label: x.name, iconNode: <Avatar person={x} size={16} />, checked: members.includes(x.id), keepOpen: true, disabled: x.id === p.lead || (!inside && !(canAddSelf && x.id === session.me)),
      onSelect: () => set({ members: members.includes(x.id) ? members.filter(m => m !== x.id) : [...members, x.id] }),
    })),
    teams: teams.filter(availableTeam).map(t => ({
      id: t.id, label: t.name, icon: teamIcon(t), checked: p.team === t.id,
      onSelect: () => set({ team: t.id }, `${who} moved the project to ${t.name}`),
    })),
    labels: labels.map(l => ({
      id: l.id, label: l.name, iconNode: <i className="ws-ldot" style={{ background: l.color }} />, checked: (p.labels || []).includes(l.id), keepOpen: true,
      onSelect: () => set({ labels: (p.labels || []).includes(l.id) ? (p.labels || []).filter(x => x !== l.id) : [...(p.labels || []), l.id] }),
    })),
    initiatives: !may('initiatives') ? [] : [
      { id: 'none', label: 'No initiative', icon: 'initiatives', checked: !p.initiative, onSelect: () => setInitiative(p, null) },
      ...initiatives.map(i => ({
        id: i.id, label: i.name, icon: 'initiative14', checked: p.initiative === i.id,
        onSelect: () => { setInitiative(p, i.id); addActivity('projects', p.id, `${who} added the project to ${i.name}`) },
      })),
    ],
  }
}

const REMINDERS = [['hour', 'In one hour'], ['tomorrow', 'Tomorrow'], ['week', 'Next week']] as const
const remindItems = (p: Pick<Project, 'id' | 'reminder'>): MenuItem[] => [
  ...REMINDERS.map(([id, label]) => ({ id, label, checked: p.reminder === label, onSelect: () => { patch('projects', p.id, { reminder: label }); toast(`We’ll remind you ${label.toLowerCase()}`) } })),
  ...(p.reminder ? [{ separator: true }, { id: 'clear', label: 'Remove reminder', onSelect: () => { patch('projects', p.id, { reminder: null }); toast('Reminder removed') } }] : []),
]

const copyItems = (p: Pick<Project, 'id' | 'name'>): MenuItem[] => [
  { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink('/project/' + p.id), 'Link copied') },
  { id: 'name', label: 'Copy name', icon: 'copy', onSelect: () => copyWithToast(p.name, 'Name copied') },
]

export function projectRowMenu(p: Project, ctx: PickerLists & { sharing: boolean }, { onDate, onDelete }: { onDate: (kind: 'start' | 'target') => void; onDelete: () => void }): MenuItem[] {
  const pick = projectPickers(p, ctx)
  return [
    { id: 'status', label: 'Status', icon: 'wsHexagon', shortcut: 'P then S', submenu: pick.status, submenuWidth: 220 },
    { id: 'priority', label: 'Priority', icon: 'priorityHigh', shortcut: 'P then P', submenu: pick.priority, submenuWidth: 200 },
    { id: 'lead', label: 'Project lead', icon: 'wsLead', shortcut: 'P then A', submenu: pick.lead, submenuWidth: 220, submenuSearch: true },
    ...(ctx.sharing ? [{ id: 'members', label: 'Members', icon: 'members', shortcut: 'P then M', submenu: pick.members, submenuWidth: 220, submenuSearch: true }] : []),
    { id: 'start', label: 'Start date…', icon: 'wsDateAdd', trail: p.start ? <span className="ws-menu-value">{p.start}</span> : null, onSelect: () => onDate('start') },
    { id: 'target', label: 'Target date…', icon: 'wsDateAdd', trail: p.target ? <span className="ws-menu-value">{p.target}</span> : null, onSelect: () => onDate('target') },
    { id: 'teams', label: 'Teams', icon: 'teams', shortcut: 'P then T', submenu: pick.teams, submenuWidth: 200 },
    { id: 'labels', label: 'Labels', icon: 'tag', shortcut: 'P then L', submenu: pick.labels, submenuWidth: 200, submenuSearch: pick.labels.length > 6 },
    ...(pick.initiatives.length ? [{ id: 'more', label: 'More properties', icon: 'wsMoreProps', submenu: [{ id: 'initiative', label: 'Initiative', icon: 'initiatives', submenu: pick.initiatives, submenuWidth: 220 }] }] : []),
    { separator: true },
    { id: 'comment', label: 'New comment…', icon: 'wsCommentAdd', onSelect: () => navigate('/project/' + p.id + '?tab=activity&compose=comment') },
    { separator: true },
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: copyItems(p) },
    { id: 'move', label: 'Move', icon: 'wsMove', submenu: pick.teams.map(t => ({ ...t, label: 'To ' + t.label })), submenuWidth: 220 },
    { separator: true },
    { id: 'fav', label: p.starred ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: ALT + ' F', onSelect: () => toggleFavorite(p) },
    ...(available('following') && may('subscriptions') ? [{ id: 'sub', label: p.unsubscribed ? 'Subscribe' : 'Unsubscribe', icon: 'bell', onSelect: () => toggleSubscribed(p) }] : []),
    ...(available('reminders') ? [{ id: 'remind', label: 'Remind me', icon: 'wsAlarm', shortcut: '⇧ H', submenu: remindItems(p), submenuWidth: 184 }] : []),
    { separator: true },
    { id: 'del', label: 'Delete', icon: 'trash', onSelect: onDelete },
  ]
}

export function projectMoreMenu(p: Project, { onDelete, onActivity }: { onDelete: () => void; onActivity: () => void }): MenuItem[] {
  return [
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: copyItems(p) },
    { separator: true },
    { id: 'fav', label: p.starred ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: ALT + ' F', onSelect: () => toggleFavorite(p) },
    ...(available('following') && may('subscriptions') ? [{ id: 'sub', label: p.unsubscribed ? 'Subscribe' : 'Unsubscribe', icon: 'bell', onSelect: () => toggleSubscribed(p) }] : []),
    ...(available('reminders') ? [{ id: 'remind', label: 'Remind me', icon: 'wsAlarm', shortcut: '⇧ H', submenu: remindItems(p), submenuWidth: 184 }] : []),
    { separator: true },
    ...(hiddenPath('/settings/project-updates') ? [] : [{ id: 'schedule', label: 'Change update schedule…', icon: 'clock', onSelect: () => navigate('/settings/project-updates') }]),
    { id: 'activity', label: 'Show updates and activity', icon: 'insights', onSelect: onActivity },
    { separator: true },
    { id: 'del', label: 'Delete', icon: 'trash', onSelect: onDelete },
  ]
}
