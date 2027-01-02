import type { CSSProperties, ReactNode } from 'react'
import { ShortcutSheet, CommandMenu, openDialog, Avatar, Button, EmptyState, Panel, Crumbs, Icon, typesByTouch } from '../../design-system/index.ts'
import { openContact } from '../../shell/HelpMenu.tsx'
import { favoriteEntries } from '../../shell/Shell.tsx'
import { chooseAddress } from '../../lib/places/places.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { actions } from '../../shell/actions.ts'
import { getState, useStore } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { documentRole } from '../workspace/documents/documentState.ts'
import { openDocs } from '../../lib/docs/docs.ts'
import { available, hiddenPath, officeOpen } from '../../lib/available.ts'

type When = (s: AppState) => boolean

type ShortcutRow = [label: string, keys: string, when?: When]

type ShortcutGroup = { title: string; when?: When; items: ShortcutRow[] }

type PickerEntry = { to: string; label: string; icon?: string; iconNode?: ReactNode }

type Picker = [title: string, list: (s: AppState) => PickerEntry[]]

type TeamStyle = CSSProperties & { '--team': string }

const teamStyle = (color: string | undefined): TeamStyle | undefined => color ? { '--team': color } : undefined

const at = (to: string) => () => !hiddenPath(to)

const GROUPS: ShortcutGroup[] = [
  { title: 'General', items: [
    ['Open command menu', '⌘ K'], ['Open search', '/'], ['Open help menu', '?'], ['View keyboard shortcuts', '⌘ /'],
    ['Back', 'Esc'], ['Switch workspace', 'O then W', s => s.workspaces.length > 1], ['Switch product', 'O then A', s => !!chooseAddress(s.workspace.slug)], ['Log out', '⌥ ⇧ Q'],
    ['Open favorite', 'O then F'], ['Open team', 'O then T'], ['Open project', 'O then P'],
    ['Open document', 'O then D'], ['Open view', 'O then V'], ['Open person', 'O then U'],
  ] },
  { title: 'Navigation', items: [
    ['Toggle left sidebar', '['], ['Go to rail item', '1-4'], ['Go to team in sidebar', '⌘ ⇧ 1-9'], ['Go to inbox', 'G then I'], ['Go to Work', 'G then W'],
    ['Go to reviews', 'G then R', at('/reviews')], ['Go to issues', 'G then M'], ['Go to home', 'G then H'], ['Go to triage', 'G then T'],
    ['Go to active issues', 'G then A'], ['Go to backlog', 'G then B'], ['Go to all issues', 'G then E'],
    ['Go to projects', 'G then P'], ['Go to initiatives', 'G then N'], ['Go to views', 'G then U'], ['Go to Automations', 'G then L', at('/automations')],
    ['Go to preferences', 'G then S'], ['Go to workspace settings', 'G then K'],
  ] },
  { title: 'Issues', items: [
    ['New issue', 'C'], ['Change status', 'S'], ['Assign owner', 'A'],
    ['Set due date', '⇧ D'], ['Move to project', '⇧ P'], ['Filter', 'F'], ['Select row', 'X'],
    ['Select through first issue', '⇧ Home'], ['Select through last issue', '⇧ End'],
    ['Copy issue ID', '⌘ .'], ['Copy issue URL', '⌘ ⇧ ,'], ['Delete issue', '⌘ ⌫'],
  ] },
  { title: 'Projects', items: [['New project', 'N then P']] },
  { title: 'Documents', items: [['New document', 'N then D']] },
  { title: 'Work', when: s => s.settings.features?.work?.enabled !== false, items: [
    ['New chat, in Work', 'C'], ['Send a message to Legan', '↵', () => !typesByTouch()], ['Send a message to Legan', '⌘ ↵', typesByTouch], ['New line in a message', '⇧ ↵', () => !typesByTouch()], ['New line in a message', '↵', typesByTouch],
  ] },
  { title: 'Reviews', when: at('/reviews'), items: [
    ['Open review', '↵'], ['Edit draft', 'E'], ['Ask for changes', 'R'],
    ['Ask Legan', 'J'], ['Next review', '↓'], ['Previous review', '↑'],
  ] },
]

const WITHOUT_OFFICE = new Set(['Open command menu', 'Open help menu', 'View keyboard shortcuts', 'Back', 'Switch workspace', 'Switch product', 'Log out', 'Toggle left sidebar', 'Go to preferences', 'Go to workspace settings'])

const OTHER_PAGES = new Set(['Work', 'Reviews'])

function shortcutGroups(s: AppState) {
  const found = actions.finding?.(s, getRoute().path)
  const factory = found ? [{ title: 'Factory', items: found.shortcuts }] : []
  const taken = new Set(found?.project ? found.shortcuts.map(one => one.keys) : [])
  const groups = GROUPS.filter(group => !group.when || group.when(s)).map(({ title, items }) => ({
    title, items: items.filter(([label, keys, when]) => (!when || when(s)) && (officeOpen(s) || WITHOUT_OFFICE.has(label)) && (OTHER_PAGES.has(title) || !taken.has(keys))).map(([label, keys]) => ({ label, keys })),
  })).filter(group => group.items.length)
  return found?.project ? [...factory, ...groups] : [...groups, ...factory]
}

let closeShortcuts: (() => void) | null = null
export function showShortcuts() {
  if (closeShortcuts) { closeShortcuts(); return }
  openDialog(close => {
    closeShortcuts = () => { closeShortcuts = null; close() }
    return <ShortcutSheet open groups={shortcutGroups(getState())} footer={available('reviews') ? 'No shortcut sends mail. Choose Approve and send.' : undefined} onClose={closeShortcuts} />
  })
}

export function showHelp() {
  openDialog(close => (
    <CommandMenu open onClose={close} context="Help" placeholder="Help" emptyText="No results found" items={[
      { id: 'docs', label: 'Docs', iconNode: <Icon name="book" />, onSelect: () => openDocs() },
      ...available('supportInbox') ? [{ id: 'contact', label: 'Contact us…', iconNode: <Icon name="chat" />, onSelect: () => setTimeout(openContact, 0) }] : [],
      { id: 'shortcuts', label: 'Keyboard shortcuts', iconNode: <Icon name="keyboard" />, shortcut: '⌘ /', onSelect: () => setTimeout(showShortcuts, 0) },
    ]} />
  ))
}

const PICKERS: Record<string, Picker> = {
  f: ['Favorites', s => favoriteEntries(s).map(([path, icon, label, color]) => ({ to: '/' + path, label,
    iconNode: <Icon name={icon} className={color ? 'team-ico' : ''} style={teamStyle(color)} /> }))],
  t: ['Teams', s => s.teams.filter(t => t.joined && !t.archived).map(t => ({ to: '/team/' + t.id, label: t.name,
    iconNode: <Icon name={t.icon} className="team-ico" style={teamStyle(t.color)} /> }))],
  p: ['Projects', s => s.projects.map(p => ({ to: '/project/' + p.id, label: p.name, icon: 'project' }))],
  d: ['Documents', s => s.documents.filter(d => documentRole(d, s.session)).map(d => ({ to: '/document/' + d.id, label: d.title, icon: 'docRow' }))],
  v: ['Views', s => [...(s.savedViews || []), ...(s.orgViews || [])].map(v => ({ to: '/view/' + v.id, label: v.name, icon: 'views' }))],
  u: ['People', s => s.people.map(p => ({ to: '/person/' + p.id, label: p.name, iconNode: <Avatar person={p} size={16} /> }))],
}
export function openPicker(kind: string) {
  const [title, list] = PICKERS[kind]!
  openDialog(close => (
    <CommandMenu open onClose={close} context={title} placeholder={'Search ' + title.toLowerCase() + '…'} emptyText="No results found"
      items={list(getState()).map(({ to, ...item }) => ({ ...item, id: to, onSelect: () => navigate(to) }))} />
  ))
}

const issueRe = /^\/issue\/([A-Za-z]+)-(\d+)$/

export function NotFound({ path = '' }: { path?: string }) {
  const teams = useStore(s => s.teams)
  const m = issueRe.exec(path)
  const team = m && teams.find(t => t.key === m[1]!.toUpperCase())
  const ref = m ? `${m[1]!.toUpperCase()}-${m[2]}` : path.replace(/^\//, '') || 'this page'
  const workspace = useStore(s => s.workspace)
  const crumbs = m
    ? [{ label: team?.name || 'Issues', to: team ? '/team/' + team.id : '/issues' }, { label: ref }]
    : [{ label: 'Home', to: '/workspace' }, { label: ref }]
  return (
    <Panel title={<Crumbs items={crumbs} />}>
      <EmptyState title={m ? 'Issue not found' : 'Page not found'}
        action={<Button kind="primary" onClick={() => navigate('/search')}>Search {workspace.name}</Button>} />
    </Panel>
  )
}
