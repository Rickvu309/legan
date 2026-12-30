import type { ComponentProps } from 'react'
import type { Doc, Team } from '../../../../../shared/index.ts'
import { Menu } from '../../../design-system/index.ts'
import { patch, update, useStore } from '../../../lib/store.ts'
import { dateGroup, dates, recentlyEdited } from './documentDates.ts'
import { canEditDocument, canLinkFromHome, documentRole, documentTeam } from './documentState.ts'
import { useToday } from './useToday.ts'
import { may } from '../../../lib/rights/rights.ts'
import { documentMark } from '../../../lib/documentMark.ts'

type MenuProps = ComponentProps<typeof Menu>

type MenuItem = Extract<NonNullable<MenuProps['items']>, unknown[]>[number]

type Props = {
  anchor: MenuProps['anchor']
  onClose: () => void
  home?: boolean | undefined
  team?: Pick<Team, 'id' | 'name'> | null | undefined
  candidates?: Doc[] | undefined
  align?: MenuProps['align']
}

export function toggleDocumentPin(id: string) {
  patch('documents', id, doc => ({ pinned: !doc.pinned }))
}

export function toggleHomePin(id: string) {
  if (!may('pins')) return
  update(({ pins, documents, session }) => {
    if (pins.includes(id)) return { pins: pins.filter(pin => pin !== id) }
    const doc = documents.find(d => d.id === id)
    if (doc && canLinkFromHome(doc) && canEditDocument(doc, session)) return { pins: [...pins, id] }
    return {}
  })
}

export function toggleTeamPin(id: string, teamId: string) {
  update(({ documents, projects, session }) => ({
    documents: documents.map(doc => {
      if (doc.id !== id || documentTeam(doc, projects) !== teamId || !canLinkFromHome(doc) || !documentRole(doc, session)) return doc
      return { ...doc, pinnedToTeam: doc.pinnedToTeam === teamId ? null : teamId }
    }),
  }))
}

export function DocumentPinPicker({ anchor, onClose, home = false, team, candidates, align = 'start' }: Props) {
  const documents = useStore(s => s.documents)
  const session = useStore(s => s.session)
  const pins = useStore(s => s.pins)
  const today = useToday()
  const toggle = team
    ? (id: string) => toggleTeamPin(id, team.id)
    : home ? toggleHomePin : toggleDocumentPin
  const available = candidates ?? documents.filter(doc => home
    ? canLinkFromHome(doc) && (pins.includes(doc.id) || canEditDocument(doc, session))
    : documentRole(doc, session))
  const option = (doc: Doc): MenuItem => ({
    id: doc.id, label: doc.title, icon: documentMark(doc),
    checked: team ? doc.pinnedToTeam === team.id : home ? pins.includes(doc.id) : !!doc.pinned,
    keepOpen: true, onSelect: () => toggle(doc.id),
  })
  const sorted = home ? recentlyEdited(available) : available
  const items: MenuItem[] = home && sorted.length > 3 ? dates.flatMap((header): MenuItem[] => {
    const rows = sorted.filter(doc => dateGroup(doc, today) === header)
    return rows.length ? [{ header }, ...rows.map(option)] : []
  }) : sorted.map(option)
  return (
    <Menu anchor={anchor} onClose={onClose} className="ws-pin-picker" width={home ? 264 : 236}
      label={team ? team.name + ' pins' : home ? 'Workspace pins' : 'Pinned documents'} align={align}
      search autoHighlight={false} placeholder="Search documents…" items={items} />
  )
}
