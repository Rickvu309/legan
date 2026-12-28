import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, LineRuleType,
  Packer, PageNumber, Paragraph, ShadingType, TabStopType, Table, TableBorders, TableCell, TableLayoutType,
  TableRow, TextRun, WidthType,
} from 'docx'
import type { IParagraphOptions } from 'docx'
import { filePages, type TextContent } from './documentPages.ts'
import { typeset } from './docxText.ts'
import { houseLook, mm, pageSetup } from './pageLook.ts'
import type { PageSetup, TextStyle } from './pageLook.ts'
import type { Grid } from './letterhead.ts'
import type { Marks, Run } from './richText.ts'
import { fileTitle, saveFile } from './saveFile.ts'

type Pages = ReturnType<typeof filePages>
type WordBlock = Pages['blocks'][number]
const twips = (pt: number) => Math.round(pt * 20)
const mono = 'Courier New'
const run = ({ paper, look: { colors } }: PageSetup, text: string, style: TextStyle, marks: Marks = {}) => new TextRun({
  text, allCaps: style.caps, font: marks.code ? mono : style.font || paper.font, size: Math.round(style.size * (marks.code ? 1.8 : 2)),
  bold: !!(style.bold || marks.b), strike: !!marks.s, italics: !!(style.italic || marks.i), color: (marks.href ? colors.link : style.color?.slice(1)) || colors.body,
  ...(marks.u || marks.href ? { underline: {} } : {}),
})

const headings: Partial<Record<string, IParagraphOptions['heading']>> = { title: HeadingLevel.TITLE, h1: HeadingLevel.HEADING_1, h: HeadingLevel.HEADING_2, h3: HeadingLevel.HEADING_3 }
function paragraph(setup: PageSetup, b: (TextContent & { header?: undefined }) | { type: 'cell'; header: boolean; right: boolean; text: string; mark?: undefined; runs?: Run[] }) {
  const { types, look: { colors } } = setup
  const style = { ...types[b.type], bold: types[b.type].bold || b.header }
  const heading = headings[b.type]
  const left = twips(style.indent || 0), right = twips(style.right || 0)
  const children: (TextRun | ExternalHyperlink)[] = b.mark ? [run(setup, b.mark + '\t', style)] : []
  for (const r of b.runs || [{ text: b.text || '' }]) r.text.split('\n').forEach((line, i) => {
    if (i) children.push(new TextRun({ break: 1 }))
    if (!line) return
    const text = run(setup, line, style, r)
    children.push(/^(https?:|mailto:)/i.test(r.href || '') ? new ExternalHyperlink({ link: r.href as string, children: [text] }) : text)
  })
  return new Paragraph({
    alignment: 'right' in b && b.right ? AlignmentType.RIGHT : style.align === 'justify' ? AlignmentType.JUSTIFIED : style.align,
    heading, keepNext: !!heading || b.type === 'opening' || ('stays' in b && !!b.stays), widowControl: true,
    spacing: { before: twips(style.before), after: twips(('after' in b && b.after != null) ? b.after : style.after), line: twips(style.line), lineRule: LineRuleType.EXACT },
    ...(b.mark ? { indent: { left, hanging: 360 }, tabStops: [{ type: TabStopType.LEFT, position: left }] }
      : left || right || style.first ? { indent: { left, right, firstLine: twips(style.first || 0) } } : {}),
    ...('rule' in b && b.rule ? { border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: colors.rule, space: 8 } } } : {}),
    ...(b.type === 'quote' ? { border: { left: { style: BorderStyle.SINGLE, size: 12, color: colors.hair, space: 8 } } } : {}),
    ...(b.type === 'callout' ? { border: { left: { style: BorderStyle.SINGLE, size: 24, color: colors.accent, space: 8 } } } : {}),
    ...(b.type === 'callout' || b.type === 'code' ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: colors.panel } } : {}),
    children,
  })
}

function table(setup: PageSetup, b: Extract<WordBlock, { type: 'table' }>) {
  const { colors } = setup.look
  const rule = { style: BorderStyle.SINGLE, size: 8, color: colors.rule }, hair = { style: BorderStyle.SINGLE, size: 4, color: colors.hair }
  const none = { style: BorderStyle.NONE, size: 0, color: 'auto' }
  const widths = b.widths.map(twips), right = b.right
  const last = b.rows.length - 1, total = b.total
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
        children: [paragraph(setup, { type: 'cell', header: i === 0 || (total && i === last), right: right[c]!, text, runs: b.cells[i]![c] })],
      })),
    })),
  })
}

const leftOut = (alt: string) => ['Picture left out. Open this document in Legan to see it.', alt.trim() && `It shows: ${alt.trim()}`].filter(Boolean).join(' ')

function grid(setup: PageSetup, { widths, cells, above, after }: Grid) {
  const columns = widths.map(twips)
  const lines = cells.map((cell, i) => cell.map(({ text, style, rule }) => {
    const inset = rule ? Math.round(columns[i]! * (1 - rule) / 2) : 0
    return new Paragraph({
      alignment: style.align === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: { before: twips(above ?? style.before), after: twips(after ?? style.after), line: 240, lineRule: LineRuleType.AUTO },
      ...(rule ? { border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: setup.look.colors.rule } }, indent: { left: inset, right: inset } } : {}),
      children: text.split('\n').flatMap((part, j) => j ? [new TextRun({ break: 1 }), run(setup, part, style)] : [run(setup, part, style)]),
    })
  }))
  if (columns.length === 1) return lines[0]!
  return [new Table({
    width: { size: twips(setup.column), type: WidthType.DXA },
    layout: TableLayoutType.FIXED, borders: TableBorders.NONE, columnWidths: columns,
    rows: [new TableRow({
      children: lines.map((children, i) => new TableCell({
        width: { size: columns[i]!, type: WidthType.DXA }, borders: TableBorders.NONE,
        children: children.length ? children : [new Paragraph('')],
      })),
    })],
  })]
}

type Source = { doc: Parameters<typeof filePages>[0]; state: Parameters<typeof filePages>[1]; template: Parameters<typeof filePages>[2] }
type Plain = { title: string; workspace: string; blocks: TextContent[] }

export async function saveWord(input: Source | Plain) {
  const source = 'doc' in input
  const { title, workspace } = source ? { title: input.doc.title, workspace: input.state.workspace.name } : input
  const { setup, blocks } = source
    ? filePages(input.doc, input.state, input.template)
    : { setup: pageSetup(houseLook), blocks: input.blocks.map(b => ({ ...b, text: typeset(b.text || '') })) }
  const { paper, look: { colors, number }, types } = setup
  const running = source && setup.look.running && !!title
  const { left, top, bottom, right } = paper.margins
  const pageNumber = new Paragraph({
    alignment: number.align,
    children: [new TextRun({ children: [PageNumber.CURRENT], font: paper.font, size: 2 * number.size, color: number.color })],
  })
  const runningTitle = new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: title, font: paper.font, size: 16, color: colors.caption })] })
  const footer = () => new Footer({ children: [pageNumber] })
  const doc = new Document({
    title, creator: workspace,
    sections: [{
      properties: { titlePage: running || !number.first, page: {
        size: { width: twips(paper.width), height: twips(paper.height) },
        margin: { left: twips(left), top: twips(top), bottom: twips(bottom), right: twips(right), [number.at]: twips(mm(number.edge)), ...(running ? { header: twips(mm(number.edge)) } : {}) },
      } },
      ...(number.at === 'header'
        ? { headers: { default: new Header({ children: [pageNumber] }), first: new Header({ children: [] }) } }
        : { footers: { default: footer(), ...(running ? { first: footer() } : {}) } }),
      ...(running ? { headers: { default: new Header({ children: [runningTitle] }), first: new Header({ children: [] }) } } : {}),
      children: blocks.flatMap((b): (Paragraph | Table)[] => {
        if (b.type === 'grid') return grid(setup, b)
        if (b.type === 'picture') return [paragraph(setup, { id: b.id, type: 'p', text: leftOut(b.alt) })]
        if (b.type === 'table') return [table(setup, b), new Paragraph({ spacing: { after: twips(types.p.after) } })]
        return [paragraph(setup, b)]
      }),
    }],
  })
  saveFile(await Packer.toBlob(doc), fileTitle(title) + '.docx')
}
