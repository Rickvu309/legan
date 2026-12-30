import { PDF_PAGES } from './pdfPages.ts'

type PreviewInput = { kind?: string | null | undefined; status: string; errorStatus?: number | undefined; lines?: string[] | undefined; truncated?: boolean | undefined; damaged?: boolean | undefined }

const count = (n: number): string => n.toLocaleString('en-US')

const PREVIEW_LINES = 200

export function previewResult(input: PreviewInput) {
  if (input.status === 'error' && input.errorStatus === 404) return { lines: [], note: 'This file does not exist.', download: false }
  return { ...previewText(input), download: true }
}

export function previewText({ kind, status, lines = [], truncated, damaged }: PreviewInput): { lines: string[]; note: string | null } {
  if (status === 'loading') return { lines: [], note: 'Reading the text…' }
  if (status === 'error') return { lines: [], note: 'Couldn’t load the text. Close this and open it again.' }
  if (status === 'failed') return { lines: [], note: 'Legan couldn’t read the text in this file, so it sees only its name. Open it, save it again as DOCX or PDF, and upload it.' }
  if (status === 'waiting') return { lines: [], note: 'Legan can’t read this file right now. It will try again by itself, and later messages get the text once it’s read.' }
  if (status === 'unread') return { lines: [], note: 'Legan couldn’t read this file, so it sees only its name. Upload it again later.' }
  if (status === 'unsupported') return { lines: [], note: 'Legan can’t read this kind of file, so it sees only its name. Save it as DOCX, XLSX, PPTX or PDF and upload it.' }
  if (status === 'none' && truncated) return { lines: [], note: `No text in the first ${PDF_PAGES} pages of this file. Legan reads no further, so it sees only its name.` }
  if (!lines.length) return { lines: [], note: kind === 'img' ? 'Legan gets this picture as it is. A picture has no text to show here.' : 'No text found in this file, so Legan sees only its name.' }
  const shown = lines.slice(0, PREVIEW_LINES)
  const parts: string[] = []
  if (damaged) parts.push('Part of this file couldn’t be read. Legan works with the rest.')
  if (truncated) parts.push(`Legan reads only the first ${count(lines.length)} lines of this file.`)
  if (shown.length < lines.length) parts.push(`Showing the first ${count(shown.length)} of ${count(lines.length)} lines.`)
  return { lines: shown, note: parts.join(' ') || null }
}
