import { useState } from 'react'
import type { ComponentProps } from 'react'
import type { SidebarFolder, Team } from '../../../../shared/index.ts'
import { IconButton, Menu, usePopover, Dialog, Field, Input, FormDialog, openDialog, toast, Button, Icon, Toggle, Checkbox, Text, copyText } from '../../design-system/index.ts'
import { useStore, update, uid, getState, patch } from '../../lib/store.ts'
import { navigate } from '../../lib/router.ts'
import { pageLink } from '../../lib/pageLink.ts'
import { teamRights } from '../../lib/teamState.ts'
import { openNewTeam, setMembership } from './Teams.tsx'
import { rememberFolder } from './restoreFolder.ts'
import { sidebarItems } from '../../shell/sidebarItems.ts'

export { SIDEBAR_ITEMS } from '../../shell/sidebarItems.ts'

type Popover = ReturnType<typeof usePopover>

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

const named = (item: { label: string; section?: string }) => item.section ? `${item.label} (${item.section})` : item.label

function AddFolder({ close }: { close: () => void }) {
  const [name, setName] = useState('')
  const [items, setItems] = useState<string[]>([])
  const taken = useStore(s => s.sidebar)
  const used = new Set(taken.folders.flatMap(f => f.items))
  const free = sidebarItems(useStore(s => s.settings.features)).filter(i => !used.has(i.key) && !taken.hidden.includes(i.key))
  const ok = name.trim() && items.length
  const flip = (key: string) => setItems(xs => xs.includes(key) ? xs.filter(k => k !== key) : [...xs, key])
  const create = () => {
    if (!ok) return
    update(s => ({ sidebar: { ...s.sidebar, folders: [...s.sidebar.folders, { id: uid('folder'), name: name.trim(), items }] } }))
    close()
    toast(`Folder “${name.trim()}” added`)
  }
  return (
    <FormDialog title="Add folder" onClose={close} width={440} top={180} submitLabel="Add folder" disabled={!ok} onSubmit={create}>
      <Field label="Folder name" required>
        <Input id="folder-name" autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="For example, Planning" />
      </Field>
      <div role="group" aria-label="Move to folder">
        <div className="olabel">Move to folder</div>
        {free.length === 0 && <div className="ohint">Every sidebar item is already in a folder.</div>}
        {free.map(i => (
          <label key={i.key} className="oteamopt" style={{ height: 32 }}>
            <Checkbox checked={items.includes(i.key)} onChange={() => flip(i.key)} label={named(i)} />
            <Icon name={i.icon} /><Text tone="inherit" truncate title={named(i)}>{named(i)}</Text>
          </label>
        ))}
      </div>
    </FormDialog>
  )
}

function Customize({ close }: { close: () => void }) {
  const sidebar = useStore(s => s.sidebar)
  const available = sidebarItems(useStore(s => s.settings.features))
  const toggle = (key: string) => update(s => {
    const hidden = s.sidebar.hidden.includes(key) ? s.sidebar.hidden.filter(k => k !== key) : [...s.sidebar.hidden, key]
    return { sidebar: { ...s.sidebar, hidden } }
  })
  const removeFolder = (folder: SidebarFolder) => {
    const before = sidebar.folders
    update(s => ({ sidebar: { ...s.sidebar, folders: s.sidebar.folders.filter(f => f.id !== folder.id) } }))
    const undo = rememberFolder('sidebar', before, folder)
    toast(`Folder “${folder.name}” removed`, {
      onShow: undo.onShow,
      action: 'Undo', duration: 6000,
      onAction: () => {
        const state = getState()
        const current = state.sidebar
        const folders = undo.restore(current.folders)
        if (folders !== current.folders) update({ sidebar: { ...current, folders } })
      },
    })
  }
  return (
    <Dialog onClose={close} width={440} top={150} title="Customize sidebar" footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <div className="dialog-body" style={{ paddingTop: 8 }}>
        {available.map(i => (
          <div key={i.key} style={{ display: 'flex', alignItems: 'center', gap: 10, height: 36, fontSize: 13, color: 'var(--heading)' }}>
            <Icon name={i.icon} /><Text tone="inherit" truncate title={named(i)} style={{ flex: 1 }}>{named(i)}</Text>
            <Toggle checked={!sidebar.hidden.includes(i.key)} onChange={() => toggle(i.key)} label={`Show ${named(i)}`} />
          </div>
        ))}
        {sidebar.folders.length > 0 && <div className="olabel" style={{ marginTop: 16 }}>Folders</div>}
        {sidebar.folders.map(f => (
          <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 10, height: 36, fontSize: 13, color: 'var(--heading)' }}>
            <Icon name="docRow" /><Text tone="inherit" truncate title={f.name} style={{ flex: 1 }}>{f.name}</Text>
            <IconButton icon="trash" size="sm" label={`Remove ${f.name}`} onClick={() => removeFolder(f)} />
          </div>
        ))}
        <div style={{ marginTop: 12 }}>
          <Button size="sm" icon="plus" onClick={() => openDialog(c => <AddFolder close={c} />)}>Add folder</Button>
        </div>
      </div>
    </Dialog>
  )
}

export const openCustomize = () => openDialog(c => <Customize close={c} />)
export const openAddFolder = () => openDialog(c => <AddFolder close={c} />)

export function homeMenu(p: Popover) {
  return (
    <Menu anchor={p.anchor} onClose={p.close} items={[
      { id: 'folder', label: 'Add folder', iconNode: <Icon name="folder" />, onSelect: openAddFolder },
      { separator: true },
      { id: 'customize', label: 'Customize sidebar…', iconNode: <Icon name="customize" />, onSelect: openCustomize },
      { id: 'settings', label: 'Settings', iconNode: <Icon name="railSettings" />, onSelect: () => navigate('/settings') },
    ]} />
  )
}

function MoreMenu({ p }: { p: Popover }) {
  const hidden = useStore(s => s.sidebar.hidden)
  const shown = sidebarItems(useStore(s => s.settings.features)).filter(i => hidden.includes(i.key))
  return (
    <Menu anchor={p.anchor} onClose={p.close} items={[
      ...shown.map(i => ({ id: i.key, label: named(i), icon: i.icon, onSelect: () => navigate(i.to) })),
      { id: 'members', label: 'Members', icon: 'members', onSelect: () => navigate('/members') },
      { id: 'teams', label: 'Teams', icon: 'teams', onSelect: () => navigate('/teams') },
    ]} />
  )
}

export const moreMenu = (p: Popover) => <MoreMenu p={p} />

function TeamMenu({ p }: { p: Popover }) {
  const other = useStore(s => s.teams).filter(t => t.members && t.joined && !t.pinned && !t.archived)
  return <Menu anchor={p.anchor} onClose={p.close} align="end" width={224} items={[
    { id: 'create', label: 'Create team', icon: 'plus', onSelect: openNewTeam },
    { id: 'all', label: 'Browse teams', icon: 'teams', onSelect: () => navigate('/teams') },
    ...(other.length ? [{ separator: true }, { header: 'Other teams' }] : []),
    ...other.map(t => ({ id: 'team-' + t.id, label: t.name, icon: t.icon, onSelect: () => navigate('/team/' + t.id) })),
  ]} />
}

export const teamMenu = (p: Popover) => <TeamMenu p={p} />

export function toggleTeamFavorite(team: Pick<Team, 'id' | 'name'>) {
  const on = getState().favorites.some(f => f.kind === 'team' && f.id === team.id)
  update(s => ({ favorites: on ? s.favorites.filter(f => !(f.kind === 'team' && f.id === team.id)) : [...s.favorites, { kind: 'team', id: team.id }] }))
  toast(on ? `${team.name} removed from favorites` : `${team.name} added to favorites`)
}

export function teamItems(team: Team): MenuItem[] {
  const state = getState()
  const me = state.people.find(p => p.id === state.session.me)
  const rights = teamRights(team, state.session.me, state.workspace.role)
  const favorite = state.favorites.some(f => f.kind === 'team' && f.id === team.id)
  const copy = (text: string, what: string) => copyText(text).then(ok => toast(ok ? what + ' copied' : 'Couldn’t copy ' + what.toLowerCase()))
  return [
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
      { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copy(pageLink('/team/' + team.id), 'Link') },
      { id: 'key', label: 'Copy team key', icon: 'copy', onSelect: () => copy(team.key, 'Team key') },
    ] },
    { separator: true },
    { id: 'favorite', label: favorite ? 'Remove from favorites' : 'Favorite', icon: 'star', shortcut: '⌥ F', onSelect: () => toggleTeamFavorite(team) },
    { separator: true },
    { id: 'settings', label: 'Team settings', iconNode: <Icon name="gear" size={14} />, onSelect: () => navigate(state.workspaceInvites !== undefined && (state.workspace.isShared || state.people.length > 1 || state.workspaceInvites) ? '/settings/teams/' + team.id : '/settings/teams') },
    { id: 'hide', label: 'Hide from sidebar', iconNode: <Icon name="sidebar" />, onSelect: () => { patch('teams', team.id, { pinned: false }); toast(`${team.name} hidden. Add it back from the + next to Your teams.`) } },
    ...rights.membership(state.session.me) ? [
      { separator: true },
      { id: 'leave', label: 'Leave team', iconNode: <Icon name="leave" size={14} />, disabled: !me, onSelect: () => setMembership(team, me!, false) },
    ] : rights.leaveReason && state.workspace.isShared ? [{ separator: true }, { header: rights.leaveReason }] : [],
  ]
}
