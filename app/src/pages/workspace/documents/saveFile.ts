import { openDocs } from '../../../lib/docs/docs.ts'

export const fileTitle = (title: string | null | undefined) => (title || 'Untitled').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)

export type Failure = { network?: boolean; code?: string; message?: string } | null | undefined

type Refusal = { message: string | undefined; action?: string; onAction?: () => unknown }

export function downloadRefusal(error: Failure, noun: 'deck' | 'document', again: () => unknown): Refusal {
  const split = { action: 'How to split it', onAction: () => openDocs('splitDocument') }
  if (error?.network) return { message: error.message }
  if (error?.code === 'document_too_large') return { message: 'Too large to download', ...split }
  if (error?.code === 'document_too_slow') return { message: 'Took too long to make', ...split }
  if (error?.code === 'files_busy') return { message: 'Busy. Try again in a minute.' }
  if (error?.code === 'file_not_made') return { message: 'Couldn’t make the file', action: 'Try again', onAction: again }
  return { message: `Could not download this ${noun}. Try again.` }
}

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
