import type JSZip from 'jszip'
import { cut, nfc } from '../../platform/whole.ts'
import { withoutControls } from './inline.ts'
import type { DocumentLanguage } from './documentLanguage.ts'

export const LANGUAGE_MARK: Readonly<Record<DocumentLanguage, string>> = { vi: 'vi-VN', en: 'en-US' }

export const OVER_LIMIT = 'over_limit'
export const DECK_OVER_LIMIT = 'deck_over_limit'
export const TIMEOUT = 'timeout'
export const BUSY = 'busy'
export const LOST = 'lost'
export const FAILED = 'failed'
export const NO_LETTERS = 'no_letters'

export type ConvertReason = typeof OVER_LIMIT | typeof DECK_OVER_LIMIT | typeof TIMEOUT | typeof BUSY | typeof LOST | typeof FAILED | typeof NO_LETTERS

export type ExportedFile = { fileName: string; contentType: string; bytes: Uint8Array }
export type ExportOptions = { at?: Date }

export const PDF_TYPE = 'application/pdf'

export class CannotMake extends Error {
  readonly reason: ConvertReason
  constructor(reason: ConvertReason, detail: string = reason) {
    super(detail)
    this.name = 'CannotMake'
    this.reason = reason
  }
}

export function fileNameFor(title: string, fallback: string, extension: 'docx' | 'pptx' | 'pdf'): string {
  const name = withoutControls(nfc(title ?? '').replace(/[\t\n]/g, ' '))
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|(?<![\s.])[\s.]+$/g, '')
  const most = Array.from(name).slice(0, 120).join('').length
  return `${cut(name, most).trimEnd() || fallback}.${extension}`
}

export async function setDates(zip: JSZip, at: Date): Promise<void> {
  const file = zip.file('docProps/core.xml')
  if (file) {
    const iso = at.toISOString().replace(/\.\d{3}Z$/, 'Z')
    const xml = await file.async('string')
    zip.file('docProps/core.xml', xml
      .replace(/(<dcterms:created[^>]*>)[^<]*(<\/dcterms:created>)/, `$1${iso}$2`)
      .replace(/(<dcterms:modified[^>]*>)[^<]*(<\/dcterms:modified>)/, `$1${iso}$2`))
  }
  zip.forEach((_, entry) => { entry.date = at })
}
