import { openDocs } from '../../../lib/docs/docs.ts'

export const fileTitle = (title: string | null | undefined) => (title || 'Untitled').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)

export type Failure = { network?: boolean; code?: string; message?: string } | null | undefined

type Refusal = { message: string | undefined; action?: string; onAction?: () => unknown }

export function downloadRefusal(error: Failure, noun: 'deck' | 'document', again: () => unknown, other?: () => unknown): Refusal {
  const split = { action: 'How to split it', onAction: () => openDocs('splitDocument') }
  const word = noun === 'document' ? other : undefined
  const instead = word ? { action: 'Download Word', onAction: word } : split
  if (error?.network || error?.code === 'not_saved' || error?.code === 'export_off') return { message: error.message }
  if (error?.code === 'document_too_large') return { message: word ? 'Too large for a PDF' : 'Too large to download', ...instead }
  if (error?.code === 'deck_too_large') return other ? { message: 'Too large for PowerPoint', action: 'Download PDF', onAction: other } : { message: 'Too large to download', ...split }
  if (error?.code === 'document_too_slow') return { message: 'Took too long to make', ...(word ? instead : { action: 'Try again', onAction: again }) }
  if (error?.code === 'pdf_letters') return { message: error.message, ...instead }
  if (error?.code === 'files_busy') return { message: 'Busy. Try again in a minute.' }
  if (error?.code === 'file_not_made') return { message: 'Couldn’t make the file', action: 'Try again', onAction: again }
  if (error?.code === 'not_found') return { message: `This ${noun} may be deleted. Reload the page.` }
  return { message: `Could not download this ${noun}. Try again.` }
}

export type LeftOut = { picture?: 'uploading' | 'failed'; slides?: number[]; version?: number | undefined }

function whatIsLeft({ picture, slides = [], version }: LeftOut) {
  if (picture === 'failed') return 'A picture couldn’t be added. Remove it or add it again.'
  if (picture === 'uploading') return 'A picture is still being added.'
  if (version) return `Your changes are kept as version ${version}.`
  if (!slides.length) return 'Your changes aren’t saved.'
  return slides.length === 1 ? `Slide ${slides[0]} isn’t saved.` : `Slides ${new Intl.ListFormat('en').format(slides.map(String))} aren’t saved.`
}

export const notSaved = (left: LeftOut) => Object.assign(new Error('Not downloaded. ' + whatIsLeft(left)), { code: 'not_saved' })

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
