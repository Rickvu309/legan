import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, HeadingLevel, LineRuleType,
  Packer, PageNumber, Paragraph, ShadingType, TabStopType, Table, TableCell, TableLayoutType,
  TableRow, TextRun, WidthType,
} from 'docx'
import type { IParagraphOptions } from 'docx'
import type { TableContent, TextContent, documentContent } from './documentPages.ts'
import { columnWidths, endsInTotal, numericColumns, typeset } from './docxText.ts'
import { houseLook, pageSetup } from './pageLook.ts'
import type { TextStyle } from './pageLook.ts'
import { cellRuns } from './tableCells.ts'
import type { Marks, Run } from './richText.ts'
import { fileTitle, saveFile } from './saveFile.ts'

const { look: { colors, number }, paper, column, types } = pageSetup(houseLook)
const twips = (pt: number) => Math.round(pt * 20)
const margin = twips(paper.margins.left)
const mono = 'Courier New'
const run = (text: string, style: Pick<TextStyle, 'size'> & Partial<TextStyle>, marks: Marks = {}) => new TextRun({
  text, font: marks.code ? mono : style.font || paper.font, size: Math.round(style.size * (marks.code ? 1.8 : 2)),
  bold: !!(style.bold || marks.b), strike: !!marks.s, italics: !!(style.italic || marks.i), color: (marks.href ? colors.link : style.color?.slice(1)) || colors.body,
  ...(marks.u || marks.href ? { underline: {} } : {}),
})

const headings: Partial<Record<string, IParagraphOptions['heading']>> = { title: HeadingLevel.TITLE, h1: HeadingLevel.HEADING_1, h: HeadingLevel.HEADING_2, h3: HeadingLevel.HEADING_3 }
const panel = { shading: { type: ShadingType.CLEAR, color: 'auto', fill: colors.panel } }
const looks: Partial<Record<string, Pick<IParagraphOptions, 'border' | 'shading'>>> = {
  quote: { border: { left: { style: BorderStyle.SINGLE, size: 12, color: colors.hair, space: 8 } } },
  callout: { ...panel, border: { left: { style: BorderStyle.SINGLE, size: 24, color: colors.accent, space: 8 } } },
  code: panel,
}

function paragraph(b: (TextContent & { header?: undefined }) | { type: 'cell'; header: boolean; right: boolean; text: string; mark?: undefined; runs?: Run[] }) {
  const style = { ...types[b.type], bold: types[b.type].bold || b.header }
  const heading = headings[b.type]
  const left = twips(style.indent || 0), right = twips(style.right || 0)
  const words = b.type === 'code' ? (text: string) => text : typeset
  const children: (TextRun | ExternalHyperlink)[] = b.mark ? [run(b.mark + '\t', style)] : []
  for (const r of b.runs || [{ text: b.text || '' }]) r.text.split('\n').forEach((line, i) => {
    if (i) children.push(new TextRun({ break: 1 }))
    if (!line) return
    const text = run(words(line), style, r)
    children.push(/^(https?:|mailto:)/i.test(r.href || '') ? new ExternalHyperlink({ link: r.href as string, children: [text] }) : text)
  })
  return new Paragraph({
    ...('right' in b && b.right ? { alignment: AlignmentType.RIGHT } : {}),
    heading, keepNext: !!heading, widowControl: true,
    spacing: { before: twips(style.before), after: twips(style.after), line: twips(style.line), lineRule: LineRuleType.EXACT },
    ...(b.mark ? { indent: { left, hanging: 360 }, tabStops: [{ type: TabStopType.LEFT, position: left }] }
      : left || right ? { indent: { left, right } } : {}),
    ...looks[b.type],
    children,
  })
}

function table(b: TableContent) {
  const rule = { style: BorderStyle.SINGLE, size: 8, color: colors.rule }, hair = { style: BorderStyle.SINGLE, size: 4, color: colors.hair }
  const none = { style: BorderStyle.NONE, size: 0, color: 'auto' }
  const widths = columnWidths(b.rows, twips(column)), right = numericColumns(b.rows)
  const last = b.rows.length - 1, total = endsInTotal(b.rows)
  const cells = cellRuns(b)
  return new Table({
    width: { size: widths.reduce((sum, w) => sum + w, 0), type: WidthType.DXA }, layout: TableLayoutType.FIXED,
    columnWidths: widths,
    borders: { top: rule, bottom: rule, left: none, right: none, insideHorizontal: hair, insideVertical: none },
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    rows: b.rows.map((row, i) => new TableRow({
      tableHeader: i === 0, cantSplit: true,
      children: row.map((text, c) => new TableCell({
        width: { size: widths[c]!, type: WidthType.DXA },
        borders: i === 0 ? { bottom: rule } : total && i === last ? { top: rule } : {},
        ...(i === 0 && colors.tableHead.fill ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: colors.tableHead.fill } } : {}),
        children: [paragraph({ type: 'cell', header: i === 0 || (total && i === last), right: right[c]!, text, runs: cells(i, c) })],
      })),
    })),
  })
}

const leftOut = (alt: string) => ['Picture left out. Open this document in Legan to see it.', alt.trim() && `It shows: ${alt.trim()}`].filter(Boolean).join(' ')

export async function saveWord(content: ReturnType<typeof documentContent>) {
  const footer = new Footer({ children: [new Paragraph({
    alignment: AlignmentType.RIGHT,
    children: [new TextRun({ children: [PageNumber.CURRENT], font: paper.font, size: 2 * number.size, color: number.color })],
  })] })
  const doc = new Document({
    title: content.title, creator: content.workspace,
    sections: [{
      properties: { page: {
        size: { width: twips(paper.width), height: twips(paper.height) },
        margin: { left: margin, top: margin, bottom: margin, right: margin, footer: twips(number.edge * 72 / 25.4) },
      } },
      footers: { default: footer },
      children: content.blocks.flatMap(b => b.type === 'picture' ? [paragraph({ id: b.id, type: 'p', text: leftOut(b.alt) })] : b.type === 'table' ? [table(b), new Paragraph({ spacing: { after: twips(types.p.after) } })] : [paragraph(b)]),
    }],
  })
  saveFile(await Packer.toBlob(doc), fileTitle(content.title) + '.docx')
}
