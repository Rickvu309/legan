import { nfc } from '../../platform/whole.ts'

export type FileKind = 'txt' | 'md' | 'csv' | 'docx' | 'pptx' | 'xlsx' | 'pdf' | 'doc' | 'xls' | 'ppt' | 'img' | 'video' | 'other'
type ReadStatus = 'ok' | 'none' | 'unsupported' | 'failed'
export type TextStatus = ReadStatus | 'waiting' | 'unread'
export type TextLine = { text: string; page?: number; slide?: number; sheet?: string; row?: number }
export type Extracted = { status: ReadStatus; lines: TextLine[]; truncated: boolean; damaged?: true; reason?: string }

export const READER_HEAP_MB = 512
export const TEXT_LIMITS = { chars: 2_000_000, lines: 100_000 }
export const HELD_CHARS: number = 2 * TEXT_LIMITS.chars
export type Cut = { cut: string | null }
export type Damage = { damaged: true }
export type ReadLine = TextLine | Cut | Damage
export const CUT: Cut = { cut: 'too_long' }
export const LATE: Cut = { cut: 'timeout' }
export const LAST_PAGE: Cut = { cut: null }
export const DAMAGED: Damage = { damaged: true }

const LINE_FEED = 10
const RETURN = 13

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

const CONTENT_TYPES: Record<FileKind, string> = {
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  img: 'application/octet-stream',
  video: 'application/octet-stream',
  other: 'application/octet-stream',
}

const startsWith = (head: Uint8Array, bytes: number[], at = 0) => bytes.every((byte, i) => head[at + i] === byte)

function imageType(head: Uint8Array): string | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (startsWith(head, [0x47, 0x49, 0x46, 0x38])) return 'gif'
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp'
  return null
}

const MOVIE_BRANDS = ['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'M4V ', 'M4VH', 'M4VP', 'MSNV', 'qt  ']

function videoType(head: Uint8Array): string | null {
  const latin = Buffer.from(head.subarray(0, 64)).toString('latin1')
  if (latin.slice(4, 8) === 'ftyp' && MOVIE_BRANDS.includes(latin.slice(8, 12))) return latin.slice(8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  return startsWith(head, [0x1a, 0x45, 0xdf, 0xa3]) && latin.includes('webm') ? 'video/webm' : null
}

function looksLikeText(head: Uint8Array): boolean {
  if (startsWith(head, [0xff, 0xfe]) || startsWith(head, [0xfe, 0xff])) return true
  return !head.includes(0)
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function detect(head: Uint8Array, name: string): { kind: FileKind; contentType: string } {
  const ext = extensionOf(name)
  const of = (kind: FileKind) => ({ kind, contentType: CONTENT_TYPES[kind] })
  const pdfAt = Buffer.from(head.subarray(0, 1024)).indexOf('%PDF-')
  if (pdfAt >= 0) return of('pdf')
  const image = imageType(head)
  if (image) return { kind: 'img', contentType: IMAGE_TYPES[image] ?? 'application/octet-stream' }
  const video = videoType(head)
  if (video) return { kind: 'video', contentType: video }
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04])) {
    if (ext === 'docx' || ext === 'pptx' || ext === 'xlsx') return of(ext)
    return of('other')
  }
  if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const legacy: Record<string, FileKind> = { doc: 'doc', docx: 'doc', xls: 'xls', xlsx: 'xls', ppt: 'ppt', pptx: 'ppt' }
    return of(legacy[ext] ?? 'other')
  }
  if (!head.length) return of(ext === 'md' || ext === 'markdown' ? 'md' : ext === 'csv' ? 'csv' : ext === 'txt' ? 'txt' : 'other')
  if (looksLikeText(head)) return of(ext === 'md' || ext === 'markdown' ? 'md' : ext === 'csv' ? 'csv' : 'txt')
  return of('other')
}

export function cleanText(value: string): string {
  return nfc(value)
    .replace(/\p{Cf}/gu, '')
    .replace(/[[\p{Cc}\p{Zl}\p{Zp}\s]--[\t]]+/gv, ' ')
    .replace(/ ?\t ?/g, '\t')
    .replace(/^ +/, '')
    .trimEnd()
}

export function cleanName(raw: string): string {
  const last = raw.split(/[/\\]/).pop() ?? ''
  const cleaned = nfc(last)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+$/, '')
  const chars = [...cleaned]
  return chars.length ? chars.slice(0, 200).join('') : 'file'
}

export function asciiName(name: string): string {
  const plain = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7e]|["\\;%]/g, '_')
  return plain || 'file'
}

export function decodePlain(bytes: Uint8Array): string {
  if (startsWith(bytes, [0xff, 0xfe])) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (startsWith(bytes, [0xfe, 0xff])) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
}

const STATUSES: ReadonlySet<unknown> = new Set(Object.keys({ ok: true, none: true, unsupported: true, failed: true } satisfies Record<ReadStatus, true>))

export function isExtracted(message: unknown): message is Extracted {
  return typeof message === 'object' && message !== null
    && 'status' in message && STATUSES.has(message.status)
    && 'lines' in message && Array.isArray(message.lines) && message.lines.length <= TEXT_LIMITS.lines
    && message.lines.every((line: unknown) => typeof line === 'object' && line !== null && 'text' in line && typeof line.text === 'string')
    && 'truncated' in message && typeof message.truncated === 'boolean'
    && (!('damaged' in message) || message.damaged === true)
}

export function* linesOf(text: string, returns = true): Generator<string> {
  let from = 0
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code !== LINE_FEED && !(returns && code === RETURN)) continue
    yield text.slice(from, at)
    if (code === RETURN && text.charCodeAt(at + 1) === LINE_FEED) at++
    from = at + 1
  }
  yield text.slice(from)
}

export async function finish(parts: Iterable<Iterable<ReadLine>> | AsyncIterable<Iterable<ReadLine>>): Promise<Extracted> {
  const lines: TextLine[] = []
  let chars = 0
  let damaged = false
  const kept = (truncated: boolean): Extracted => ({ status: 'ok', lines, truncated, ...(damaged && { damaged }) })
  const cutShort = (reason: string | null): Extracted => {
    if (lines.length) return kept(true)
    return reason ? { status: 'failed', lines, truncated: false, reason } : { status: 'none', lines, truncated: true }
  }
  for await (const part of parts) {
    for (const line of part) {
      if ('cut' in line) return cutShort(line.cut)
      if ('damaged' in line) {
        damaged = true
        continue
      }
      if (!/\S/.test(line.text)) continue
      const tooLong = line.text.length > HELD_CHARS
      const text = cleanText(tooLong ? line.text.slice(0, HELD_CHARS) : line.text)
      if (!text && !tooLong) continue
      if (lines.length >= TEXT_LIMITS.lines || chars + text.length > TEXT_LIMITS.chars) return cutShort(CUT.cut)
      if (text) lines.push({ ...line, text })
      if (tooLong) return cutShort(CUT.cut)
      chars += text.length
    }
  }
  if (lines.length) return kept(false)
  return damaged ? { status: 'failed', lines, truncated: false, reason: 'damaged' } : { status: 'none', lines, truncated: false }
}
