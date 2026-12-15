import { useState } from 'react'
import { Menu, Dialog, openDialog, toast, Button, Icon, Toggle, Checkbox } from '../../design-system'
import { useStore, update, uid } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { useAutoFocus } from './common.jsx'

export const SIDEBAR_ITEMS = [
  { key: 'documents', label: 'Documents', icon: 'documents', to: '/documents' },
  { key: 'home', label: 'Home', icon: 'home', to: '/workspace' },
  { key: 'initiatives', label: 'Initiatives', icon: 'initiatives', to: '/initiatives' },
  { key: 'projects', label: 'Projects', icon: 'projects', to: '/projects' },
  { key: 'views', label: 'Views', icon: 'views', to: '/views' },
  { key: 'automations', label: 'Automations', icon: 'automations', to: '/automations' },
]

function AddFolder({ close }) {
  const focus = useAutoFocus()
  const [name, setName] = useState('')
  const [items, setItems] = useState([])
  const taken = useStore(s => s.sidebar)
  const used = new Set(taken.folders.flatMap(f => f.items))
  const free = SIDEBAR_ITEMS.filter(i => !used.has(i.key) && !taken.hidden.includes(i.key))
  const ok = name.trim() && items.length
  const flip = key => setItems(xs => xs.includes(key) ? xs.filter(k => k !== key) : [...xs, key])
  const create = () => {
    if (!ok) return
    update(s => ({ sidebar: { ...s.sidebar, folders: [...s.sidebar.folders, { id: uid('folder'), name: name.trim(), items }] } }))
    close()
    toast(`Folder “${name.trim()}” added`)
  }
  return (
    <Dialog onClose={close} width={440} top={180} title="Add folder"
      footer={<>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={!ok} onClick={create}>Add folder</Button>
      </>}>
      <form className="dialog-body" style={{ paddingTop: 12 }} onSubmit={e => { e.preventDefault(); create() }}>
        <label className="olabel" htmlFor="folder-name">Folder name</label>
        <input id="folder-name" ref={focus} className="ofield" value={name} onChange={e => setName(e.target.value)} placeholder="For example, Planning" />
        <div className="olabel" style={{ marginTop: 20 }}>Move to folder</div>
        {free.length === 0 && <div className="ohint">Every sidebar item is already in a folder.</div>}
        {free.map(i => {
          const on = items.includes(i.key)
          return (
            <div key={i.key} className="oteamopt" style={{ height: 32 }} role="button" tabIndex={0}
              onClick={() => flip(i.key)}
              onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(i.key) } }}>
              <Checkbox checked={on} onChange={() => flip(i.key)} label={i.label} />
              <Icon name={i.icon} />{i.label}
            </div>
          )
        })}
      </form>
    </Dialog>
  )
}

function Customize({ close }) {
  const sidebar = useStore(s => s.sidebar)
  const toggle = key => update(s => {
    const hidden = s.sidebar.hidden.includes(key) ? s.sidebar.hidden.filter(k => k !== key) : [...s.sidebar.hidden, key]
    return { sidebar: { ...s.sidebar, hidden } }
  })
  const removeFolder = id => update(s => ({ sidebar: { ...s.sidebar, folders: s.sidebar.folders.filter(f => f.id !== id) } }))
  return (
    <Dialog onClose={close} width={440} top={150} title="Customize sidebar" footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <div className="dialog-body" style={{ paddingTop: 8 }}>
        {SIDEBAR_ITEMS.map(i => (
          <div key={i.key} style={{ display: 'flex', alignItems: 'center', gap: 10, height: 36, fontSize: 13, color: 'var(--heading)' }}>
            <Icon name={i.icon} /><span style={{ flex: 1 }}>{i.label}</span>
            <Toggle checked={!sidebar.hidden.includes(i.key)} onChange={() => toggle(i.key)} label={`Show ${i.label}`} />
          </div>
        ))}
        {sidebar.folders.length > 0 && <div className="olabel" style={{ marginTop: 16 }}>Folders</div>}
        {sidebar.folders.map(f => (
          <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 10, height: 36, fontSize: 13, color: 'var(--heading)' }}>
            <Icon name="docRow" /><span style={{ flex: 1 }}>{f.name}</span>
            <button className="icon-btn sm" aria-label={`Remove ${f.name}`} onClick={() => removeFolder(f.id)}><Icon name="trash" /></button>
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

export function homeMenu(p) {
  return (
    <Menu anchor={p.anchor} onClose={p.close} items={[
      { id: 'folder', label: 'Add folder', icon: 'docRow', onSelect: openAddFolder },
      { separator: true },
      { id: 'customize', label: 'Customize sidebar…', icon: 'orgSliders', onSelect: openCustomize },
    ]} />
  )
}

function MoreMenu({ p }) {
  const hidden = useStore(s => s.sidebar.hidden)
  const shown = SIDEBAR_ITEMS.filter(i => hidden.includes(i.key))
  return (
    <Menu anchor={p.anchor} onClose={p.close} items={[
      ...shown.map(i => ({ id: i.key, label: i.label, icon: i.icon, onSelect: () => navigate(i.to) })),
      { id: 'members', label: 'Members', icon: 'members', onSelect: () => navigate('/members') },
      { id: 'teams', label: 'Teams', icon: 'teams', onSelect: () => navigate('/teams') },
      { separator: true },
      { id: 'customize', label: 'Customize sidebar…', icon: 'orgSliders', onSelect: openCustomize },
    ]} />
  )
}

export const moreMenu = p => <MoreMenu p={p} />
