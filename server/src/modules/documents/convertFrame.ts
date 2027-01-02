import { BUSY, FAILED, LOST, NO_LETTERS, OVER_LIMIT, TIMEOUT, type ConvertReason, type ExportedFile } from './files.ts'
import type { DocumentLanguage } from './documentLanguage.ts'
import type { DocxTemplate } from './docxLayout.ts'
import type { ReadBody } from './markdown.ts'
import type { DocumentBody, Slide } from './model.ts'
import type { DrawnPicture } from './pictures.ts'

export type ConvertJob =
  | { op: 'readReport'; text: string; previous: DocumentBody; by: string | null; charts: boolean }
  | { op: 'writeReports'; bodies: readonly DocumentBody[] }
  | { op: 'docx'; title: string; project?: string | null; body: DocumentBody; template: DocxTemplate | null; language?: DocumentLanguage | undefined; at: string }
  | { op: 'pdf'; title: string; project?: string | null; body: DocumentBody; template: DocxTemplate | null; language?: DocumentLanguage | undefined; at: string }
  | { op: 'pages'; title: string; project?: string | null; body: DocumentBody; template: DocxTemplate | null; language?: DocumentLanguage | undefined; at: string }
  | { op: 'pptx'; title: string; slides: Slide[]; at: string }

export type ConvertReply =
  | { op: 'readReport'; result: ReadBody }
  | { op: 'writeReports'; texts: string[] }
  | { op: 'pages'; pages: number }
  | { op: 'file'; file: ExportedFile }
  | { op: 'failed'; reason: ConvertReason; detail: string }

type Place = { from: number; to: number }
type Sent = Omit<DrawnPicture, 'image'> & { image?: Place & Pick<NonNullable<DrawnPicture['image']>, 'type'> }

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

const NOTHING = new Uint8Array()

export function writeJob(job: ConvertJob): { text: string; bytes: Uint8Array } {
  if (!('body' in job)) return { text: JSON.stringify(job), bytes: NOTHING }
  const places = new Map<Uint8Array, Place>()
  let size = 0
  const body = job.body.map(block => {
    if (block.type !== 'picture') return block
    const { image, ...picture }: DrawnPicture = block
    if (!image) return block
    const place = places.get(image.bytes) ?? { from: size, to: size + image.bytes.length }
    places.set(image.bytes, place)
    size = Math.max(size, place.to)
    return { ...picture, image: { type: image.type, ...place } } satisfies Sent
  })
  return { text: JSON.stringify({ ...job, body }), bytes: places.size ? Buffer.concat([...places.keys()]) : NOTHING }
}

export function readJob(text: string, bytes: Uint8Array): ConvertJob {
  const job = JSON.parse(text) as ConvertJob
  if (!('body' in job)) return job
  const images = new Map<string, Uint8Array>()
  const body = job.body.map(block => {
    if (block.type !== 'picture') return block
    const { image, ...picture } = block as Sent
    if (!image) return block
    const place = `${image.from}-${image.to}`
    const sent = images.get(place) ?? bytes.subarray(image.from, image.to)
    images.set(place, sent)
    return { ...picture, image: { type: image.type, bytes: sent } } satisfies DrawnPicture
  })
  return { ...job, body }
}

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
