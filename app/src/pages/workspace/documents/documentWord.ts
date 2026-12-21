import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, LineRuleType,
  Packer, PageNumber, Paragraph, ShadingType, TabStopType, Table, TableCell, TableLayoutType,
  TableRow, TextRun, WidthType,
} from 'docx'
import type { IParagraphOptions } from 'docx'
import { paper, column, types } from './documentPages.ts'
import type { TableContent, TextContent, TextStyle, documentContent } from './documentPages.ts'
import type { Marks } from './richText.ts'
import { fileTitle, saveFile } from './saveFile.ts'

const twips = (pt: number) => Math.round(pt * 20)
const margin = twips(paper.margin)
const right = { type: TabStopType.RIGHT, position: twips(column) }
const mono = 'Courier New'
const run = (text: string, style: Pick<TextStyle, 'size'> & Partial<TextStyle>, marks: Marks = {}) => new TextRun({
  text, font: marks.code ? mono : style.font || paper.font, size: Math.round(style.size * (marks.code ? 1.8 : 2)),
  bold: !!(style.bold || marks.b), italics: !!marks.i, strike: !!marks.s, color: style.color || '202124',
  ...(marks.u || marks.href ? { underline: {} } : {}),
})

const headings: Partial<Record<string, IParagraphOptions['heading']>> = { title: HeadingLevel.TITLE, h1: HeadingLevel.HEADING_1, h: HeadingLevel.HEADING_2, h3: HeadingLevel.HEADING_3 }
const box = (color: string) => Object.fromEntries(['top', 'bottom', 'left', 'right'].map(k => [k, { style: BorderStyle.SINGLE, size: 4, color, space: 4 }]))
const looks: Partial<Record<string, Pick<IParagraphOptions, 'border' | 'shading'>>> = {
  quote: { border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'CDCFD2', space: 8 } } },
  callout: { border: box('E4E6E9'), shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F5' } },
  code: { border: box('E4E6E9'), shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F3F4F5' } },
}

function paragraph(b: (TextContent & { header?: undefined }) | { type: 'cell'; header: boolean; text: string; mark?: undefined; runs?: undefined }) {
  const style = { ...types[b.type], bold: types[b.type].bold || b.header }
  const heading = headings[b.type]
  const left = twips(style.indent || 0), right = twips(style.right || 0)
  const children: (TextRun | ExternalHyperlink)[] = b.mark ? [run(b.mark + '\t', style)] : []
  for (const r of b.runs || [{ text: b.text || '' }]) r.text.split('\n').forEach((line, i) => {
    if (i) children.push(new TextRun({ break: 1 }))
    if (!line) return
    const words = run(line, style, r)
    children.push(/^(https?:|mailto:)/i.test(r.href || '') ? new ExternalHyperlink({ link: r.href as string, children: [words] }) : words)
  })
  return new Paragraph({
    heading, keepNext: !!heading, widowControl: true,
    spacing: { before: twips(style.before), after: twips(style.after), line: twips(style.line), lineRule: LineRuleType.EXACT },
    ...(b.mark ? { indent: { left, hanging: left }, tabStops: [{ type: TabStopType.LEFT, position: left }] }
      : left || right ? { indent: { left, right } } : {}),
    ...looks[b.type],
    children,
  })
}

function table(b: TableContent) {
  const border = { style: BorderStyle.SINGLE, size: 6, color: 'CDCFD2' }
  const width = Math.floor(twips(column) / b.rows[0]!.length)
  return new Table({
    width: { size: twips(column), type: WidthType.DXA }, layout: TableLayoutType.FIXED,
    columnWidths: b.rows[0]!.map(() => width),
    borders: Object.fromEntries(['top', 'left', 'bottom', 'right', 'insideHorizontal', 'insideVertical'].map(k => [k, border])),
    margins: { top: 80, bottom: 80, left: 120, right: 120 },
    rows: b.rows.map((row, i) => new TableRow({
      tableHeader: i === 0,
      children: row.map(text => new TableCell({
        width: { size: width, type: WidthType.DXA },
        ...(i === 0 ? { shading: { fill: 'F3F4F5' } } : {}),
        children: [paragraph({ type: 'cell', header: i === 0, text })],
      })),
    })),
  })
}

export async function saveWord(content: ReturnType<typeof documentContent>) {
  const muted = { size: 9, color: '62666D' }
  const header = new Header({ children: [new Paragraph({
    tabStops: [right],
    children: [run(content.workspace, { size: 9, bold: true }), run('\t' + content.runningTitle, muted)],
  })] })
  const footer = new Footer({ children: [new Paragraph({
    alignment: AlignmentType.RIGHT,
    children: [new TextRun({ children: [PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES], font: paper.font, size: 18, color: muted.color })],
  })] })
  const doc = new Document({
    title: content.title, creator: content.workspace,
    sections: [{
      properties: { page: {
        size: { width: twips(paper.width), height: twips(paper.height) },
        margin: { left: margin, top: margin, bottom: margin, right: margin, header: 640, footer: 640 },
      } },
      headers: { default: header }, footers: { default: footer },
      children: content.blocks.map(b => b.type === 'table' ? table(b) : paragraph(b)),
    }],
  })
  saveFile(await Packer.toBlob(doc), fileTitle(content.title) + '.docx')
}
