import type { ComponentProps } from 'react'
import type { Doc } from '../../../../../shared/index.ts'
import type { Menu } from '../../../design-system/index.ts'
import { copyWithToast, toast } from '../../../design-system/index.ts'
import { getState } from '../../../lib/store.ts'
import { available } from '../../../lib/available.ts'
import { downloadRefusal, fileTitle, saveFile } from './saveFile.ts'
import { isDeck } from './deckModel.ts'
import { keptHere, prebuiltDeck } from './anySlide.ts'
import { prebuiltPowerPoint } from './paintedDeck.ts'
import { downloadFile, makeFile, type DownloadOptions } from './downloadFile.ts'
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

export async function downloadDocument(id: string, options: DownloadOptions = {}): Promise<void> {
  const state = getState()
  const doc = state.documents.find(d => d.id === id)
  if (!doc) return
  if (templateOf(doc, state)) return exportTemplated(id, options)
  const { format } = options
  const deck = isDeck(doc)
  const prebuilt = prebuiltDeck(doc)
  return makeFile(id, options, async () => {
    if (prebuilt) return saveFile(await prebuiltPowerPoint(prebuilt), fileTitle(doc.title) + '.pptx')
    if (keptHere(doc)) {
      const { saveWord } = await import('./documentWord.ts')
      const current = getState()
      const latest = current.documents.find(d => d.id === id)
      if (!latest) throw new Error('The document is gone')
      return saveWord({ doc: latest, state: current, template: null })
    }
    await downloadFile(id, format, deck ? 'pptx' : 'docx')
  }, error => {
    const other = deck ? (doc.design && !prebuilt && !format ? () => downloadDocument(id, { ...options, format: 'pdf' }) : undefined) : format && (() => downloadDocument(id, { ...options, format: undefined }))
    return downloadRefusal(error, deck ? 'deck' : 'document', () => downloadDocument(id, options), other)
  })
}

export function downloadItems(doc: Exported, { flush, onFill, onPrint }: ExportOptions): MenuItem[] | undefined {
  const onStart = (replaceKey: string) => {
    flush?.()
    return toast('Making the file…', { replaceKey, tone: 'running', duration: Infinity })
  }
  const save = (format?: 'pdf') => downloadDocument(doc.id, { onFill, format, onStart })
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

const FORMATS: Readonly<Record<string, string>> = { word: 'Word', pdf: 'PDF', powerpoint: 'PowerPoint' }

export const downloadFormats = (doc: Exported): string => (exportItems(doc, {}) ?? []).flatMap(item => FORMATS[item.id ?? ''] ?? []).join(' or ')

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
