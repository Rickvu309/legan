import type { ComponentProps } from 'react'
import type { Doc } from '../../../../../shared/index.ts'
import type { Menu } from '../../../design-system/index.ts'
import { copyWithToast, toast } from '../../../design-system/index.ts'
import { getState } from '../../../lib/store.ts'
import { available } from '../../../lib/available.ts'
import { api, flushDocument, remote } from '../../../lib/remote/index.ts'
import { downloadRefusal, fileTitle, saveFile, type Failure } from './saveFile.ts'
import { isDeck } from './deckModel.ts'
import { keptHere, prebuiltDeck } from './anySlide.ts'
import { prebuiltPowerPoint } from './paintedDeck.ts'
import { settleOpenEdits } from './openEdits.ts'
import { templateOf } from './documentWork.ts'
import { exportTemplated } from './TemplateDoc.tsx'
import { docUrl } from './DocumentActions.tsx'
import { canShowHistory } from './DocumentSurface.tsx'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

type ExportOptions = {
  flush?: (() => void) | undefined
  onFill?: (() => void) | undefined
  onPrint?: (() => void) | undefined
}

type MenuOptions = ExportOptions & { onHistory?: (() => void) | undefined }

type Exported = Pick<Doc, 'id' | 'kind' | 'design'>

export async function downloadDocument(id: string, { onFill, format }: { onFill?: (() => void) | undefined; format?: 'pdf' | undefined } = {}) {
  const state = getState()
  const doc = state.documents.find(d => d.id === id)
  if (!doc) return
  if (templateOf(doc, state)) return exportTemplated(id, { onFill, format })
  const deck = isDeck(doc)
  const prebuilt = prebuiltDeck(doc)
  try {
    if (prebuilt) return saveFile(await prebuiltPowerPoint(prebuilt), fileTitle(doc.title) + '.pptx')
    if (keptHere(doc)) {
      const { saveWord } = await import('./documentWord.ts')
      return await saveWord({ doc, state, template: null })
    }
    await settleOpenEdits(id)
    await flushDocument(id)
    await Promise.race([remote()?.idle(), new Promise(resolve => setTimeout(resolve, 5000))])
    const file = await api().documents.export(id, undefined, format && '?format=' + format)
    saveFile(file.blob, file.name || fileTitle(getState().documents.find(d => d.id === id)?.title) + (format ? '.pdf' : deck ? '.pptx' : '.docx'))
  } catch (caught) {
    const other = deck ? (doc.design && !prebuilt && !format ? () => downloadDocument(id, { onFill, format: 'pdf' }) : undefined) : format && (() => downloadDocument(id, { onFill }))
    const { message, ...button } = downloadRefusal(caught as Failure, deck ? 'deck' : 'document', () => downloadDocument(id, { onFill, format }), other)
    toast(message, { tone: 'error', ...button })
  }
}

export function downloadItems(doc: Exported, { flush, onFill, onPrint }: ExportOptions): MenuItem[] | undefined {
  const save = (format?: 'pdf') => {
    flush?.()
    return downloadDocument(doc.id, { onFill, format })
  }
  const download = () => save()
  const pdf = { id: 'pdf', label: 'Download as PDF', icon: 'docRow', onSelect: () => save('pdf') } as const
  if (!isDeck(doc)) {
    const word = { id: 'word', label: 'Download as Word', icon: 'docRow', onSelect: download } as const
    return keptHere(doc)
      ? [word, { id: 'pdf', label: 'Print or save as PDF…', icon: 'docPrint', onSelect: onPrint }]
      : [word, pdf, { id: 'print', label: 'Print…', icon: 'docPrint', onSelect: onPrint }]
  }
  const powerpoint = { id: 'powerpoint', label: 'Download as PowerPoint', icon: 'deck', onSelect: download }
  if (doc.design) return prebuiltDeck(doc) ? [powerpoint] : [powerpoint, pdf]
  return available('localDocuments') ? undefined : [powerpoint]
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
