import { Readable } from 'node:stream'
import { BorderStyle, Table, TableLayoutType, TableRow, WidthType } from 'docx'
import type JSZip from 'jszip'
import { clean } from './docxLayout.ts'
import { cellHtmlOf, columnWidths, endsInTotal, keepsTogether, numericColumns, typeset, type FormattedTable } from './docxText.ts'
import { blockRuns, isWebHref, type Run } from './inline.ts'

export const MONO = 'Courier New'

export type TableColors = { rule: string; hair: string; tableHead: { fill: string | null } }

type Context = Parameters<TableRow['prepForXml']>[0]
type LinkTo = (href: string) => { id: string; anchor: string | null }
type Filled = { mark: string; text: Uint8Array[] | null }

const PART = 'word/document.xml'
const MARK = 'legan:rows'
const MARKS = new RegExp(`<${MARK} n="(\\d+)"/>`)
export const LINK = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'
const LONGEST_ANCHOR = 255
const BATCH = 65_536
const NONE = { style: BorderStyle.NONE, size: 0, color: 'auto' }
const MARGINS = '<w:tcMar><w:top w:type="dxa" w:w="60"/><w:left w:type="dxa" w:w="100"/><w:bottom w:type="dxa" w:w="60"/><w:right w:type="dxa" w:w="100"/></w:tcMar>'
const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '"': '&quot;', "'": '&apos;', '<': '&lt;', '>': '&gt;' }

const escaped = (text: string) => text.replace(/[&"'<>\ufffe\uffff]/g, sign => ESCAPES[sign] ?? '')
const attribute = (text: string) => escaped(text).replace(/\p{Cc}/gu, sign => (/[\t\n\r]/.test(sign) ? `&#${sign.charCodeAt(0)};` : sign < ' ' ? '' : sign))

function runText(run: Omit<Run, 'href'>, link = false): string {
  const marks = [
    link && '<w:rStyle w:val="Hyperlink"/>',
    run.code && `<w:rFonts w:ascii="${MONO}" w:cs="${MONO}" w:eastAsia="${MONO}" w:hAnsi="${MONO}"/>`,
    run.b && '<w:b/><w:bCs/>',
    run.i && '<w:i/><w:iCs/>',
    run.s && '<w:strike/>',
    run.u && '<w:u w:val="single"/>',
  ].filter(Boolean).join('')
  const open = marks && `<w:rPr>${marks}</w:rPr>`
  const said = clean(run.text)
  return (run.code ? said : typeset(said)).split('\n').map((line, i) => `<w:r>${open}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${escaped(line)}</w:t></w:r>`).join('')
}

function linkText(run: Run, href: string, linkTo: LinkTo): string {
  const { id, anchor } = linkTo(href)
  return `<w:hyperlink w:history="1"${anchor ? ` w:anchor="${attribute(anchor)}"` : ''} r:id="${id}">${runText(run, true)}</w:hyperlink>`
}

const cellText = (runs: Run[], linkTo: LinkTo) => runs.map(run => (run.href && isWebHref(run.href) ? linkText(run, run.href, linkTo) : runText(run))).join('')

type Place = 'head' | 'total' | 'row'

function createCells(rows: string[][], widths: number[], colors: TableColors) {
  const right = numericColumns(rows)
  const rule = (side: 'top' | 'bottom') => `<w:tcBorders><w:${side} w:val="single" w:color="${colors.rule}" w:sz="8"/></w:tcBorders>`
  const shade = colors.tableHead.fill ? `<w:shd w:fill="${colors.tableHead.fill}" w:color="auto" w:val="clear"/>` : ''
  const looks: Record<Place, string> = { head: rule('bottom') + shade, total: rule('top'), row: '' }
  const known = new Map<string, string>()
  return (column: number, place: Place, keep: boolean): string => {
    const key = `${place} ${keep} ${column}`
    const text = known.get(key) ?? `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${widths[column] ?? 0}"/>${looks[place]}${MARGINS}</w:tcPr>`
      + `<w:p><w:pPr><w:pStyle w:val="${place === 'head' ? 'TableHead' : 'TableText'}"/>${keep ? '<w:keepNext/>' : ''}${right[column] ? '<w:jc w:val="right"/>' : ''}</w:pPr>`
    known.set(key, text)
    return text
  }
}

function rowsText(source: FormattedTable, widths: number[], colors: TableColors, linkTo: LinkTo): Uint8Array[] {
  const { rows } = source
  const last = rows.length - 1
  const total = endsInTotal(rows)
  const together = keepsTogether(rows)
  const html = cellHtmlOf(source)
  const open = createCells(rows, widths, colors)
  const done: Uint8Array[] = []
  let batch = ''
  rows.forEach((row, r) => {
    if (!row.length) return
    const place = r === 0 ? 'head' : total && r === last ? 'total' : 'row'
    const keep = r === 0 || (r < last && (together || r === 1 || r === last - 1))
    const cells = row.map((text, c) => {
      const runs = blockRuns({ text, html: html(r, c) })
      return `${open(c, place, keep)}${cellText(place === 'row' ? runs : runs.map(run => ({ ...run, b: 1 as const })), linkTo)}</w:p></w:tc>`
    })
    batch += `<w:tr><w:trPr><w:cantSplit/><w:tblHeader${r ? ' w:val="off"' : ''}/></w:trPr>${cells.join('')}</w:tr>`
    if (batch.length < BATCH) return
    done.push(Buffer.from(batch))
    batch = ''
  })
  if (batch) done.push(Buffer.from(batch))
  return done
}

export function targetOf(href: string): { target: string; anchor: string | null } {
  const at = href.indexOf('#')
  const anchor = href.slice(at + 1)
  return at > 0 && anchor && anchor.length <= LONGEST_ANCHOR ? { target: href.slice(0, at), anchor } : { target: href, anchor: null }
}

class RowsMark extends TableRow {
  readonly mark: string
  readonly fill: (context: Context) => void
  constructor(mark: string, fill: (context: Context) => void) {
    super({ children: [] })
    this.mark = mark
    this.fill = fill
  }
  override prepForXml(context: Context) {
    this.fill(context)
    return { [MARK]: { _attr: { n: this.mark } } }
  }
}

export type Tables = ReturnType<typeof createTables>

export function createTables() {
  const all: Filled[] = []
  let links = 0

  const table = (source: FormattedTable, column: number, colors: TableColors): Table => {
    const rule = { style: BorderStyle.SINGLE, size: 8, color: colors.rule }
    const widths = columnWidths(source.rows, column)
    const filled: Filled = { mark: String(all.length), text: null }
    all.push(filled)
    const fill = ({ viewWrapper }: Context) => {
      filled.text ??= rowsText(source, widths, colors, href => {
        const { target, anchor } = targetOf(href)
        const id = `Table${++links}`
        viewWrapper.Relationships.addRelationship(id, LINK, target, 'External')
        return { id: `rId${id}`, anchor }
      })
    }
    return new Table({
      width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
      layout: TableLayoutType.FIXED,
      columnWidths: widths,
      borders: { top: rule, bottom: rule, left: NONE, right: NONE, insideHorizontal: { ...rule, size: 4, color: colors.hair }, insideVertical: NONE },
      rows: [new RowsMark(filled.mark, fill)],
    })
  }

  const putInto = async (zip: JSZip): Promise<void> => {
    if (!all.length) return
    const around = (await zip.file(PART)?.async('string'))?.split(MARKS) ?? []
    const marks = around.filter((_, i) => i % 2)
    const texts = around.filter((_, i) => i % 2 === 0)
    if (marks.join() !== all.map(t => t.mark).join() || texts.some(text => text.includes(`<${MARK}`)) || all.some(t => !t.text)) throw new Error('The tables of the document did not find their places.')
    const chunks = texts.flatMap((text, i) => [Buffer.from(text), ...(all[i]?.text ?? [])])
    zip.file(PART, Readable.from(chunks), { createFolders: false })
    for (const filled of all) filled.text = null
  }

  return { table, putInto }
}
