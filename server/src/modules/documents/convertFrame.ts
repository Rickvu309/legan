import { BUSY, FAILED, LOST, NO_LETTERS, OVER_LIMIT, TIMEOUT, type ConvertReason, type ExportedFile } from './files.ts'
import type { DocumentLanguage } from './documentLanguage.ts'
import type { DocxTemplate } from './docxLayout.ts'
import type { DocumentBody, Result, Slide } from './model.ts'

export type ConvertJob =
  | { op: 'readReport'; text: string; previous: DocumentBody; by: string | null }
  | { op: 'writeReports'; bodies: readonly DocumentBody[] }
  | { op: 'docx'; title: string; project?: string | null; body: DocumentBody; template: DocxTemplate | null; language?: DocumentLanguage | undefined; at: string }
  | { op: 'pdf'; title: string; project?: string | null; body: DocumentBody; template: DocxTemplate | null; language?: DocumentLanguage | undefined; at: string }
  | { op: 'pages'; title: string; project?: string | null; body: DocumentBody; template: DocxTemplate | null; language?: DocumentLanguage | undefined; at: string }
  | { op: 'pptx'; title: string; slides: Slide[]; at: string }

export type ConvertReply =
  | { op: 'readReport'; result: Result<DocumentBody> }
  | { op: 'writeReports'; texts: string[] }
  | { op: 'pages'; pages: number }
  | { op: 'file'; file: ExportedFile }
  | { op: 'failed'; reason: ConvertReason; detail: string }

const SIZE_BYTES = 4
const REASONS: ReadonlySet<unknown> = new Set<ConvertReason>([OVER_LIMIT, TIMEOUT, BUSY, LOST, FAILED, NO_LETTERS])
const PAST_MEMORY: ReadonlySet<unknown> = new Set(['ERR_MEMORY_ALLOCATION_FAILED', 'ERR_STRING_TOO_LONG', 'Z_MEM_ERROR'])
const PAST_MEMORY_SAYS = /allocation failed|Invalid string length/i

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export function isReply(message: unknown): message is ConvertReply {
  if (!isRecord(message)) return false
  const { op, result, texts, pages, file, reason, detail } = message
  if (op === 'readReport') return isRecord(result) && (result['ok'] === true ? Array.isArray(result['value']) : Array.isArray(result['problems']))
  if (op === 'writeReports') return Array.isArray(texts) && texts.every(text => typeof text === 'string')
  if (op === 'pages') return Number.isInteger(pages) && Number(pages) > 0
  if (op === 'file') return isRecord(file) && typeof file['fileName'] === 'string' && typeof file['contentType'] === 'string' && file['bytes'] instanceof Uint8Array
  return op === 'failed' && REASONS.has(reason) && typeof detail === 'string'
}

export const isPastMemory = (message: string, code: unknown): boolean => PAST_MEMORY.has(code) || PAST_MEMORY_SAYS.test(message)

export function writeReply(reply: ConvertReply): Buffer {
  const bytes = reply.op === 'file' ? reply.file.bytes : new Uint8Array()
  const said = Buffer.from(JSON.stringify(reply.op === 'file' ? { ...reply, file: { ...reply.file, bytes: null } } : reply))
  const size = Buffer.alloc(SIZE_BYTES)
  size.writeUInt32LE(said.length)
  return Buffer.concat([size, said, bytes])
}

export function readReply(body: Buffer): ConvertReply | null {
  if (body.length < SIZE_BYTES) return null
  const end = SIZE_BYTES + body.readUInt32LE(0)
  if (end > body.length) return null
  try {
    const said: unknown = JSON.parse(body.toString('utf8', SIZE_BYTES, end))
    const reply = isRecord(said) && isRecord(said['file']) ? { ...said, file: { ...said['file'], bytes: new Uint8Array(body.subarray(end)) } } : said
    return isReply(reply) ? reply : null
  } catch {
    return null
  }
}
