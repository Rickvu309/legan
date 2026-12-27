import type { MaxFileBytes } from '../../../../shared/index.ts'
import { PDF_PAGES } from './pdfPages.ts'

type FileKind = 'docx' | 'pdf' | 'xlsx' | 'pptx' | 'md' | 'txt' | 'img'

type Tone = 'pending' | 'error'

type FileNote = { tone: Tone; text: string }

type NoteInput = { kind?: string | null | undefined; text?: string | undefined; lineCount?: number | null | undefined; truncated?: boolean | undefined; damaged?: boolean | undefined; reading?: boolean | undefined }

const KB = 1024
const MB = 1024 * KB

export const KINDS: Record<FileKind, { label: string; icon: string }> = {
  docx: { label: 'Word document', icon: 'file' },
  pdf: { label: 'PDF', icon: 'file' },
  xlsx: { label: 'Spreadsheet', icon: 'fileSheet' },
  pptx: { label: 'Presentation', icon: 'fileSlides' },
  md: { label: 'Markdown', icon: 'file' },
  txt: { label: 'Text', icon: 'file' },
  img: { label: 'Image', icon: 'fileImage' },
}
const EXTENSIONS: Record<string, FileKind> = {
  docx: 'docx', doc: 'docx', pdf: 'pdf', xlsx: 'xlsx', xls: 'xlsx', csv: 'xlsx', pptx: 'pptx', ppt: 'pptx',
  md: 'md', txt: 'txt', png: 'img', jpg: 'img', jpeg: 'img', webp: 'img',
}
export const ACCEPT = Object.keys(EXTENSIONS).map(ext => '.' + ext).join(',')
export const kindOf = (name: unknown): FileKind | null => EXTENSIONS[String(name).split('.').pop()?.toLowerCase() as string] ?? null

export function formatSize(bytes: unknown): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null
  if (bytes < KB) return bytes + ' B'
  if (bytes < MB) return Math.round(bytes / KB) + ' KB'
  return (bytes / MB).toFixed(1).replace(/\.0$/, '') + ' MB'
}

const MAX_FILE_BYTES: MaxFileBytes = 52_428_800
export const MAX_FILE = { bytes: MAX_FILE_BYTES, size: formatSize(MAX_FILE_BYTES) }

const count = (n: number): string => n.toLocaleString('en-US')

export function fileNote({ kind, text, lineCount, truncated, damaged, reading }: NoteInput = {}): FileNote | null {
  if (reading) return { tone: 'pending', text: 'Reading the text…' }
  if (text === 'failed') return { tone: 'error', text: 'Couldn’t read the text. Open it and save it again as DOCX or PDF' }
  if (text === 'waiting') return { tone: 'pending', text: 'Legan can’t read this file right now and will try again' }
  if (text === 'unread') return { tone: 'error', text: 'Legan couldn’t read this file. Upload it again later' }
  if (text === 'unsupported') return { tone: 'error', text: 'Legan can’t read this kind of file. Save it as DOCX, XLSX, PPTX or PDF' }
  if (text === 'none' && truncated) return { tone: 'pending', text: `No text in the first ${PDF_PAGES} pages` }
  if (text === 'none' && kind !== 'img') return { tone: 'pending', text: 'No text found, so Legan sees only its name' }
  if (damaged) return { tone: 'pending', text: 'Part of this file couldn’t be read' }
  if (truncated) return { tone: 'pending', text: lineCount ? `Legan reads only the first ${count(lineCount)} lines` : 'Legan reads only the start of this file' }
  return null
}

export function fileSubtitle(file: NoteInput & { size?: unknown }, { used = false }: { used?: boolean } = {}): string {
  const note = fileNote(file)
  return [formatSize(file.size), note?.text ?? (used ? 'used by Legan' : null)].filter(Boolean).join(', ')
}
