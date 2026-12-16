import { Icon, IconButton, Menu, registerIcons } from '../../../design-system'
import { patch, update, useStore } from '../../../lib/store.js'
import { dateGroup, dates, recentlyEdited } from './documentDates.js'
import { canEditDocument, canLinkFromHome, documentRole, documentTeam } from './documentState.js'

registerIcons({
  pinnedDocument: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><rect x="2.5" y="1.5" width="9" height="11" rx="1.5"/><path d="M5.2 4h.5M5.2 7h3.6M5.2 9.5h3.6"/></svg>',
})

// Linear's empty pins card: a dashed outline, a title, one line and the actions for this place.
export function PinWell({ text, onDismiss, className = '', children }) {
  return (
    <div className={'ws-pin-well ' + className}>
      <svg className="ws-pin-edge" aria-hidden="true"><rect width="100%" height="100%" rx="20" /></svg>
      {onDismiss && <IconButton className="ws-pin-dismiss" icon="close" label="Dismiss" onClick={onDismiss} />}
      <Icon name="pinnedDocument" />
      <h2>Pinned documents</h2>
      <p>{text}</p>
      <div className="ws-pin-actions">{children}</div>
    </div>
  )
}

export function toggleDocumentPin(id) {
  patch('documents', id, doc => ({ pinned: !doc.pinned }))
}

export function toggleHomePin(id) {
  update(({ pins, documents, session }) => {
    if (pins.includes(id)) return { pins: pins.filter(pin => pin !== id) }
    const doc = documents.find(d => d.id === id)
    if (doc && canLinkFromHome(doc) && canEditDocument(doc, session.me)) return { pins: [...pins, id] }
    return {}
  })
}

export function toggleTeamPin(id, teamId) {
  update(({ documents, projects, session }) => ({
    documents: documents.map(doc => {
      if (doc.id !== id || documentTeam(doc, projects) !== teamId || !canLinkFromHome(doc) || !documentRole(doc, session.me)) return doc
      return { ...doc, pinnedToTeam: doc.pinnedToTeam === teamId ? null : teamId }
    }),
  }))
}

export function DocumentPinPicker({ anchor, onClose, home = false, team, candidates, align = 'start' }) {
  const documents = useStore(s => s.documents)
  const me = useStore(s => s.session.me)
  const pins = useStore(s => s.pins)
  const toggle = team
    ? id => toggleTeamPin(id, team.id)
    : home ? toggleHomePin : toggleDocumentPin
  // Existing Home pins must be removable even after access changes.
  const available = candidates ?? documents.filter(doc => home
    ? canLinkFromHome(doc) && (pins.includes(doc.id) || canEditDocument(doc, me))
    : documentRole(doc, me))
  const option = doc => ({
    id: doc.id, label: doc.title, icon: 'docRow',
    checked: team ? doc.pinnedToTeam === team.id : home ? pins.includes(doc.id) : !!doc.pinned,
    keepOpen: true, onSelect: () => toggle(doc.id),
  })
  const sorted = home ? recentlyEdited(available) : available
  const items = home && sorted.length > 3 ? dates.flatMap(header => {
    const rows = sorted.filter(doc => dateGroup(doc) === header)
    return rows.length ? [{ header }, ...rows.map(option)] : []
  }) : sorted.map(option)
  return (
    <Menu anchor={anchor} onClose={onClose} className="ws-pin-picker" width={home ? 264 : 236}
      label={team ? team.name + ' pins' : home ? 'Workspace pins' : 'Pinned documents'} align={align}
      search autoHighlight={false} placeholder="Search documents…" items={items} />
  )
}
