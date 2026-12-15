import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, LineRuleType,
  Packer, PageNumber, Paragraph, TabStopType, Table, TableCell, TableLayoutType,
  TableRow, TextRun, WidthType,
} from 'docx'
import { paper, column, types } from './documentPages.js'

const twips = pt => Math.round(pt * 20)
const margin = twips(paper.margin)
const right = { type: TabStopType.RIGHT, position: twips(column) }
const run = (text, style) => new TextRun({
  text, font: paper.font, size: style.size * 2, bold: !!style.bold, color: style.color || '202124',
})

function paragraph(b) {
  const style = types[b.type]
  const heading = b.type === 'title' ? HeadingLevel.TITLE : b.type === 'h' ? HeadingLevel.HEADING_1 : undefined
  const indent = twips(style.indent || 0)
  return new Paragraph({
    heading, keepNext: !!heading, widowControl: true,
    spacing: { before: twips(style.before), after: twips(style.after), line: twips(style.line), lineRule: LineRuleType.EXACT },
    ...(indent ? { indent: { left: indent, hanging: indent }, tabStops: [{ type: TabStopType.LEFT, position: indent }] } : {}),
    children: (b.text || '').split('\n').flatMap((line, i) => [
      ...(i ? [new TextRun({ break: 1 })] : []),
      run((!i && b.mark ? b.mark + '\t' : '') + line, { ...style, bold: style.bold || b.header }),
    ]),
  })
}

function table(b) {
  const border = { style: BorderStyle.SINGLE, size: 6, color: 'CDCFD2' }
  const width = Math.floor(twips(column) / b.rows[0].length)
  return new Table({
    width: { size: twips(column), type: WidthType.DXA }, layout: TableLayoutType.FIXED,
    columnWidths: b.rows[0].map(() => width),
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

// Keep paragraphs and tables editable so Word can repaginate after an edit.
export async function saveWord(content) {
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
  const url = URL.createObjectURL(await Packer.toBlob(doc))
  const link = document.createElement('a')
  link.href = url
  link.download = content.title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) + '.docx'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
