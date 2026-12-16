import { useState } from 'react'
import { Input, Button, Icon, Menu, openDialog, toast } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useNavigationLabel } from '../../lib/presentation.js'
import { changeWorkspace, update, useStore } from '../../lib/store.js'
import { MetaGap, WsDialog } from './common.jsx'

/* ---------- workspace switching ---------- */

export function switchWorkspace(targetId) {
  const target = changeWorkspace(targetId)
  if (!target) return
  requestAnimationFrame(() => toast(`Switched to ${target.name}`))
  navigate('/workspace')
}

function SwitchDialog({ close }) {
  const workspaces = useStore(s => s.workspaces)
  const cur = useStore(s => s.session.workspace)
  const workspace = useStore(s => s.workspace)
  const snapshots = useStore(s => s.workspaceSnapshots)
  const people = useStore(s => s.people)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(cur)
  const note = w => {
    const count = w.id === cur ? people.length : snapshots[w.id]?.people.length ?? 1
    return <>{w.id === cur && <>Current workspace<MetaGap /></>}{count === 1 ? 'Only you' : count + ' people'}</>
  }
  const list = workspaces.map(w => w.id === cur ? workspace : w).filter(w => w.name.toLowerCase().includes(q.trim().toLowerCase()))
  const selected = list.some(w => w.id === sel) ? sel : list[0]?.id
  const canOpen = !!selected && selected !== cur
  const open = id => { close(); switchWorkspace(id) }
  return (
    <WsDialog title="Switch workspace" onClose={close} width={500} top={240}>
      <div className="ws-sw" onKeyDown={e => {
        if (e.key === 'Enter' && canOpen) {
          e.preventDefault()
          open(selected)
        } else if (list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault()
          const index = list.findIndex(w => w.id === selected)
          const step = e.key === 'ArrowDown' ? 1 : -1
          setSel(list[(index + step + list.length) % list.length].id)
        }
      }}>
        <label className="ws-sw-search"><Icon name="search16" /><Input bare autoFocus placeholder="Find a workspace" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a workspace" /></label>
        <div className="ws-sw-list" role="listbox" aria-label="Workspaces">
          {list.map(w => (
            <button key={w.id} role="option" aria-selected={selected === w.id} className={'ws-sw-row' + (selected === w.id ? ' selected' : '')} onFocus={() => setSel(w.id)} onClick={() => setSel(w.id)} onDoubleClick={() => w.id !== cur && open(w.id)}>
              <span className="ws-sw-av">{w.initials}</span>
              <span className="wx-t"><b>{w.name}</b><small>{note(w)}</small></span>
              {w.id === cur && <Icon name="checkSel" />}
            </button>
          ))}
          {!list.length && <div className="ws-nomatch">No workspace found.</div>}
        </div>
      </div>
      <div className="ws-dfoot wx-tall">
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind={canOpen ? 'primary' : 'secondary'} disabled={!canOpen} onClick={() => open(selected)}>Open workspace</Button>
      </div>
    </WsDialog>
  )
}
export const openSwitchWorkspace = () => openDialog(close => <SwitchDialog close={close} />)

function WorkspaceMenu({ popover }) {
  const label = useNavigationLabel()
  const ws = useStore(s => s.workspace)
  const me = useStore(s => s.people.find(p => p.id === s.session.me))
  const keys = t => <span className="ws-keys">{t}</span>
  const logOut = () => { update(s => ({ session: { ...s.session, signedIn: false } })); navigate('/login') }
  const items = [
    {
      header: (
        <div className="ws-menu-head">
          <span className="ws-menu-av">{ws.initials}</span>
          <div><b>{ws.name}</b><small>{me?.email}<MetaGap />{me?.role || 'Admin'}</small></div>
        </div>
      ),
    },
    { id: 'pref', label: 'Preferences', trail: keys('G then S'), onSelect: () => navigate('/settings/preferences') },
    { id: 'ws', label: 'Workspace settings', trail: keys('G then K'), onSelect: () => navigate('/settings/workspace') },
    { id: 'members', label: 'Invite and manage members', onSelect: () => navigate('/settings/members') },
    { separator: true },
    { id: 'switch', label: 'Switch workspace', trail: keys('O then W'), onSelect: openSwitchWorkspace },
    { id: 'out', label: 'Log out', onSelect: logOut },
  ]
  return <Menu anchor={popover.anchor} onClose={popover.close} items={items.map(item => item.label ? { ...item, label: label(item.label) } : item)} width={248} className="ws-menu" />
}
export const workspaceMenu = popover => <WorkspaceMenu popover={popover} />
