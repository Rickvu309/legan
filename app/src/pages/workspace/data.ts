import type { AppState } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { deckTemplates } from './documents/deckTemplates.ts'
import { docGuidelines, docTemplates } from './documents/documentTemplates.ts'

export const data = (state: AppState) => fresh({ ...state, workspaces: [] })

const templateData = () => ({ documentTemplates: docTemplates, documentGuidelines: docGuidelines, deckTemplates: deckTemplates(), projectUploads: [] })

export function fresh(state: AppState) {
  const { id, name, initials } = state.workspace
  return { library: [], updates: [], drafts: {}, pins: [], deletedDocuments: [], homeDocumentViews: {}, workspaceSnapshots: {},
    ...(available('demoCalendar') && { projectHistory: {} }),
    ...templateData(),
    workspaces: [{ id, name, initials }, ...(available('localWorkspace') ? state.workspaces.filter(w => w.id !== id && w.id === 'personal') : [])] }
}
