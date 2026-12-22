import type { ComponentProps } from 'react'
import type { Doc } from '../../../../../shared/index.ts'
import type { Menu } from '../../../design-system/index.ts'
import { copyWithToast, toast } from '../../../design-system/index.ts'
import { getState } from '../../../lib/store.ts'
import { available } from '../../../lib/available.ts'
import { api, flushDocument, remote } from '../../../lib/remote/index.ts'
import { fileTitle, saveFile } from './saveFile.ts'
import { isDeck } from './deckModel.ts'
import { templateOf } from './documentWork.ts'
import { exportTemplated } from './TemplateDoc.tsx'
import { docUrl } from './DocumentActions.tsx'
import { canShowHistory } from './DocumentSurface.tsx'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type Failure = { network?: boolean; message?: string } | null | undefined

type ExportOptions = {
  flush?: (() => void) | undefined
  onFill?: (() => void) | undefined
  onPrint?: (() => void) | undefined
}

type MenuOptions = ExportOptions & { onHistory?: (() => void) | undefined }

type Exported = Pick<Doc, 'id' | 'kind'>

export async function downloadDocument(id: string, { onFill }: { onFill?: (() => void) | undefined } = {}) {
  const state = getState()
  const doc = state.documents.find(d => d.id === id)
  if (!doc) return
  if (templateOf(doc, state)) return exportTemplated(id, { onFill })
  const deck = isDeck(doc)
  try {
    if (available('localDocuments')) {
      const [{ saveWord }, { documentContent }] = await Promise.all([import('./documentWord.ts'), import('./documentPages.ts')])
      return await saveWord(documentContent(doc, state))
    }
    await flushDocument(id)
    await Promise.race([remote()?.idle(), new Promise(resolve => setTimeout(resolve, 5000))])
    const file = await api().documents.export(id)
    saveFile(file.blob, file.name || fileTitle(getState().documents.find(d => d.id === id)?.title) + (deck ? '.pptx' : '.docx'))
  } catch (caught) {
    const error = caught as Failure
    toast(error?.network ? error.message : `Could not download this ${deck ? 'deck' : 'document'}. Try again.`, { tone: 'error' })
  }
}

export function downloadItems(doc: Exported, { flush, onFill, onPrint }: ExportOptions): MenuItem[] | undefined {
  const download = () => {
    flush?.()
    return downloadDocument(doc.id, { onFill })
  }
  if (!isDeck(doc)) {
    return [
      { id: 'word', label: 'Download as Word', icon: 'docRow', onSelect: download },
      { id: 'pdf', label: 'Print or save as PDF…', icon: 'docPrint', onSelect: onPrint },
    ]
  }
  return available('localDocuments') ? undefined : [{ id: 'powerpoint', label: 'Download as PowerPoint', icon: 'deck', onSelect: download }]
}

export function exportItems(doc: Exported, options: ExportOptions) {
  return getState().settings.features?.documents?.export !== false ? downloadItems(doc, options) : undefined
}

export function documentMenuItems(doc: Exported, { flush, onFill, onPrint, onHistory }: MenuOptions): MenuItem[] {
  const preferences = getState().settings.features?.documents
  const exports = exportItems(doc, { flush, onFill, onPrint })
  const history = onHistory && canShowHistory(doc, preferences)
  return [
    ...(exports || []),
    exports && { separator: true },
    history && { id: 'history', label: 'Version history', icon: 'docHistory', onSelect: onHistory },
    { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(docUrl(doc.id), 'Link copied') },
  ].filter(item => !!item)
}
