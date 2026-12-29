import { AlignmentType, BorderStyle, LineRuleType, Paragraph, Table, TableBorders, TableCell, TableLayoutType, TableRow, TextRun, WidthType } from 'docx'
import type { HouseLook, LayoutNumbering, PageNumbering, TemplateFormats } from '../../../../shared/index.ts'
import { cut, nfc } from '../../platform/whole.ts'
import { MEMO_WORDS, type DocumentLanguage } from './documentLanguage.ts'
import { withoutControls } from './inline.ts'

export type PageFormat = {
  width: number
  height: number
  margins: { top: number; bottom: number; left: number; right: number }
  font: string
  size: number
  line: number
  indent: number
  after: number
  align: 'left' | 'justify'
}

export type ListedField = { id: string; name: string; value: string }
export type DocxTemplate = { layout: string; format: PageFormat; fields: Record<string, string>; listed?: readonly ListedField[]; guidelines: string[] }

export const HOUSE_LOOK: HouseLook = {
  paper: 'A4',
  width: 210,
  height: 297,
  margins: { top: 25, bottom: 25, left: 25, right: 25, header: 12.7, footer: 12.7 },
  font: 'Calibri',
  headingColors: ['0E4A2E', '0E4A2E', '173117'],
  colors: { body: '2F2F31', title: '173117', caption: '5C5C5E', rule: 'CCD3CE', tableHead: { fill: 'EEF2EA', text: '173117' }, link: '0E4A2E', accent: '0E4A2E', panel: 'F7F7F4' },
  size: 11,
  line: 1.2,
  after: 6,
  title: 26,
  headings: [18, 14, 12],
  pageNumber: { place: 'footer', firstPage: true, size: 9, color: '5C5C5E' },
}

export const BLANK_FORMAT: Omit<TemplateFormats['blank'], 'paper'> = { width: 210, height: 297, margins: { top: 25, bottom: 25, left: 25, right: 25 }, font: 'Arial', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' }

const NUMBERING: LayoutNumbering = {
  'cong-van': { place: 'header', firstPage: false },
  'legal-memo': { place: 'footer', firstPage: true },
  'consulting-memo': { place: 'footer', firstPage: true },
  plain: { place: 'footer', firstPage: true },
}

export const mmToTwips = (mm: number): number => Math.round(mm * 1440 / 25.4)
export const half = (pt: number): number => Math.round(pt * 2)
export const textWidth = (format: PageFormat): number => mmToTwips(format.width - format.margins.left - format.margins.right)

const LINE = { style: BorderStyle.SINGLE, size: 6, color: '000000' }
const NO_BORDERS = TableBorders.NONE

export const clean = (s: string) => withoutControls(nfc(s).replace(/\r\n?/g, '\n'))

const num = (value: unknown, fallback: number, min: number, max: number) =>
  (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback)

export function pageFormat(value: unknown): PageFormat {
  const f = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const m = f['margins'] && typeof f['margins'] === 'object' ? (f['margins'] as Record<string, unknown>) : {}
  const font = typeof f['font'] === 'string' ? cut(clean(f['font']).trim(), 64) : ''
  const margin = (k: keyof PageFormat['margins']) => num(m[k], BLANK_FORMAT.margins[k], 0, 100)
  const format: PageFormat = {
    width: num(f['width'], BLANK_FORMAT.width, 50, 1000),
    height: num(f['height'], BLANK_FORMAT.height, 50, 1000),
    margins: { top: margin('top'), bottom: margin('bottom'), left: margin('left'), right: margin('right') },
    font: font || BLANK_FORMAT.font,
    size: num(f['size'], BLANK_FORMAT.size, 6, 72),
    line: num(f['line'], BLANK_FORMAT.line, 0.8, 3),
    indent: num(f['indent'], BLANK_FORMAT.indent, 0, 50),
    after: num(f['after'], BLANK_FORMAT.after, 0, 72),
    align: f['align'] === 'justify' ? 'justify' : 'left',
  }
  return format.width - format.margins.left - format.margins.right < 20 ? { ...format, margins: BLANK_FORMAT.margins } : format
}

type LineOptions = {
  size?: number
  bold?: boolean
  italics?: boolean
  caps?: boolean
  align?: (typeof AlignmentType)[keyof typeof AlignmentType]
  before?: number
  after?: number
  indent?: { left: number; right: number }
  border?: { bottom: typeof LINE }
  emptySize?: number
}

function runs(format: PageFormat, text: string, opts: LineOptions = {}): TextRun[] {
  return clean(text).split('\n').map((part, i) => new TextRun({
    text: part,
    ...(i ? { break: 1 } : {}),
    font: format.font,
    size: half(opts.size ?? format.size),
    ...(opts.bold ? { bold: true } : {}),
    ...(opts.italics ? { italics: true } : {}),
    ...(opts.caps ? { allCaps: true } : {}),
  }))
}

function line(format: PageFormat, text: string, opts: LineOptions = {}): Paragraph {
  return new Paragraph({
    alignment: opts.align ?? AlignmentType.LEFT,
    spacing: { before: opts.before ?? 0, after: opts.after ?? 0, line: 240, lineRule: LineRuleType.AUTO },
    ...(opts.indent ? { indent: opts.indent } : {}),
    ...(opts.border ? { border: opts.border } : {}),
    ...(text === '' && opts.emptySize ? { run: { font: format.font, size: half(opts.emptySize) } } : {}),
    children: text === '' ? [] : runs(format, text, opts),
  })
}

function columns(format: PageFormat, ratio: number, left: Paragraph[], right: Paragraph[]): Table {
  const width = textWidth(format)
  const a = Math.round(width * ratio)
  const b = width - a
  const cell = (children: Paragraph[], size: number) => new TableCell({ width: { size, type: WidthType.DXA }, borders: NO_BORDERS, children: children.length ? children : [line(format, '')] })
  return new Table({
    width: { size: width, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    borders: NO_BORDERS,
    columnWidths: [a, b],
    rows: [new TableRow({ children: [cell(left, a), cell(right, b)] })],
  })
}

function rule(format: PageFormat, colWidth: number, share: number): Paragraph {
  const inset = Math.round(colWidth * (1 - share) / 2)
  return line(format, '', { size: 2, border: { bottom: LINE }, indent: { left: inset, right: inset } })
}

export function longVietnameseDate(value: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim())
  if (!m) return value
  const month = Number(m[2])
  return `ngày ${(m[1] ?? '').padStart(2, '0')} tháng ${month < 3 ? String(month).padStart(2, '0') : month} năm ${m[3]}`
}

const placeAndDate = (place: string, date: string): string => [place.trim(), longVietnameseDate(date).trim()].filter(Boolean).join(', ')

const aboutLine = (subject: string): string => (!subject.trim() || /^(?:v\/v|về việc)(?!\p{L})/iu.test(subject.trim()) ? subject.trim() : `V/v ${subject.trim()}`)

function memoFields(format: PageFormat, rows: [string, string][], a = mmToTwips(28)): Table {
  const width = textWidth(format)
  const cell = (size: number, p: Paragraph) => new TableCell({ width: { size, type: WidthType.DXA }, borders: NO_BORDERS, children: [p] })
  return new Table({
    width: { size: width, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    borders: NO_BORDERS,
    columnWidths: [a, width - a],
    rows: rows.map(([label, value]) => new TableRow({ children: [cell(a, line(format, label, { bold: true, after: 80 })), cell(width - a, line(format, value, { after: 80 }))] })),
  })
}

const LEFT_SHARE = 0.42

type Block = Paragraph | Table

const PRINTED = {
  'cong-van': ['parentOrg', 'org', 'number', 'subject', 'place', 'date', 'recipient', 'cc', 'signerTitle', 'signer'],
  'legal-memo': ['to', 'from', 'date', 're'],
  'consulting-memo': ['to', 'from', 'date'],
  plain: [],
} as const satisfies Record<string, readonly string[]>

const otherFields = ({ listed = [] }: DocxTemplate, layout: keyof typeof PRINTED): [string, string][] => {
  const printed: readonly string[] = PRINTED[layout]
  return listed.flatMap(({ id, name, value }) => (value.trim() && !printed.includes(id) ? [[`${name.trim().replace(/\s*:$/, '')}:`, value.trim()]] : []))
}

function fieldList(t: DocxTemplate, layout: keyof typeof PRINTED): Block[] {
  const rows = otherFields(t, layout)
  const gap = () => line(t.format, '', { emptySize: 6 })
  return rows.length ? [gap(), memoFields(t.format, rows, Math.min(mmToTwips(45), Math.round(textWidth(t.format) * 0.35))), gap()] : []
}

export type Layout = { before: Block[]; after: Block[]; numbering: PageNumbering }

function congVan(_title: string, t: DocxTemplate): Layout {
  const { format } = t
  const f = (k: string) => t.fields[k] ?? ''
  const width = textWidth(format)
  const leftWidth = Math.round(width * LEFT_SHARE)
  const C = AlignmentType.CENTER
  const header = columns(format, LEFT_SHARE, [
    ...(f('parentOrg') ? [line(format, f('parentOrg'), { align: C, size: 13, caps: true })] : []),
    line(format, f('org'), { align: C, size: 13, bold: true, caps: true }),
    f('parentOrg').trim() || f('org').trim() ? rule(format, leftWidth, 0.4) : line(format, ''),
    line(format, `Số: ${f('number')}`, { align: C, size: 13, before: 120 }),
    line(format, aboutLine(f('subject')), { align: C, size: 12, before: 120 }),
  ], [
    line(format, 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { align: C, size: 12, bold: true }),
    line(format, 'Độc lập - Tự do - Hạnh phúc', { align: C, size: 13, bold: true }),
    rule(format, width - leftWidth, 0.55),
    line(format, placeAndDate(f('place'), f('date')), { align: C, size: 13, italics: true, before: 120, emptySize: 13 }),
  ])
  const recipients = f('recipient').split('\n').map(r => r.trim()).filter(Boolean)
  const to = recipients.length > 1
    ? [line(format, 'Kính gửi:', { align: C, before: 240 }), ...recipients.map(r => line(format, `- ${r};`, { align: C }))]
    : [line(format, `Kính gửi: ${recipients[0] ?? ''}`, { align: C, before: 240, after: 240 })]
  const cc = f('cc').split('\n').map(c => c.trim()).filter(Boolean)
  const signature = columns(format, 0.45, [
    ...(cc.length ? [line(format, 'Nơi nhận:', { size: 12, bold: true, italics: true, before: 120 })] : []),
    ...cc.map(c => line(format, `- ${c}`, { size: 11 })),
  ], [
    line(format, f('signerTitle'), { align: C, size: 14, bold: true, caps: true, before: 120 }),
    line(format, '', { after: 1200 }),
    line(format, f('signer'), { align: C, size: 14, bold: true }),
  ])
  return { before: [header, ...to, ...fieldList(t, 'cong-van')], after: [signature], numbering: NUMBERING['cong-van'] }
}

function legalMemo(_title: string, t: DocxTemplate, language: DocumentLanguage): Layout {
  const { format } = t
  const words = MEMO_WORDS[language]
  const f = (k: string) => t.fields[k] ?? ''
  const C = AlignmentType.CENTER
  return {
    before: [
      line(format, words.legalMemo, { align: C, size: format.size + 2, bold: true, after: 120 }),
      ...(t.guidelines.includes('confidential') ? [line(format, words.confidential, { align: C, italics: true, after: 240 })] : []),
      memoFields(format, [[words.to, f('to')], [words.from, f('from')], [words.date, f('date')], [words.about, f('re')], ...otherFields(t, 'legal-memo')]),
      line(format, '', { border: { bottom: LINE }, after: 240 }),
    ],
    after: [],
    numbering: NUMBERING['legal-memo'],
  }
}

function consultingMemo(title: string, t: DocxTemplate, language: DocumentLanguage): Layout {
  const { format } = t
  const words = MEMO_WORDS[language]
  const f = (k: string) => t.fields[k] ?? ''
  return {
    before: [
      line(format, words.memo, { size: format.size - 1, bold: true, after: 60 }),
      line(format, title, { size: format.size + 5, bold: true, after: 200 }),
      memoFields(format, [[words.to, f('to')], [words.from, f('from')], [words.date, f('date')], ...otherFields(t, 'consulting-memo')]),
      line(format, '', { border: { bottom: LINE }, after: 200 }),
    ],
    after: [],
    numbering: NUMBERING['consulting-memo'],
  }
}

function plain(title: string, t: DocxTemplate): Layout {
  return { before: [line(t.format, title, { size: t.format.size + 7, bold: true, after: 240 }), ...fieldList(t, 'plain')], after: [], numbering: NUMBERING.plain }
}

const LAYOUTS: Readonly<Record<string, (title: string, t: DocxTemplate, language: DocumentLanguage) => Layout>> = { 'cong-van': congVan, 'legal-memo': legalMemo, 'consulting-memo': consultingMemo }

export function layoutFor(title: string, template: DocxTemplate, language: DocumentLanguage): Layout {
  return (LAYOUTS[template.layout] ?? plain)(clean(title), template, language)
}
