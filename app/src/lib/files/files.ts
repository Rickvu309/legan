type FileKind = 'docx' | 'pdf' | 'xlsx' | 'pptx' | 'md' | 'txt' | 'img'

type Tone = 'pending' | 'error'

type FileNote = { tone: Tone; text: string }

type NoteInput = { kind?: string | null | undefined; text?: string | undefined; lineCount?: number | null | undefined; truncated?: boolean | undefined; reading?: boolean | undefined }

type PreviewInput = { kind?: string | null | undefined; status: string; lines?: string[] | undefined; truncated?: boolean | undefined }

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

const count = (n: number): string => n.toLocaleString('en-US')

export function fileNote({ kind, text, lineCount, truncated, reading }: NoteInput = {}): FileNote | null {
  if (reading) return { tone: 'pending', text: 'Reading the text…' }
  if (text === 'failed') return { tone: 'error', text: 'Couldn’t read the text. Open it and save it again as DOCX or PDF' }
  if (text === 'unsupported') return { tone: 'error', text: 'Legan can’t read this kind of file. Save it as DOCX, XLSX, PPTX or PDF' }
  if (text === 'none' && kind !== 'img') return { tone: 'pending', text: 'No text found, so Legan sees only its name' }
  if (truncated) return { tone: 'pending', text: lineCount ? `Legan reads only the first ${count(lineCount)} lines` : 'Legan reads only the start of this file' }
  return null
}

export function fileSubtitle(file: NoteInput & { size?: unknown }, { used = false }: { used?: boolean } = {}): string {
  const note = fileNote(file)
  return [formatSize(file.size), note?.text ?? (used ? 'used by Legan' : null)].filter(Boolean).join(', ')
}

const PREVIEW_LINES = 200

export function previewText({ kind, status, lines = [], truncated }: PreviewInput): { lines: string[]; note: string | null } {
  if (status === 'loading') return { lines: [], note: 'Reading the text…' }
  if (status === 'error') return { lines: [], note: 'Couldn’t load the text. Close this and open it again.' }
  if (status === 'failed') return { lines: [], note: 'Legan couldn’t read the text in this file, so it sees only its name. Open it, save it again as DOCX or PDF, and upload it.' }
  if (status === 'unsupported') return { lines: [], note: 'Legan can’t read this kind of file, so it sees only its name. Save it as DOCX, XLSX, PPTX or PDF and upload it.' }
  if (!lines.length) return { lines: [], note: kind === 'img' ? 'Legan gets this picture as it is. A picture has no text to show here.' : 'No text found in this file, so Legan sees only its name.' }
  const shown = lines.slice(0, PREVIEW_LINES)
  const parts: string[] = []
  if (truncated) parts.push(`Legan reads only the first ${count(lines.length)} lines of this file.`)
  if (shown.length < lines.length) parts.push(`Showing the first ${count(shown.length)} of ${count(lines.length)} lines.`)
  return { lines: shown, note: parts.join(' ') || null }
}
