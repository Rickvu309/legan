import { confirmDialog, toast } from '../../../design-system/index.ts'
import { oncePerFile } from './makingFile.ts'
import { api, ApiError, flushDocument, remote, same, saveDocument } from '../../../lib/remote/index.ts'
import { getState } from '../../../lib/store.ts'
import { leftOpen, settleOpenEdits } from './openEdits.ts'
import { fileTitle, notSaved, saveFile, type LeftOut, type Failure, type downloadRefusal } from './saveFile.ts'

const WAIT = 5000
const IN_THE_FILE = ['title', 'project', 'template', 'fields', 'guidelines'] as const

function changeOnItsWay(id: string) {
  const client = remote()
  if (!client?.waiting().some(change => change.collection === 'documents' && change.id === id)) return false
  const shown = getState().documents.find(d => d.id === id)
  const saved = client.copy('documents', id)?.data
  return IN_THE_FILE.some(field => !same(shown?.[field] ?? null, saved?.[field] ?? null))
}

async function leftOut(id: string): Promise<LeftOut | 'forbidden' | null> {
  await settleOpenEdits(id, WAIT)
  const left = leftOpen(id)
  if (left) return left
  const client = remote()
  try {
    const answer = await flushDocument(id) ?? (client?.held('documents', id) ? await saveDocument(id, { newVersion: true }) : null)
    if (answer?.status === 'conflict') return { version: answer.version?.n }
  } catch (error) {
    if (error instanceof ApiError && error.code === 'forbidden' && client?.held('documents', id)) return 'forbidden'
    return {}
  }
  await Promise.race([client?.idle(), new Promise(resolve => setTimeout(resolve, WAIT))])
  const remaining = leftOpen(id)
  if (remaining) return remaining
  return client?.held('documents', id) || changeOnItsWay(id) ? {} : null
}

export async function downloadFile(id: string, format: 'pdf' | undefined, extension: 'pptx' | 'docx') {
  if (globalThis.navigator?.onLine === false) throw Object.assign(new Error('Legan can’t be reached right now. Check your connection, then try again.'), { network: true })
  const left = await leftOut(id)
  if (left === 'forbidden') {
    const client = remote()
    const accepted = await confirmDialog({ title: 'Download without your unsaved changes?', body: 'They stay on this page, but won’t be in the file.', confirm: 'Download' })
    if (!accepted || client !== remote()) return
  } else if (left) throw notSaved(left)
  const file = await api().documents.export(id, undefined, format && '?format=' + format)
  saveFile(file.blob, file.name || `${fileTitle(getState().documents.find(d => d.id === id)?.title)}.${format ?? extension}`)
}

export type DownloadOptions = {
  format?: 'pdf' | undefined
  onFill?: (() => void) | undefined
  onStart?: (key: string) => (() => void) | undefined
}

export function makeFile(id: string, { format, onStart }: DownloadOptions, make: () => Promise<void>, refusal: (error: Failure) => ReturnType<typeof downloadRefusal>) {
  return oncePerFile(id, format, async replaceKey => {
    const dismiss = onStart?.(replaceKey)
    try {
      await make()
      dismiss?.()
    } catch (caught) {
      const { message, ...button } = refusal(caught as Failure)
      toast(message, { tone: 'error', replaceKey, ...button })
    }
  })
}
