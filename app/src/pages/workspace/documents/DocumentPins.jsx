import { Menu } from '../../../design-system'
import { patch, update, useStore } from '../../../lib/store.js'
import { dateGroup, dates, recentlyEdited } from './documentDates.js'
import { canEditDocument, canLinkFromHome, documentRole, documentTeam } from './documentState.js'
import { documentMark } from '../../../lib/documentMark.js'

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
  const available = candidates ?? documents.filter(doc => home
    ? canLinkFromHome(doc) && (pins.includes(doc.id) || canEditDocument(doc, me))
    : documentRole(doc, me))
  const option = doc => ({
    id: doc.id, label: doc.title, icon: documentMark(doc),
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
