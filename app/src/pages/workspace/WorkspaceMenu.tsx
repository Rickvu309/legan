import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { AppState } from '../../lib/store.ts'
import { Input, Button, Field, Icon, Menu, PrefixInput, Stack, Text, WorkspaceAvatar, openDialog, toast, type usePopover } from '../../design-system/index.ts'
import { chooseAddress, productOf } from '../../lib/places/places.ts'
import { shownHost } from '../../lib/mode.ts'
import { slugFromName, slugShaped, workspaceAddress } from '../../lib/address.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { actions } from '../../shell/actions.ts'
import { available, officeOpen, productShown } from '../../lib/available.ts'
import { useNavigationLabel } from '../../lib/presentation.ts'
import { changeWorkspace, getState, update, useStore } from '../../lib/store.ts'
import { remote, saveWorkspace, signOut } from '../../lib/remote/index.ts'
import { MetaGap } from './common.tsx'
import { flushOpenEdits } from './documents/index.ts'
import { WsDialog } from './kit/WsDialog.tsx'

type Popover = ReturnType<typeof usePopover>

const toProducts = () => chooseAddress(getState().workspace.slug)

export function switchProduct() {
  const address = toProducts()
  if (address) location.assign(address)
}

const shown = () => productShown(getState(), getRoute().path)

const picksTheme = () => inFactory() || (!officeOpen(getState()) && shown()?.key === 'factory')

const inFactory = () => !!actions.finding?.(getState(), getRoute().path)?.project

function finishEdits() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  flushOpenEdits(getState().documents.map(d => d.id))
}

function openWorkspace(slug: string) {
  finishEdits()
  location.assign(workspaceAddress(slug))
}

export function switchWorkspace(targetId: string) {
  if (remote()) {
    const target = getState().workspaces.find(w => w.id === targetId)
    if (target?.slug && !target.current) openWorkspace(target.slug)
    return
  }
  const home = productOf(getRoute().path)?.home || '/workspace'
  const target = changeWorkspace(targetId)
  if (!target) return
  requestAnimationFrame(() => toast(`Switched to ${target.name}`))
  navigate(home)
}

function useWorkspaces() {
  const workspaces = useStore(s => s.workspaces)
  const local = useStore(s => s.session.workspace)
  const cur = workspaces.find(w => w.current)?.id ?? local
  const workspace = useStore(s => s.workspace)
  const rows = workspaces.map(w => w.id === cur ? { ...w, name: workspace.name, slug: workspace.slug, initials: workspace.initials, color: workspace.color } : w)
  const names = new Map<string, number>()
  for (const w of rows) names.set(w.name, (names.get(w.name) ?? 0) + 1)
  const list = rows.map(w => {
    const address = w.role && w.slug && names.get(w.name)! > 1 ? workspaceAddress(w.slug) : ''
    return { ...w, address, search: address ? w.name + ' ' + address : w.name }
  })
  return { cur, list }
}

function SwitchDialog({ close }: { close: () => void }) {
  const { cur, list: workspaces } = useWorkspaces()
  const snapshots = useStore(s => s.workspaceSnapshots)
  const people = useStore(s => s.people)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(cur)
  const note = (w: typeof workspaces[number]) => {
    if (w.role) return <>{w.role}{w.address && <><MetaGap />{w.address}</>}</>
    const count = w.id === cur ? people.length : snapshots[w.id]?.people.length ?? 1
    return <>{w.id === cur && <>Current workspace<MetaGap /></>}{count === 1 ? 'Only you' : count + ' people'}</>
  }
  const list = workspaces.filter(w => w.search.toLowerCase().includes(q.trim().toLowerCase()))
  const selected = list.some(w => w.id === sel) ? sel : list[0]?.id
  const listId = useId()
  const optionId = (id: string) => listId + '-' + id
  const field = useRef<HTMLInputElement>(null)
  const active = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }) }, [selected])
  const canOpen = !!selected && selected !== cur
  const open = (id: string) => { close(); switchWorkspace(id) }
  return (
    <WsDialog title="Switch workspace" onClose={close} width={500} top={240}>
      <div className="ws-sw">
        <label className="ws-sw-search">
          <Icon name="search16" />
          <Input bare autoFocus ref={field} placeholder="Find a workspace" value={q} onChange={e => setQ(e.target.value)}
            role="combobox" aria-label="Find a workspace" aria-autocomplete="list" aria-expanded={true}
            aria-controls={listId} aria-activedescendant={selected ? optionId(selected) : undefined}
            onKeyDown={e => {
              if (e.key === 'Enter' && canOpen) {
                e.preventDefault()
                open(selected)
              } else if (list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                const index = list.findIndex(w => w.id === selected)
                const step = e.key === 'ArrowDown' ? 1 : -1
                setSel(list[(index + step + list.length) % list.length]!.id)
              }
            }} />
        </label>
        <div className="ws-sw-list" id={listId} role="listbox" aria-label="Workspaces">
          {list.map(w => (
            <button key={w.id} id={optionId(w.id)} ref={selected === w.id ? active : null} role="option" tabIndex={-1}
              aria-current={w.id === cur || undefined} aria-selected={selected === w.id} className={'ws-sw-row' + (selected === w.id ? ' selected' : '')}
              onMouseDown={e => e.preventDefault()} onClick={() => { setSel(w.id); field.current?.focus({ preventScroll: true }) }}
              onDoubleClick={() => w.id !== cur && open(w.id)}>
              <WorkspaceAvatar size={32} label={w.initials} color={w.color} />
              <span className="wx-t"><Text as="b" truncate>{w.name}</Text><Text as="small" truncate>{note(w)}</Text></span>
              {w.id === cur && <Icon name="checkSel" />}
            </button>
          ))}
          {!list.length && <div className="ws-nomatch">No workspace found.</div>}
        </div>
      </div>
      <div className="ws-dfoot wx-tall">
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind={canOpen ? 'primary' : 'secondary'} disabled={!canOpen} onClick={() => open(selected!)}>Open workspace</Button>
      </div>
    </WsDialog>
  )
}
export const canSwitchWorkspace = (s: AppState) => s.workspaces.length > 1
export function openSwitchWorkspace() {
  if (canSwitchWorkspace(getState())) openDialog(close => <SwitchDialog close={close} />)
}

export function logOut() {
  if (remote()) {
    finishEdits()
    void signOut()
    return
  }
  update(s => ({ session: { ...s.session, signedIn: false } }))
  navigate('/login')
}

function CreateDialog({ close }: { close: () => void }) {
  const email = useStore(s => s.session.email)
  const [name, setName] = useState('')
  const [address, setAddress] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [nameError, setNameError] = useState('')
  const [slugError, setSlugError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const slug = address ?? (name.trim() ? slugFromName(name, email) : '')
  const submit = async () => {
    if (busy || !name.trim()) return
    if (!slugShaped(slug)) {
      setSlugError('Use 3 to 32 lowercase letters, numbers or hyphens, starting and ending with a letter or number.')
      field.current?.focus()
      return
    }
    setBusy(true)
    setNameError('')
    setSlugError('')
    const result = await saveWorkspace({ create: true, name: name.trim(), slug })
    if (result.ok) {
      close()
      openWorkspace(result.workspace.slug)
      return
    }
    setBusy(false)
    if (result.code.startsWith('slug_')) {
      setSlugError(result.message || 'Choose another address.')
      if (result.suggestion) setAddress(result.suggestion)
      field.current?.focus()
    } else setNameError(result.message || 'Couldn’t create the workspace. Try again.')
  }
  return (
    <WsDialog title="Create workspace" onClose={() => { if (!busy) close() }} width={460}>
      <form onKeyDown={e => { if (e.key === 'Enter' && e.repeat) e.preventDefault() }} onSubmit={e => { e.preventDefault(); void submit() }}>
        <Stack padding={6} gap={3}>
          <Field label="Workspace name" error={nameError}>
            <Input autoFocus autoComplete="organization" maxLength={64} readOnly={busy} value={name} onChange={e => { setName(e.target.value); setNameError(''); setSlugError('') }} />
          </Field>
          <Field label="Workspace address" error={slugError} description="3 to 32 lowercase letters, numbers or hyphens.">
            <PrefixInput ref={field} prefix={shownHost() + '/'} maxLength={32} readOnly={busy} autoComplete="off" autoCapitalize="off" spellCheck={false}
              value={slug} onChange={value => { setAddress(value.toLowerCase().replace(/\s+/g, '-')); setSlugError('') }} />
          </Field>
        </Stack>
        <div className="ws-dfoot">
          <Button kind="ghost" type="button" disabled={busy} onClick={close}>Cancel</Button>
          <Button kind="primary" type="submit" loading={busy} disabled={!name.trim()}>Create workspace</Button>
        </div>
      </form>
    </WsDialog>
  )
}

function WorkspaceMenu({ popover }: { popover: Popover }) {
  const label = useNavigationLabel()
  const { cur, list } = useWorkspaces()
  const invites = useStore(s => available('invites', s))
  const theme = useStore(s => s.settings.preferences.theme)
  const setTheme = (theme: AppState['settings']['preferences']['theme']) => update(s => ({ settings: { ...s.settings, preferences: { ...s.settings.preferences, theme } } }))
  const items = [
    ...(toProducts() ? [{ id: 'products', label: 'Switch product', trail: <Text size="xs" tone="muted">{shown()?.name}</Text>, shortcut: 'O then A', onSelect: switchProduct }, { separator: true }] : []),
    ...(picksTheme() ? [{ id: 'theme', label: 'Theme', submenuWidth: 160, submenu: (['System', 'Light', 'Dark'] as const).map(one => ({ id: one, label: one, radio: true, checked: theme === one, onSelect: () => setTheme(one) })) }] : []),
    { id: 'pref', label: 'Preferences…', ...(!inFactory() && { shortcut: 'G then S' }), onSelect: () => navigate('/settings/preferences') },
    { separator: true },
    { id: 'ws', label: 'Workspace settings', shortcut: 'G then K', onSelect: () => navigate('/settings/workspace') },
    { id: 'members', label: invites ? 'Invite and manage members' : 'Members', onSelect: () => navigate('/members') },
    { separator: true },
    ...(list.length > 1 ? [{
      id: 'switch', label: 'Switch workspace', shortcut: 'O then W', submenuWidth: list.some(w => w.role) ? 300 : 220,
      submenu: [
        ...list.map(w => ({
          id: w.id, searchText: w.search, ariaLabel: w.role ? w.search + ' ' + w.role : undefined,
          label: w.address ? <Stack as="span" gap={0}><Text truncate>{w.name}</Text><Text size="xs" tone="muted" truncate>{w.address}</Text></Stack> : w.name,
          iconNode: <WorkspaceAvatar size={16} label={w.initials} color={w.color} />,
          trail: w.role, checked: w.id === cur, radio: true, onSelect: () => { if (w.id !== cur) switchWorkspace(w.id) },
        })),
        { separator: true },
        { id: 'find', label: label('Find a workspace…'), onSelect: openSwitchWorkspace },
      ],
    }] : []),
    ...(list.some(w => w.current) && !list.some(w => w.own) ? [{
      id: 'create', label: 'Create workspace', onSelect: () => openDialog(close => <CreateDialog close={close} />),
    }] : []),
    { id: 'out', label: 'Log out', shortcut: '⌥ ⇧ Q', onSelect: logOut },
  ]
  return <Menu anchor={popover.anchor} onClose={popover.close} width={200} className="ws-menu" items={items.map(item => item.label ? { ...item, label: label(item.label) } : item)} />
}
export const workspaceMenu = (popover: Popover) => <WorkspaceMenu popover={popover} />
