import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, LevelFormat, LineRuleType, Packer, PageNumber,
  Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType, type ISectionOptions,
} from 'docx'
import JSZip from 'jszip'
import { nfc } from '../../platform/whole.ts'
import { blockRuns, isWebHref, tableRuns, withoutControls, type Run } from './inline.ts'
import { HOUSE_LOOK, half, layoutFor, mmToTwips, textWidth, type DocxTemplate, type Layout } from './docxLayout.ts'
import { columnWidths, endsInTotal, keepsTogether, leadsInto, namesProject, numericColumns, openingOf, typeset, withoutTitle, type FormattedTable } from './docxText.ts'
import { documentLanguage, type DocumentLanguage } from './documentLanguage.ts'
import type { DocumentBody } from './model.ts'
import { LANGUAGE_MARK, fileNameFor, setDates, type ExportedFile, type ExportOptions } from './files.ts'

export type ExportableDocument = { title: string; project?: string | null; body: DocumentBody; template?: DocxTemplate | null; language?: DocumentLanguage | undefined }

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const MONO = 'Courier New'
const NONE = { style: BorderStyle.NONE, size: 0, color: 'auto' }
const INDENT = 360
const LIST_TYPES = new Set(['li', 'ol', 'check'])

const clean = (s: string) => withoutControls(nfc(s).replace(/\r\n?/g, '\n'))

type Child = TextRun | ExternalHyperlink
type Colors = {
  body: string
  title: string
  caption: string
  rule: string
  hair: string
  tableHead: { fill: string | null; text: string }
  link: string
  accent: string
  panel: string
}

const HOUSE_COLORS: Colors = { ...HOUSE_LOOK.colors, hair: HOUSE_LOOK.colors.rule }
const TEMPLATE_COLORS: Colors = { body: '000000', title: '000000', caption: '4A4D52', rule: '000000', hair: 'D5D8DC', tableHead: { fill: null, text: '000000' }, link: '1A6FB5', accent: '000000', panel: 'F3F4F5' }

function textRuns(text: string, marks: Omit<Run, 'text'> = {}, style?: string): TextRun[] {
  const cleaned = clean(text)
  return (marks.code ? cleaned : typeset(cleaned)).split('\n').map((line, i) => new TextRun({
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

function childrenOf(runs: Run[]): Child[] {
  return runs.flatMap<Child>(r => {
    if (r.href && isWebHref(r.href)) return [new ExternalHyperlink({ link: r.href, children: textRuns(r.text, r, 'Hyperlink') })]
    return textRuns(r.text, r)
  })
}

const inline = (b: { text: string; html?: string | undefined }) => childrenOf(blockRuns(b))

function table(source: FormattedTable, column: number, colors: Colors): Table {
  const { rows } = source
  const rule = { style: BorderStyle.SINGLE, size: 8, color: colors.rule }
  const hair = { style: BorderStyle.SINGLE, size: 4, color: colors.hair }
  const widths = columnWidths(rows, column)
  const right = numericColumns(rows)
  const last = rows.length - 1
  const total = endsInTotal(rows)
  const together = keepsTogether(rows)
  return new Table({
    width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: widths,
    borders: { top: rule, bottom: rule, left: NONE, right: NONE, insideHorizontal: hair, insideVertical: NONE },
    rows: tableRuns(source).map((row, r) => {
      const head = r === 0
      const strong = head || (total && r === last)
      return new TableRow({
        tableHeader: head,
        cantSplit: true,
        children: row.map((cell, c) => new TableCell({
          width: { size: widths[c] ?? 0, type: WidthType.DXA },
          margins: { top: 60, bottom: 60, left: 100, right: 100 },
          borders: head ? { bottom: rule } : total && r === last ? { top: rule } : {},
          ...(head && colors.tableHead.fill ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: colors.tableHead.fill } } : {}),
          children: [new Paragraph({
            style: head ? 'TableHead' : 'TableText',
            ...(head || (r < last && (together || r === 1 || r === last - 1)) ? { keepNext: true } : {}),
            ...(right[c] ? { alignment: AlignmentType.RIGHT } : {}),
            children: childrenOf(strong ? cell.map(run => ({ ...run, b: 1 })) : cell),
          })],
        })),
      })
    }),
  })
}

type BodyOptions = { column: number; firstLine: number; colors: Colors }

function body(blocks: DocumentBody, options: BodyOptions): (Paragraph | Table)[] {
  let list = 0
  return blocks.flatMap((b, i) => {
    const spacing = LIST_TYPES.has(blocks[i + 1]?.type ?? '') ? { after: 60 } : {}
    if (b.type === 'ol' && blocks[i - 1]?.type !== 'ol') list++
    switch (b.type) {
      case 'h': {
        const heading = b.level === 1 ? HeadingLevel.HEADING_1 : b.level === 3 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_2
        return [new Paragraph({ heading, children: inline(b) })]
      }
      case 'li': return [new Paragraph({ numbering: { reference: 'bullet', level: 0 }, spacing, children: inline(b) })]
      case 'ol': return [new Paragraph({ numbering: { reference: 'number', level: 0, instance: list }, spacing, children: inline(b) })]
      case 'check': return [new Paragraph({ numbering: { reference: b.done ? 'checkDone' : 'checkOpen', level: 0 }, spacing, children: inline(b) })]
      case 'quote': return [new Paragraph({ style: 'Quote', children: inline(b) })]
      case 'callout': return [new Paragraph({ style: 'Callout', children: inline(b) })]
      case 'code': return [new Paragraph({ style: 'Code', children: textRuns(b.text, { code: 1 }) })]
      case 'table': return [table(b, options.column, options.colors), new Paragraph({})]
      case 'issue': return [new Paragraph({ children: textRuns(`Issue ${b.ref}`) })]
      case 'doc': return [new Paragraph({ children: textRuns(`Document ${b.ref}`) })]
      case 'p': return [new Paragraph({ ...(leadsInto(b, blocks[i + 1]) ? { keepNext: true } : {}), ...(options.firstLine ? { indent: { firstLine: options.firstLine } } : {}), children: inline(b) })]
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
  paragraph: { after: number; line: number; alignment?: (typeof AlignmentType)['JUSTIFIED'] }
  title: number
  headings: [number, number, number]
  headingColors: readonly [string, string, string]
  page: { width: number; height: number; margin: { top: number; bottom: number; left: number; right: number; header: number; footer: number } }
  body: BodyOptions
  bullet: string
  pageNumber: { size: number; color: string; alignment: (typeof AlignmentType)['CENTER' | 'RIGHT'] }
}

const HOUSE: Look = {
  font: HOUSE_LOOK.font,
  size: half(HOUSE_LOOK.size),
  paragraph: { after: Math.round(HOUSE_LOOK.after * 20), line: Math.round(240 * HOUSE_LOOK.line) },
  title: half(HOUSE_LOOK.title),
  headings: [half(HOUSE_LOOK.headings[0]), half(HOUSE_LOOK.headings[1]), half(HOUSE_LOOK.headings[2])],
  headingColors: HOUSE_LOOK.headingColors,
  page: {
    width: mmToTwips(HOUSE_LOOK.width),
    height: mmToTwips(HOUSE_LOOK.height),
    margin: Object.fromEntries(Object.entries(HOUSE_LOOK.margins).map(([k, v]) => [k, mmToTwips(v)])) as Look['page']['margin'],
  },
  body: { column: mmToTwips(HOUSE_LOOK.width - HOUSE_LOOK.margins.left - HOUSE_LOOK.margins.right), firstLine: 0, colors: HOUSE_COLORS },
  bullet: '•',
  pageNumber: { size: half(HOUSE_LOOK.pageNumber.size), color: HOUSE_LOOK.pageNumber.color, alignment: AlignmentType.RIGHT },
}

function lookOf(template: DocxTemplate, layout: Layout): Look {
  const f = template.format
  const size = half(f.size)
  const header = layout.numbering.place === 'header'
  return {
    font: f.font,
    size,
    paragraph: { after: Math.round(f.after * 20), line: Math.round(240 * f.line), ...(f.align === 'justify' ? { alignment: AlignmentType.JUSTIFIED } : {}) },
    title: half(f.size + 7),
    headings: [size, size, size],
    headingColors: ['000000', '000000', '000000'],
    page: {
      width: mmToTwips(f.width),
      height: mmToTwips(f.height),
      margin: { top: mmToTwips(f.margins.top), bottom: mmToTwips(f.margins.bottom), left: mmToTwips(f.margins.left), right: mmToTwips(f.margins.right), header: mmToTwips(10), footer: mmToTwips(10) },
    },
    body: { column: textWidth(f), firstLine: mmToTwips(f.indent), colors: TEMPLATE_COLORS },
    bullet: header ? '-' : '•',
    pageNumber: { size: header ? size : size - 2, color: '000000', alignment: AlignmentType.CENTER },
  }
}

function pageNumber(look: Look): Paragraph {
  return new Paragraph({ alignment: look.pageNumber.alignment, spacing: { after: 0 }, children: [new TextRun({ children: [PageNumber.CURRENT], font: look.font, size: look.pageNumber.size, color: look.pageNumber.color })] })
}

function runningHeader(look: Look, title: string): Paragraph {
  return new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { after: 0 }, children: [new TextRun({ text: title, font: look.font, size: 16, color: look.body.colors.caption })] })
}

function openingOfPage(look: Look, title: string, facts: DocumentBody, project: string): Paragraph[] {
  const lines = [...facts.map(b => ('text' in b ? inline({ text: b.text ?? '', html: 'html' in b ? b.html : undefined }) : [])), ...(project ? [textRuns(project)] : [])]
  const rule = { style: BorderStyle.SINGLE, size: 8, color: look.body.colors.rule, space: 8 }
  return [
    new Paragraph({ heading: HeadingLevel.TITLE, children: textRuns(title) }),
    ...lines.map((children, i) => new Paragraph({ style: 'Opening', ...(i === lines.length - 1 ? { spacing: { after: 240 }, border: { bottom: rule } } : {}), children })),
  ]
}

function sections(document: ExportableDocument, look: Look, layout: Layout | null): ISectionOptions[] {
  const title = clean(document.title)
  const blocks = withoutTitle(document.body, title)
  const page = { size: { width: look.page.width, height: look.page.height }, margin: look.page.margin }
  const footer = () => new Footer({ children: [pageNumber(look)] })
  if (layout) {
    return [{
      properties: { page, ...(!layout.numbering.firstPage ? { titlePage: true } : {}) },
      ...(layout.numbering.place === 'header'
        ? { headers: { default: new Header({ children: [pageNumber(look)] }), first: new Header({ children: [] }) } }
        : { footers: { default: footer() } }),
      children: [...layout.before, ...body(blocks, look.body), ...layout.after],
    }]
  }
  if (!title) return [{ properties: { page }, footers: { default: footer() }, children: body(blocks, look.body) }]
  const { opening, rest } = openingOf(blocks)
  const project = clean(document.project ?? '').trim()
  return [{
    properties: { page, titlePage: true },
    headers: { default: new Header({ children: [runningHeader(look, title)] }), first: new Header({ children: [] }) },
    footers: { default: footer(), first: footer() },
    children: [...openingOfPage(look, title, opening, namesProject(title, opening, project) ? '' : project), ...body(rest, look.body)],
  }]
}

export const languageOf = (document: ExportableDocument): DocumentLanguage =>
  document.language ?? documentLanguage({ ...document.template, title: document.title, body: document.body })

function build(document: ExportableDocument): Document {
  const language = languageOf(document)
  const title = clean(document.title)
  const template = document.template ?? null
  const layout = template ? layoutFor(title, template, language) : null
  const look = template && layout ? lookOf(template, layout) : HOUSE
  const { colors } = look.body
  const heading = (size: number, color: string, before: number, outlineLevel?: number) => ({
    run: { font: look.font, size, bold: true, color },
    paragraph: { spacing: { before, after: 120, line: 240, lineRule: LineRuleType.AUTO }, keepNext: true, keepLines: true, ...(outlineLevel !== undefined ? { outlineLevel } : {}) },
  })
  return new Document({
    title,
    creator: 'Legan',
    lastModifiedBy: 'Legan',
    styles: {
      default: {
        document: {
          run: { font: look.font, size: look.size, color: colors.body, language: { value: LANGUAGE_MARK[language] } },
          paragraph: { spacing: { after: look.paragraph.after, line: look.paragraph.line, lineRule: LineRuleType.AUTO }, ...(look.paragraph.alignment ? { alignment: look.paragraph.alignment } : {}) },
        },
        title: heading(look.title, colors.title, 0),
        heading1: heading(look.headings[0], look.headingColors[0], 360, 0),
        heading2: heading(look.headings[1], look.headingColors[1], 280, 1),
        heading3: heading(look.headings[2], look.headingColors[2], 200, 2),
        hyperlink: { run: { color: colors.link, underline: {} } },
      },
      paragraphStyles: [
        { id: 'Opening', name: 'Opening', basedOn: 'Normal', next: 'Normal', run: { color: colors.caption }, paragraph: { spacing: { after: 0 } } },
        {
          id: 'Quote', name: 'Quote', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { italics: true, color: colors.caption },
          paragraph: { indent: { left: INDENT * 2 }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: colors.hair, space: 8 } } },
        },
        {
          id: 'Callout', name: 'Callout', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          paragraph: {
            indent: { left: INDENT, right: INDENT },
            shading: { type: ShadingType.CLEAR, color: 'auto', fill: colors.panel },
            border: { left: { style: BorderStyle.SINGLE, size: 24, color: colors.accent, space: 8 } },
          },
        },
        {
          id: 'Code', name: 'Code', basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run: { font: MONO, size: 19 },
          paragraph: { spacing: { line: 240, lineRule: LineRuleType.AUTO }, indent: { left: INDENT / 2, right: INDENT / 2 }, shading: { type: ShadingType.CLEAR, color: 'auto', fill: colors.panel } },
        },
        { id: 'TableText', name: 'Table Text', basedOn: 'Normal', run: { size: look.size - 2 }, paragraph: { alignment: AlignmentType.LEFT, spacing: { after: 0, line: 240, lineRule: LineRuleType.AUTO } } },
        { id: 'TableHead', name: 'Table Head', basedOn: 'TableText', run: { bold: true, color: colors.tableHead.text } },
      ],
    },
    numbering: {
      config: [
        { reference: 'bullet', levels: [bulletLevel(look.bullet)] },
        { reference: 'checkOpen', levels: [bulletLevel('☐')] },
        { reference: 'checkDone', levels: [bulletLevel('☑')] },
        {
          reference: 'number',
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: INDENT * 2, hanging: INDENT } } } }],
        },
      ],
    },
    sections: sections(document, look, layout),
  })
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
