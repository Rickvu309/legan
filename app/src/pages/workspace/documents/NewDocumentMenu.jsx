import { useStore } from '../../../lib/store.js'
import { createDeckDocument, createTemplatedDocument, openNew } from './documentWork.js'
import './deckIcons.js'

// The items behind a "New document" button: a blank document, a deck from a deck template, or a document from a
// document template (Settings, Templates). `where` places it: { project }, { team } or { workspace: true }.
export function useNewDocumentItems(where, blank) {
  const templates = useStore(s => s.documentTemplates)
  const decks = useStore(s => s.deckTemplates)
  return [
    { id: 'doc', label: 'New document', icon: 'docRow', shortcut: 'N then D', onSelect: blank },
    { id: 'deck', label: 'New deck', icon: 'dkDeck', submenuWidth: 240, submenu: decks.map(t => ({
      id: 'deck-' + t.id, label: t.name, icon: 'dkDeck', onSelect: () => openNew(createDeckDocument({ template: t.id, ...where })),
    })) },
    ...(templates.some(t => t.id !== 'blank') ? [{ separator: true }, { header: 'From a template' }] : []),
    ...templates.filter(t => t.id !== 'blank').map(t => ({
      id: 'tpl-' + t.id, label: t.name, icon: 'libTemplate', onSelect: () => openNew(createTemplatedDocument({ template: t.id, ...where })),
    })),
  ]
}
