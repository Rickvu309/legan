import { api, flushDocument, remote, same, saveDocument } from '../../../lib/remote/index.ts'
import { getState } from '../../../lib/store.ts'
import { leftOpen, settleOpenEdits } from './openEdits.ts'
import { fileTitle, notSaved, saveFile, type LeftOut } from './saveFile.ts'

const WAIT = 5000
const IN_THE_FILE = ['title', 'project', 'template', 'fields', 'guidelines'] as const

function changeOnItsWay(id: string) {
  const client = remote()
  if (!client?.waiting().some(change => change.collection === 'documents' && change.id === id)) return false
  const shown = getState().documents.find(d => d.id === id)
  const saved = client.copy('documents', id)?.data
  return IN_THE_FILE.some(field => !same(shown?.[field] ?? null, saved?.[field] ?? null))
}

async function leftOut(id: string): Promise<LeftOut | null> {
  await settleOpenEdits(id)
  const slides = leftOpen(id)
  if (slides) return { slides }
  const client = remote()
  try {
    const answer = await flushDocument(id) ?? (client?.held('documents', id) ? await saveDocument(id, { newVersion: true }) : null)
    if (answer?.status === 'conflict') return { version: answer.version?.n }
  } catch {
    return {}
  }
  await Promise.race([client?.idle(), new Promise(resolve => setTimeout(resolve, WAIT))])
  const remaining = leftOpen(id)
  if (remaining) return { slides: remaining }
  return client?.held('documents', id) || changeOnItsWay(id) ? {} : null
}

export async function downloadFile(id: string, format: 'pdf' | undefined, extension: 'pptx' | 'docx') {
  const left = await leftOut(id)
  if (left) throw notSaved(left)
  const file = await api().documents.export(id, undefined, format && '?format=' + format)
  saveFile(file.blob, file.name || `${fileTitle(getState().documents.find(d => d.id === id)?.title)}.${format ?? extension}`)
}
