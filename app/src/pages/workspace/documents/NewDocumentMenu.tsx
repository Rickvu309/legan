import type { ComponentProps } from 'react'
import type { Menu } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { createBlankDocument, createDeckDocument, createTemplatedDocument, openNew } from './documentWork.ts'
import './deckIcons.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type Where = Omit<Parameters<typeof createDeckDocument>[0], 'template'>

export function useNewDocumentItems(where: Where, blank: () => void = () => openNew(createBlankDocument(where)), open: typeof openNew = openNew): MenuItem[] {
  const templates = useStore(s => s.documentTemplates)
  const decks = useStore(s => s.deckTemplates)
  return [
    { id: 'doc', label: 'New document', icon: 'docRow', shortcut: 'N then D', onSelect: blank },
    { id: 'deck', label: 'New deck', icon: 'deck', submenuWidth: 240, submenu: decks.map(t => ({
      id: 'deck-' + t.id, label: t.name, icon: 'deck', onSelect: () => open(createDeckDocument({ template: t.id, ...where })),
    })) },
    ...(templates.some(t => t.id !== 'blank') ? [{ separator: true }, { header: 'From a template' }] : []),
    ...templates.filter(t => t.id !== 'blank').map(t => ({
      id: 'tpl-' + t.id, label: t.name, icon: 'template', onSelect: () => open(createTemplatedDocument({ template: t.id, ...where })),
    })),
  ]
}
