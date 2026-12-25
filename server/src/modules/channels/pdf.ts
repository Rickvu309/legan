import type { AccountId, FileId, Platform } from '../../platform/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { FilesHandle } from '../files/index.ts'

export const PDF_WAIT_MS = 10_000
export const NO_PDF = '\n\nLegan could not make the PDF, so the Word file is attached without it.'

export type WordFile = { document: string; version: number | null; outside: boolean }

const LONGEST_WORD = 100
const HOST = /^[^\p{L}\d]*(?:www\.|(?:[\p{L}\d-]+\.)+[\p{L}\d-]+[/?#])/iu
const PDF_WORD = /(?<![\p{L}\p{M}\p{N}_]|[^\s"'“”‘’(]\.)pdf(?![\p{L}\p{M}\p{N}_]|\.[\p{L}\p{N}])/iu

const isAddress = (word: string) => word.includes('://') || word.includes('@') || HOST.test(word)

export const asksForPdf = (words: string): boolean => words.split(/[\s<>"]/).some(word => word.length <= LONGEST_WORD && PDF_WORD.test(word) && !isAddress(word))

type Deps = { docs: Pick<DocumentsHandle, 'exportFor'>; stored: Pick<FilesHandle, 'kept' | 'put'>; log: Pick<Platform['log'], 'warn'> }

async function inTime<T>(work: Promise<T>): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>()
  const timer = setTimeout(() => reject(new Error('pdf_timeout')), PDF_WAIT_MS)
  try {
    return await Promise.race([work, promise])
  } finally {
    clearTimeout(timer)
  }
}

export async function pdfBeside({ docs, stored, log }: Deps, accountId: AccountId, runId: string, word: WordFile): Promise<{ fileId: FileId; name: string } | null> {
  const idempotencyKey = `channels:export:${runId}:pdf`
  try {
    const kept = await stored.kept(accountId, idempotencyKey, word.outside)
    if (kept) return { fileId: kept.id, name: kept.name }
    const pdf = await inTime(docs.exportFor(accountId, word.document, word.version, 'pdf'))
    if (!pdf) return null
    const file = await stored.put(accountId, { name: pdf.fileName, body: pdf.bytes, source: 'export', outside: word.outside || pdf.outside, idempotencyKey })
    return { fileId: file.id, name: pdf.fileName }
  } catch (error) {
    log.warn('channels.pdf_not_made', { runId, accountId, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}
