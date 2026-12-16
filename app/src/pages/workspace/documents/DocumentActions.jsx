import { useState } from 'react'
import { Button, Dialog, Input, Menu, copyWithToast, openDialog, toast, useHotkey } from '../../../design-system'
import { getState, patch, useStore } from '../../../lib/store.js'
import { TODAY_SHORT, docUrl } from '../common.jsx'
import { deleteDocument, openShareDialog } from './Doc.jsx'
import { toggleDocumentPin, toggleHomePin, toggleTeamPin } from './DocumentPins.jsx'
import { canEditDocument, canLinkFromHome } from './documentState.js'

function RenameDialog({ doc, close }) {
  const [title, setTitle] = useState(doc.title)
  const save = () => {
    if (!title.trim()) return
    patch('documents', doc.id, { title: title.trim(), updated: TODAY_SHORT, touched: Date.now() })
    toast('Document renamed')
    close()
  }
  return (
    <Dialog title="Rename document" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!title.trim()} onClick={save}>Save</Button></>}>
      <div className="dialog-body"><Input autoFocus value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} aria-label="Document title" /></div>
    </Dialog>
  )
}

// Right-click menu for a document, the same on pinned cards and table rows (Linear's order)
function docMenuItems(doc, pins, team) {
  const url = docUrl(doc.id)
  const editable = canEditDocument(doc, getState().session.me)
  const teamPin = team && doc.pinnedToTeam === team.id
  const pin = doc.pinned ? 'Unpin' : 'Pin'
  return [
    ...(team ? [{ id: 'pin-team', label: (teamPin ? 'Remove from ' : 'Pin to ') + team.name + ' home',
      icon: 'pin', onSelect: () => toggleTeamPin(doc.id, team.id) }] : []),
    { id: 'pin', label: team ? (doc.pinned ? 'Unpin from Documents' : 'Pin to Documents') : pin, icon: 'pin', onSelect: () => toggleDocumentPin(doc.id) },
    { separator: true },
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: () => openDialog(close => <RenameDialog doc={doc} close={close} />) },
    { id: 'share', label: 'Share…', icon: 'user', onSelect: () => openShareDialog(doc.id) },
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
      { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(url, 'Link copied') },
      { id: 'title', label: 'Copy title', onSelect: () => copyWithToast(doc.title, 'Title copied') },
    ] },
    { separator: true },
    { id: 'add', label: 'Add to', icon: 'plus', submenu: [
      { id: 'home', label: pins.includes(doc.id) ? 'Remove from workspace home' : 'Workspace home', onSelect: () => toggleHomePin(doc.id) },
    ], submenuWidth: 220 },
    { id: 'fav', label: doc.starred ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: '⌥ F', onSelect: () => { patch('documents', doc.id, { starred: !doc.starred }); toast(doc.starred ? 'Removed from favorites' : 'Added to favorites') } },
    { id: 'sub', label: doc.unsubscribed ? 'Subscribe' : 'Unsubscribe', icon: 'bell', shortcut: '⇧ S', onSelect: () => { patch('documents', doc.id, { unsubscribed: !doc.unsubscribed }); toast(doc.unsubscribed ? 'Subscribed' : 'Unsubscribed') } },
    { id: 'remind', label: 'Remind me', icon: 'clock', shortcut: '⇧ H', submenu: reminderItems(doc) },
    { separator: true },
    { id: 'del', label: 'Delete', icon: 'trash', danger: true, onSelect: () => deleteDocument(doc.id) },
  ].filter(item => (item.id !== 'add' || canLinkFromHome(doc) || pins.includes(doc.id)) &&
    (editable || !['rename', 'share', 'del', 'add'].includes(item.id)))
}

function reminderItems(doc) {
  const set = reminder => {
    patch('documents', doc.id, { reminder })
    toast(reminder ? 'Reminder set for ' + reminder.toLowerCase() : 'Reminder removed')
  }
  return [
    ...['Later today', 'Tomorrow', 'Next week'].map(label => ({
      id: label, label, checked: label === doc.reminder, onSelect: () => set(label),
    })),
    ...(doc.reminder ? [{ separator: true }, { id: 'remove', label: 'Remove reminder', onSelect: () => set(null) }] : []),
  ]
}

// Personal lists, workspace tables and team tables offer the same actions.
// Only the collection knows which document is focused, hovered or selected.
export function useDocumentActions(target, team) {
  const pins = useStore(s => s.pins)
  const [picker, setPicker] = useState(null)
  const itemsFor = doc => docMenuItems(doc, pins, team)
  const run = id => {
    const { doc, anchor } = target()
    if (!doc) return
    const item = itemsFor(doc).find(action => action.id === id)
    if (item?.submenu) setPicker({ anchor, items: item.submenu })
    else item?.onSelect?.()
  }
  useHotkey('shift+r', () => run('rename'))
  useHotkey('alt+f', () => run('fav'))
  useHotkey('shift+s', () => run('sub'))
  useHotkey('shift+h', () => run('remind'))
  return {
    itemsFor,
    reminder: picker && <Menu anchor={picker.anchor} onClose={() => setPicker(null)}
      label="Remind me" width={184} items={picker.items} />,
  }
}
