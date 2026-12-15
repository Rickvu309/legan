import { Menu } from '../../../design-system'
import { patch, update, useStore } from '../../../lib/store.js'
import { canEditDocument, documentRole } from './documentState.js'

export function toggleDocumentPin(id) {
  patch('documents', id, doc => ({ pinned: !doc.pinned }))
}

export function toggleHomePin(id) {
  update(({ pins }) => ({ pins: pins.includes(id) ? pins.filter(pin => pin !== id) : [...pins, id] }))
}

export function DocumentPinPicker({ anchor, onClose, home = false }) {
  const documents = useStore(s => s.documents)
  const me = useStore(s => s.session.me)
  const pins = useStore(s => s.pins)
  const toggle = home ? toggleHomePin : toggleDocumentPin
  // Existing Home pins must be removable even after access changes.
  const available = documents.filter(doc => home
    ? pins.includes(doc.id) || canEditDocument(doc, me)
    : documentRole(doc, me))
  const items = available.map(doc => ({
    id: doc.id, label: doc.title, icon: 'docRow',
    checked: home ? pins.includes(doc.id) : !!doc.pinned,
    keepOpen: true, onSelect: () => toggle(doc.id),
  }))
  return (
    <Menu anchor={anchor} onClose={onClose} className="ws-pin-picker" width={236}
      label={home ? 'Workspace pins' : 'Pinned documents'} align={home ? 'end' : 'start'}
      search autoHighlight={false} placeholder="Search documents…" items={items} />
  )
}
