import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, LevelFormat, LineRuleType, Packer, PageNumber,
  Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
} from 'docx'
import JSZip from 'jszip'
import { blockRuns, isWebHref, nfc, withoutControls, type Run } from './inline.ts'
import { HOUSE_LOOK, half, layoutFor, mmToTwips, textWidth, type DocxTemplate } from './docxLayout.ts'
import type { DocumentBody } from './model.ts'
import { fileNameFor, setDates, type ExportedFile, type ExportOptions } from './files.ts'

export type ExportableDocument = { title: string; body: DocumentBody; template?: DocxTemplate | null }

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const MONO = 'Courier New'
const LANG = 'vi-VN'
const INK = '202124'
const INDENT = 360
const LIST_SPACING = { after: 60 }

const clean = (s: string) => withoutControls(nfc(s).replace(/\r\n?/g, '\n'))

type Child = TextRun | ExternalHyperlink

function textRuns(text: string, marks: Omit<Run, 'text'> = {}, style?: string): TextRun[] {
  return clean(text).split('\n').map((line, i) => new TextRun({
    text: line,
    ...(i ? { break: 1 } : {}),
    ...(style ? { style } : {}),
    ...(marks.b ? { bold: true } : {}),
    ...(marks.i ? { italics: true } : {}),
    ...(marks.u ? { underline: {} } : {}),
    ...(marks.s ? { strike: true } : {}),
    ...(marks.code ? { font: MONO } : {}),
  }))
}

function inline(b: { text: string; html?: string | undefined }): Child[] {
  return blockRuns(b).flatMap<Child>(r => {
    if (r.href && isWebHref(r.href)) return [new ExternalHyperlink({ link: r.href, children: textRuns(r.text, r, 'Hyperlink') })]
    return textRuns(r.text, r)
  })
}

function table(rows: string[][], column: number): Table {
  const width = rows[0]?.length ?? 1
  const col = Math.floor(column / width)
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'CDCFD2' }
  return new Table({
    width: { size: col * width, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: Array<number>(width).fill(col),
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: rows.map((row, r) => new TableRow({
      tableHeader: r === 0,
      children: row.map(cell => new TableCell({
        width: { size: col, type: WidthType.DXA },
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        ...(r === 0 ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F5' } } : {}),
        children: [new Paragraph({ style: 'TableText', children: textRuns(cell, r === 0 ? { b: 1 } : {}) })],
      })),
    })),
  })
}

type BodyOptions = { column: number; firstLine: number }

function body(blocks: DocumentBody, options: BodyOptions): (Paragraph | Table)[] {
  let list = 0
  return blocks.flatMap((b, i) => {
    if (b.type === 'ol' && blocks[i - 1]?.type !== 'ol') list++
    switch (b.type) {
      case 'h': {
        const heading = b.level === 1 ? HeadingLevel.HEADING_1 : b.level === 3 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_2
        return [new Paragraph({ heading, children: inline(b) })]
      }
      case 'li': return [new Paragraph({ numbering: { reference: 'bullet', level: 0 }, spacing: LIST_SPACING, children: inline(b) })]
      case 'ol': return [new Paragraph({ numbering: { reference: 'number', level: 0, instance: list }, spacing: LIST_SPACING, children: inline(b) })]
      case 'check': return [new Paragraph({ numbering: { reference: b.done ? 'checkDone' : 'checkOpen', level: 0 }, spacing: LIST_SPACING, children: inline(b) })]
      case 'quote': return [new Paragraph({ style: 'Quote', children: inline(b) })]
      case 'callout': return [new Paragraph({ style: 'Callout', children: inline(b) })]
      case 'code': return [new Paragraph({ style: 'Code', children: textRuns(b.text) })]
      case 'table': return [table(b.rows, options.column), new Paragraph({})]
      case 'issue': return [new Paragraph({ children: textRuns(`Issue ${b.ref}`) })]
      case 'doc': return [new Paragraph({ children: textRuns(`Document ${b.ref}`) })]
      case 'p': return [new Paragraph({ ...(options.firstLine ? { indent: { firstLine: options.firstLine } } : {}), children: inline(b) })]
    }
  })
}

const bulletLevel = (text: string) => ({
  level: 0, format: LevelFormat.BULLET, text, alignment: AlignmentType.LEFT,
  style: { paragraph: { indent: { left: INDENT * 2, hanging: INDENT } } },
})

type Look = {
  font: string
  size: number
  color: string
  paragraph: { after: number; line: number; alignment?: (typeof AlignmentType)['JUSTIFIED'] }
  headings: [number, number, number]
  page: { width: number; height: number; margin: { top: number; bottom: number; left: number; right: number; header: number; footer: number } }
  body: BodyOptions
}

const HOUSE: Look = {
  font: HOUSE_LOOK.font,
  size: half(HOUSE_LOOK.size),
  color: INK,
  paragraph: { after: Math.round(HOUSE_LOOK.after * 20), line: Math.round(240 * HOUSE_LOOK.line) },
  headings: [half(HOUSE_LOOK.headings[0]), half(HOUSE_LOOK.headings[1]), half(HOUSE_LOOK.headings[2])],
  page: {
    width: mmToTwips(HOUSE_LOOK.width),
    height: mmToTwips(HOUSE_LOOK.height),
    margin: Object.fromEntries(Object.entries(HOUSE_LOOK.margins).map(([k, v]) => [k, mmToTwips(v)])) as Look['page']['margin'],
  },
  body: { column: mmToTwips(HOUSE_LOOK.width - HOUSE_LOOK.margins.left - HOUSE_LOOK.margins.right), firstLine: 0 },
}

function lookOf(template: DocxTemplate): Look {
  const f = template.format
  const size = half(f.size)
  return {
    font: f.font,
    size,
    color: '000000',
    paragraph: { after: Math.round(f.after * 20), line: Math.round(240 * f.line), ...(f.align === 'justify' ? { alignment: AlignmentType.JUSTIFIED } : {}) },
    headings: [size, size, size],
    page: {
      width: mmToTwips(f.width),
      height: mmToTwips(f.height),
      margin: { top: mmToTwips(f.margins.top), bottom: mmToTwips(f.margins.bottom), left: mmToTwips(f.margins.left), right: mmToTwips(f.margins.right), header: mmToTwips(10), footer: mmToTwips(10) },
    },
    body: { column: textWidth(f), firstLine: mmToTwips(f.indent) },
  }
}

function build(document: ExportableDocument): Document {
  const title = clean(document.title)
  const template = document.template ?? null
  const look = template ? lookOf(template) : HOUSE
  const layout = template ? layoutFor(title, template) : null
  const heading = (size: number, before: number, outlineLevel?: number) => ({
    run: { font: look.font, size, bold: true, color: look.color },
    paragraph: { spacing: { before, after: 80, line: 240, lineRule: LineRuleType.AUTO }, keepNext: true, keepLines: true, ...(outlineLevel !== undefined ? { outlineLevel } : {}) },
  })
  return new Document({
    title,
    creator: 'Legan',
    lastModifiedBy: 'Legan',
    styles: {
      default: {
        document: {
          run: { font: look.font, size: look.size, color: look.color, language: { value: LANG } },
          paragraph: { spacing: { after: look.paragraph.after, line: look.paragraph.line, lineRule: LineRuleType.AUTO }, ...(look.paragraph.alignment ? { alignment: look.paragraph.alignment } : {}) },
        },
        title: heading(half(HOUSE_LOOK.title), 0),
        heading1: heading(look.headings[0], 320, 0),
        heading2: heading(look.headings[1], 280, 1),
        heading3: heading(look.headings[2], 240, 2),
        hyperlink: { run: { color: '1A6FB5', underline: {} } },
      },
      paragraphStyles: [
        {
          id: 'Quote', name: 'Quote', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { italics: true, color: '4A4D52' },
          paragraph: { indent: { left: INDENT * 2 }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'CDCFD2', space: 8 } } },
        },
        {
          id: 'Callout', name: 'Callout', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          paragraph: {
            indent: { left: INDENT, right: INDENT },
            shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F5' },
            border: Object.fromEntries((['top', 'bottom', 'left', 'right'] as const).map(k => [k, { style: BorderStyle.SINGLE, size: 4, color: 'E4E6E9', space: 4 }])),
          },
        },
        {
          id: 'Code', name: 'Code', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { font: MONO, size: 19 },
          paragraph: { spacing: { line: 240 }, indent: { left: INDENT / 2, right: INDENT / 2 }, shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F5' } },
        },
        { id: 'TableText', name: 'Table Text', basedOn: 'Normal', run: { size: 20 }, paragraph: { spacing: { after: 0, line: 240 } } },
      ],
    },
    numbering: {
      config: [
        { reference: 'bullet', levels: [bulletLevel('•')] },
        { reference: 'checkOpen', levels: [bulletLevel('☐')] },
        { reference: 'checkDone', levels: [bulletLevel('☑')] },
        {
          reference: 'number',
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: INDENT * 2, hanging: INDENT } } } }],
        },
      ],
    },
    sections: [{
      properties: { page: { size: { width: look.page.width, height: look.page.height }, margin: look.page.margin }, ...(layout && !layout.numbering.firstPage ? { titlePage: true } : {}) },
      ...(layout?.numbering.place === 'header'
        ? { headers: { default: new Header({ children: [pageNumber(look)] }), first: new Header({ children: [] }) } }
        : { footers: { default: new Footer({ children: [pageNumber(look)] }) } }),
      children: layout
        ? [...layout.before, ...body(document.body, look.body), ...layout.after]
        : [
          ...(title && !opensWithTitle(document.body, title) ? [new Paragraph({ heading: HeadingLevel.TITLE, children: textRuns(title) })] : []),
          ...body(document.body, look.body),
        ],
    }],
  })
}

function pageNumber(look: Look): Paragraph {
  const run = look === HOUSE ? { size: half(HOUSE_LOOK.pageNumber.size), color: HOUSE_LOOK.pageNumber.color } : { font: look.font, size: look.size - 2 }
  return new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], ...run })] })
}

function opensWithTitle(blocks: DocumentBody, title: string): boolean {
  const first = blocks.find(b => b.type !== 'p' || b.text.trim())
  return first?.type === 'h' && clean(first.text).trim().toLowerCase() === title.trim().toLowerCase()
}

export async function exportDocx(document: ExportableDocument, options: ExportOptions = {}): Promise<ExportedFile> {
  let bytes: Uint8Array = new Uint8Array(await Packer.toBuffer(build(document)))
  if (options.at) {
    const zip = await JSZip.loadAsync(bytes)
    await setDates(zip, options.at)
    bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: DOCX_TYPE })
  }
  return { fileName: fileNameFor(document.title, 'Untitled', 'docx'), contentType: DOCX_TYPE, bytes }
}
