import { useStore } from '../../../lib/store.ts'
import { createDeckDocument, createTemplatedDocument, openNew } from './documentWork.js'
import './deckIcons.js'

export function useNewDocumentItems(where, blank) {
  const templates = useStore(s => s.documentTemplates)
  const decks = useStore(s => s.deckTemplates)
  return [
    { id: 'doc', label: 'New document', icon: 'docRow', shortcut: 'N then D', onSelect: blank },
    { id: 'deck', label: 'New deck', icon: 'deck', submenuWidth: 240, submenu: decks.map(t => ({
      id: 'deck-' + t.id, label: t.name, icon: 'deck', onSelect: () => openNew(createDeckDocument({ template: t.id, ...where })),
    })) },
    ...(templates.some(t => t.id !== 'blank') ? [{ separator: true }, { header: 'From a template' }] : []),
    ...templates.filter(t => t.id !== 'blank').map(t => ({
      id: 'tpl-' + t.id, label: t.name, icon: 'template', onSelect: () => openNew(createTemplatedDocument({ template: t.id, ...where })),
    })),
  ]
}
