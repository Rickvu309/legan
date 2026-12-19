import { copyWithToast, toast } from '../../../design-system'
import { getState } from '../../../lib/store.js'
import { available } from '../../../lib/available.js'
import { api, flushDocument, remote } from '../../../lib/remote/index.js'
import { documentContent } from './documentPages.js'
import { fileTitle, saveFile } from './saveFile.js'
import { isDeck } from './deckModel.js'
import { templateOf } from './documentWork.js'
import { exportTemplated } from './TemplateDoc.jsx'
import { docUrl } from './DocumentActions.jsx'
import { canShowHistory } from './DocumentSurface.jsx'

export async function downloadDocument(id, { onFill } = {}) {
  const state = getState()
  const doc = state.documents.find(d => d.id === id)
  if (!doc) return
  if (templateOf(doc, state)) return exportTemplated(id, { onFill })
  const deck = isDeck(doc)
  try {
    if (available('localDocuments')) return await (await import('./documentWord.js')).saveWord(documentContent(doc, state))
    await flushDocument(id)
    await Promise.race([remote()?.idle(), new Promise(resolve => setTimeout(resolve, 5000))])
    const file = await api().documents.export(id)
    saveFile(file.blob, file.name || fileTitle(getState().documents.find(d => d.id === id)?.title) + (deck ? '.pptx' : '.docx'))
  } catch (error) {
    toast(error?.network ? error.message : `Could not download this ${deck ? 'deck' : 'document'}. Try again.`, { tone: 'error' })
  }
}

export function downloadItems(doc, { flush, onFill, onPrint }) {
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

export function exportItems(doc, options) {
  return getState().settings.features?.documents?.export !== false ? downloadItems(doc, options) : undefined
}

export function documentMenuItems(doc, { flush, onFill, onPrint, onHistory }) {
  const preferences = getState().settings.features?.documents
  const exports = exportItems(doc, { flush, onFill, onPrint })
  const history = onHistory && canShowHistory(doc, preferences)
  return [
    ...(exports || []),
    exports && { separator: true },
    history && { id: 'history', label: 'Version history', icon: 'docHistory', onSelect: onHistory },
    { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(docUrl(doc.id), 'Link copied') },
  ].filter(Boolean)
}
