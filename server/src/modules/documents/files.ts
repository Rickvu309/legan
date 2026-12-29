import JSZip from 'jszip'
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

const slideNumber = (path: string) => Number(/\d+/.exec(path)?.[0])
const chart = (id: string) => `ppt/charts/chart${id}.xml`
const rels = (id: string) => `ppt/charts/_rels/chart${id}.xml.rels`
const book = (id: string) => `embeddings/Microsoft_Excel_Worksheet${id}.xlsx`

export async function numberCharts(zip: JSZip, at: Date): Promise<void> {
  const names = new Map<string, number>()
  const slides = zip.file(/^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/)
  for (const slide of slides.toSorted((a, b) => slideNumber(a.name) - slideNumber(b.name))) {
    const xml = await slide.async('string')
    const fixed = xml.replace(/Target="\/ppt\/charts\/chart(\d+)\.xml"/g, (_, id: string) => {
      if (!names.has(id)) names.set(id, names.size + 1)
      return `Target="/ppt/charts/chart${names.get(id)}.xml"`
    })
    if (fixed !== xml) zip.file(slide.name, fixed)
  }
  if (!names.size) return
  const types = zip.file('[Content_Types].xml')
  if (types) zip.file(types.name, (await types.async('string')).replace(/PartName="\/ppt\/charts\/chart(\d+)\.xml"/g,
    (_, id: string) => `PartName="/ppt/charts/chart${names.get(id)}.xml"`))
  const entries = new Map(Object.entries(zip.files))
  for (const id of names.keys()) {
    zip.remove(chart(id))
    zip.remove(rels(id))
    zip.remove('ppt/' + book(id))
  }
  for (const [id, number] of names) {
    const next = String(number)
    const xml = entries.get(chart(id))
    const relationships = entries.get(rels(id))
    const workbook = entries.get('ppt/' + book(id))
    if (!xml || !relationships || !workbook) throw new Error('A chart needs its data workbook')
    const sheet = await JSZip.loadAsync(await workbook.async('uint8array'))
    await setDates(sheet, at)
    zip.file('ppt/' + book(next), await sheet.generateAsync({ type: 'uint8array' }))
    zip.file(rels(next), (await relationships.async('string')).replace(`Target="../${book(id)}"`, `Target="../${book(next)}"`))
    zip.file(chart(next), await xml.async('string'))
  }
}
