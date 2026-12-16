// Word export for documents made from a template (Settings, Templates). Each template sets the page, margins, type and the
// header and signature layout. Only the `docx` package is imported, so Node can test it.
import {
  AlignmentType, BorderStyle, Document, Footer, Header, LineRuleType, Packer, PageNumber,
  Paragraph, Table, TableBorders, TableCell, TableLayoutType, TableRow, TabStopType, TextRun, WidthType,
} from 'docx'
import { listNumbers, longVietnameseDate } from './documentBlocks.js'

export const mmToTwips = mm => Math.round(mm * 1440 / 25.4)
const half = pt => Math.round(pt * 2)
const NO_BORDERS = TableBorders.NONE
const LINE = { style: BorderStyle.SINGLE, size: 6, color: '000000' }

function page(format) {
  const m = format.margins
  return {
    size: { width: mmToTwips(format.width), height: mmToTwips(format.height) },
    margin: { top: mmToTwips(m.top), bottom: mmToTwips(m.bottom), left: mmToTwips(m.left), right: mmToTwips(m.right), header: mmToTwips(10), footer: mmToTwips(10) },
  }
}

// Text runs for one line in the template's font. `opts` adds size, bold, italics or caps.
const runs = (format, text, opts = {}) => String(text).split('\n').map((line, i) => new TextRun({
  text: line, break: i ? 1 : undefined, font: format.font, size: half(opts.size || format.size),
  bold: opts.bold, italics: opts.italics, allCaps: opts.caps,
}))

function line(format, text, opts = {}) {
  return new Paragraph({
    alignment: opts.align || AlignmentType.LEFT,
    spacing: { before: opts.before || 0, after: opts.after ?? 0, line: 240, lineRule: LineRuleType.AUTO },
    indent: opts.indent,
    border: opts.border,
    children: text === '' ? [] : runs(format, text, opts),
  })
}

function body(format, blocks) {
  const numbers = listNumbers(blocks)
  const align = format.align === 'justify' ? AlignmentType.JUSTIFIED : AlignmentType.LEFT
  const spacing = { after: format.after * 20, line: Math.round(240 * format.line), lineRule: LineRuleType.AUTO }
  return blocks.flatMap((b, i) => {
    if (b.type === 'table') return [table(format, b.rows), line(format, '', { after: format.after * 20 })]
    if (b.type === 'h') {
      return [new Paragraph({ keepNext: true, spacing: { ...spacing, before: 160 }, children: runs(format, b.text, { bold: true }) })]
    }
    if (b.type === 'li' || b.type === 'ol') {
      const mark = b.type === 'ol' ? numbers[i] + '.' : '-'
      return [new Paragraph({
        alignment: align, spacing, indent: { left: mmToTwips(6 + format.indent), hanging: mmToTwips(6) },
        children: runs(format, mark + '\t' + b.text),
        tabStops: [{ type: TabStopType.LEFT, position: mmToTwips(6 + format.indent) }],
      })]
    }
    if (!b.text) return [line(format, '', { after: spacing.after })]
    return [new Paragraph({ alignment: align, spacing, indent: format.indent ? { firstLine: mmToTwips(format.indent) } : undefined, children: runs(format, b.text) })]
  })
}

function textWidth(format) {
  return mmToTwips(format.width - format.margins.left - format.margins.right)
}

function table(format, rows) {
  const width = textWidth(format)
  const col = Math.floor(width / rows[0].length)
  const border = { style: BorderStyle.SINGLE, size: 4, color: '808080' }
  return new Table({
    width: { size: width, type: WidthType.DXA }, layout: TableLayoutType.FIXED,
    columnWidths: rows[0].map(() => col),
    borders: Object.fromEntries(['top', 'left', 'bottom', 'right', 'insideHorizontal', 'insideVertical'].map(k => [k, border])),
    rows: rows.map((row, r) => new TableRow({
      tableHeader: r === 0,
      children: row.map(text => new TableCell({
        width: { size: col, type: WidthType.DXA },
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        children: [line(format, text, { size: format.size - 1, bold: r === 0 })],
      })),
    })),
  })
}

// A two-column layout table without borders, for headers and signatures.
function columns(format, ratio, left, right) {
  const width = textWidth(format)
  const a = Math.round(width * ratio), b = width - a
  const cell = (children, size) => new TableCell({ width: { size, type: WidthType.DXA }, borders: NO_BORDERS, children: children.length ? children : [line(format, '')] })
  return new Table({
    width: { size: width, type: WidthType.DXA }, layout: TableLayoutType.FIXED, borders: NO_BORDERS,
    columnWidths: [a, b],
    rows: [new TableRow({ children: [cell(left, a), cell(right, b)] })],
  })
}

// A short centered rule under a heading line: the paragraph is narrowed with indents, then gets a bottom border.
const rule = (format, colWidth, share) => {
  const inset = Math.round(colWidth * (1 - share) / 2)
  return line(format, '', { size: 4, border: { bottom: LINE }, indent: { left: inset, right: inset } })
}

function congVan(doc, format) {
  const f = doc.fields || {}
  const width = textWidth(format)
  const leftWidth = Math.round(width * 0.4), rightWidth = width - leftWidth
  const C = AlignmentType.CENTER
  const header = columns(format, 0.4, [
    ...(f.parentOrg ? [line(format, f.parentOrg, { align: C, size: 13, caps: true })] : []),
    line(format, f.org, { align: C, size: 13, bold: true, caps: true }),
    rule(format, leftWidth, 0.4),
    line(format, 'Số: ' + (f.number || ''), { align: C, size: 13, before: 120 }),
    line(format, f.subject, { align: C, size: 12, before: 60 }),
  ], [
    line(format, 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { align: C, size: 12, bold: true }),
    line(format, 'Độc lập - Tự do - Hạnh phúc', { align: C, size: 13, bold: true }),
    rule(format, rightWidth, 0.55),
    line(format, `${f.place || ''}, ${longVietnameseDate(f.date)}`, { align: C, size: 14, italics: true, before: 120 }),
  ])
  const recipients = String(f.recipient || '').split('\n').filter(Boolean)
  const to = recipients.length > 1
    ? [line(format, 'Kính gửi:', { align: C, before: 240, after: 0 }), ...recipients.map(r => line(format, '- ' + r + ';', { align: C }))]
    : [line(format, 'Kính gửi: ' + (recipients[0] || ''), { align: C, before: 240, after: 240 })]
  const cc = String(f.cc || '').split('\n').filter(Boolean)
  const signature = columns(format, 0.45, [
    line(format, 'Nơi nhận:', { size: 12, bold: true, italics: true, before: 120 }),
    ...cc.map(c => line(format, '- ' + c, { size: 11 })),
  ], [
    line(format, f.signerTitle, { align: C, size: 14, bold: true, caps: true, before: 120 }),
    line(format, '', { after: 1200 }),
    line(format, f.signer, { align: C, size: 14, bold: true }),
  ])
  return { children: [header, ...to, ...body(format, doc.blocks), signature], firstPageNumber: false }
}

function memoFields(format, rows) {
  const width = textWidth(format)
  const a = mmToTwips(28)
  return new Table({
    width: { size: width, type: WidthType.DXA }, layout: TableLayoutType.FIXED, borders: NO_BORDERS,
    columnWidths: [a, width - a],
    rows: rows.map(([label, value]) => new TableRow({ children: [
      new TableCell({ width: { size: a, type: WidthType.DXA }, borders: NO_BORDERS, children: [line(format, label, { bold: true, after: 80 })] }),
      new TableCell({ width: { size: width - a, type: WidthType.DXA }, borders: NO_BORDERS, children: [line(format, value || '', { after: 80 })] }),
    ] })),
  })
}

function legalMemo(doc, format) {
  const f = doc.fields || {}
  const confidential = (doc.guidelines || []).includes('confidential')
  return { children: [
    line(format, 'BẢN GHI NHỚ PHÁP LÝ', { align: AlignmentType.CENTER, size: format.size + 2, bold: true, after: 120 }),
    ...(confidential ? [line(format, 'Bảo mật, đặc quyền luật sư và khách hàng', { align: AlignmentType.CENTER, italics: true, after: 240 })] : []),
    memoFields(format, [['Gửi:', f.to], ['Từ:', f.from], ['Ngày:', f.date], ['V/v:', f.re]]),
    line(format, '', { border: { bottom: LINE }, after: 240 }),
    ...body(format, doc.blocks),
  ] }
}

function consultingMemo(doc, format) {
  const f = doc.fields || {}
  return { children: [
    line(format, 'GHI NHỚ', { size: format.size - 1, bold: true, after: 60 }),
    line(format, doc.title, { size: format.size + 5, bold: true, after: 200 }),
    memoFields(format, [['Gửi:', f.to], ['Từ:', f.from], ['Ngày:', f.date]]),
    line(format, '', { border: { bottom: LINE }, after: 200 }),
    ...body(format, doc.blocks),
  ] }
}

function plain(doc, format) {
  return { children: [line(format, doc.title, { size: format.size + 7, bold: true, after: 240 }), ...body(format, doc.blocks)] }
}

const LAYOUTS = { 'cong-van': congVan, 'legal-memo': legalMemo, 'consulting-memo': consultingMemo }

export function buildDocx(doc, template) {
  const format = template.format
  const { children, firstPageNumber = true } = (LAYOUTS[template.layout || template.id] || plain)(doc, format)
  const number = new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ children: [PageNumber.CURRENT], font: format.font, size: half(format.size - 1) })],
  })
  // Nghị định 30 numbers pages in the header from page 2. Memos number every page in the footer.
  const numbering = (template.layout || template.id) === 'cong-van'
    ? { headers: { default: new Header({ children: [number] }), first: new Header({ children: [] }) } }
    : { footers: { default: new Footer({ children: [number] }) } }
  return new Document({
    title: doc.title,
    creator: 'Legan',
    styles: { default: { document: { run: { font: format.font, size: half(format.size) } } } },
    sections: [{
      properties: { page: page(format), titlePage: !firstPageNumber },
      ...numbering,
      children,
    }],
  })
}

export const docxFileName = doc => (doc.title || 'Untitled').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) + '.docx'

export const docxBlob = (doc, template) => Packer.toBlob(buildDocx(doc, template))
export const docxBuffer = (doc, template) => Packer.toBuffer(buildDocx(doc, template))

export async function downloadDocx(doc, template) {
  const url = URL.createObjectURL(await docxBlob(doc, template))
  const link = document.createElement('a')
  link.href = url
  link.download = docxFileName(doc)
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
