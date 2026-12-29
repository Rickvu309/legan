import PDFDocument from 'pdfkit'
import { exportDocx, languageOf, type ExportableDocument } from './docx.ts'
import { forPdf } from './exportPictures.ts'
import { CannotMake, fileNameFor, LANGUAGE_MARK, OVER_LIMIT, PDF_TYPE, type ExportedFile } from './files.ts'
import { createFonts, type Drawn, type Fonts } from './pdfFonts.ts'
import { readWord, type Block, type Cell, type Edge, type Letters, type Paragraph, type Picture, type Row, type Table, type WordFile } from './pdfWord.ts'
import { DECODE_LIMITS, tooManyPdfCells, type DecodeLimits } from './limits.ts'

const EASE = 0.01
const TAB = 36
const MAX_PAGES = 500
const LEAST_BODY = 72
const RUNNING_HEIGHT = 36
const LONGEST_RUNNING = 20_000

type Place = { x: number; letters: Letters; href: string | null; space: boolean }
type Span = Drawn & Place & { picture?: Picture }
type Line = { spans: Span[]; height: number; ascent: number }
type Room = { left: number; width: number }

type Opened = { width: number; height: number; colorSpace?: string }
type Pdf = InstanceType<typeof PDFDocument> & { openImage(bytes: Uint8Array): Opened }
type Pictures = { draw(picture: Picture, left: number, base: number): void }
type Page = { pdf: Pdf; pictures: Pictures }

const LINE_END = /^[\n\u2028\u2029]$/
const WORD = /[\t\n\u2028\u2029]|[ \u2002-\u200a]+|[^\t\n\u2028\u2029 \u2002-\u200a]+/g
const PARTS = /.+?[-–—](?=[\p{L}\p{N}])|.+$/gsu
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const signsOf = (text: string) => Array.from(new Intl.Segmenter('vi').segment(text), s => s.segment)

const tooLarge = () => new CannotMake(OVER_LIMIT, 'too_large')

const withPicture = ({ ascent, height }: { ascent: number; height: number }, picture: Picture | undefined) => (picture ? { ascent: Math.max(ascent, picture.height), height: Math.max(ascent, picture.height) + height - ascent } : { ascent, height })

function linesOf(paragraph: Paragraph, width: number, fonts: Fonts, page: number): Line[] {
  const limit = width - paragraph.right
  const lines: Line[] = []
  let spans: Span[] = []
  let x = paragraph.left + paragraph.first
  let waiting: Span[] = []
  let word: Span[] = []

  const shapes = (text: string, letters: Letters) => fonts.drawn(text, letters).map(d => ({ ...d, width: d.width * letters.size }))
  const measure = (letters: Letters) => {
    const { ascent, descent, gap } = fonts.faceOf(letters)
    return { ascent: (ascent + gap) * letters.size, height: (ascent + descent + gap) * letters.size }
  }
  const put = (span: Span) => { spans.push({ ...span, x }); x += span.width }
  const align = (soft: boolean) => {
    const last = spans.findLastIndex(s => !s.space)
    if (last < 0 || paragraph.align === 'left') return
    const free = limit - ((spans[last]?.x ?? 0) + (spans[last]?.width ?? 0))
    if (paragraph.align === 'right' || paragraph.align === 'center') {
      const shift = paragraph.align === 'right' ? free : free / 2
      for (const span of spans) span.x += shift
      return
    }
    const from = spans.findLastIndex(s => s.text === '\t') + 1
    const gaps = sum(spans.slice(from, last).map(s => (s.space ? s.text.length : 0)))
    if (!soft || !gaps || free <= 0) return
    let moved = 0
    spans.forEach((span, i) => {
      if (i < from) return
      span.x += moved
      if (span.space && i < last) moved += span.text.length * free / gaps
    })
  }
  const end = (soft: boolean, letters: Letters) => {
    align(soft)
    const sizes = spans.length ? spans.map(s => withPicture(measure(s.letters), s.picture)) : [measure(letters)]
    lines.push({ spans, ascent: Math.max(...sizes.map(s => s.ascent)), height: Math.max(...sizes.map(s => s.height)) * paragraph.line })
    spans = []
    waiting = []
    x = paragraph.left
  }
  const split = (span: Span) => {
    for (const text of span.says === null ? Array.from(span.text) : [span.text]) {
      for (const piece of span.says === null ? shapes(text, span.letters) : [span]) {
        if (x + piece.width > limit + EASE && spans.length) end(true, span.letters)
        put({ ...span, ...piece })
      }
    }
  }
  const settle = () => {
    if (!word.length) return
    const wide = sum(word.map(s => s.width))
    if (x + sum(waiting.map(s => s.width)) + wide > limit + EASE && spans.length) end(true, word[0]?.letters ?? paragraph.letters)
    waiting.forEach(put)
    waiting = []
    if (x + wide > limit + EASE) word.forEach(split)
    else word.forEach(put)
    word = []
  }
  const nextTab = () => (x + EASE < paragraph.left ? paragraph.left : (Math.floor((x + EASE) / TAB) + 1) * TAB)
  const tab = (letters: Letters) => {
    waiting.forEach(put)
    const [space] = shapes(' ', letters)
    waiting = space ? [{ ...space, text: '\t', width: nextTab() - x, x, letters, href: null, space: true }] : []
  }

  if (paragraph.label !== null) {
    for (const drawn of shapes(paragraph.label, paragraph.letters)) put({ ...drawn, x, letters: paragraph.letters, href: null, space: false })
    tab(paragraph.letters)
    waiting.forEach(put)
    waiting = []
  }
  for (const piece of paragraph.pieces) {
    const { letters, href, picture } = piece
    if (picture) {
      settle()
      waiting.forEach(put)
      waiting = []
      if (x + picture.width > limit + EASE && spans.length) end(true, letters)
      put({ face: fonts.faceOf(letters), text: '', says: null, width: picture.width, x, letters, href, space: false, picture })
      continue
    }
    for (const [text] of (piece.page ? String(page) : piece.text).matchAll(WORD)) {
      if (LINE_END.test(text)) { settle(); waiting.forEach(put); end(false, letters) }
      else if (text === '\t') { settle(); tab(letters) }
      else if (/^[ \u2002-\u200a]/.test(text)) {
        settle()
        waiting.push(...shapes(' '.repeat(text.length), letters).map(d => ({ ...d, x: 0, letters, href, space: true })))
      } else {
        const parts = text.match(PARTS) ?? []
        parts.forEach((part, i) => {
          word.push(...shapes(part.replaceAll('\u00a0', ' '), letters).map(d => ({ ...d, x: 0, letters, href, space: false })))
          if (i < parts.length - 1) settle()
        })
      }
    }
  }
  settle()
  end(false, paragraph.pieces.at(-1)?.letters ?? paragraph.letters)
  return lines
}

function webAddress(href: string): string {
  try { return new URL(href).href } catch { return encodeURI(href) }
}

function drawLine({ pdf, pictures }: Page, line: Line, left: number, top: number) {
  const base = top + line.ascent
  const joined: Span[] = []
  for (const span of line.spans) {
    if (span.text === '\t') continue
    if (span.picture) {
      pictures.draw(span.picture, left + span.x, base)
      continue
    }
    const last = joined.at(-1)
    if (last && last.face === span.face && last.letters === span.letters && last.href === span.href && last.says === null && span.says === null && Math.abs(last.x + last.width - span.x) < EASE) {
      joined[joined.length - 1] = { ...last, text: last.text + span.text, width: last.width + span.width }
    } else joined.push(span)
  }
  for (const { face, text, x, width, letters, href, says } of joined) {
    const at = left + x
    if (says !== null) pdf.markContent('Span', { actual: says })
    pdf.font(face.font as unknown as Buffer).fontSize(letters.size).fillColor(letters.color).text(text, at, base, { lineBreak: false, baseline: 'alphabetic' })
    if (says !== null) pdf.endMarkedContent()
    const stroke = (y: number) => pdf.rect(at, y, width, letters.size / 18).fill(letters.color)
    if (letters.underline) stroke(base + letters.size * 0.1)
    if (letters.strike) stroke(base - letters.size * 0.27)
    if (href) pdf.link(at, top, width, line.height, webAddress(href))
  }
}

function createPictures(pdf: Pdf): Pictures {
  const opened = new Map<Uint8Array, Opened>()
  return {
    draw({ bytes, width, height }, left, base) {
      const image = opened.get(bytes) ?? pdf.openImage(bytes)
      opened.set(bytes, image)
      pdf.image(image as unknown as Buffer, left, base - height, { width, height })
    },
  }
}

type Strip = { height: number; draw: ((left: number, top: number) => void) | null }

type LaidCell = { cell: Cell; left: number; strips: Strip[] }
type Unit =
  | { kind: 'paragraph'; paragraph: Paragraph; lines: Line[]; keepNext: boolean }
  | { kind: 'row'; table: LaidTable; cells: LaidCell[]; index: number; height: number; keepNext: boolean }
type RowUnit = Extract<Unit, { kind: 'row' }>
type Frame = { header: Paragraph[]; footer: Paragraph[]; headerAt: number; footerAt: number; top: number; bottom: number }
type LaidTable = { table: Table; heads: RowUnit[]; headHeight: number; shownOn: number }

const cutTo = (paragraph: Paragraph, count: number): Paragraph => {
  let left = count
  const pieces = paragraph.pieces.map(piece => {
    const signs = signsOf(piece.text.slice(0, LONGEST_RUNNING))
    const text = signs.slice(0, Math.max(0, left)).join('')
    left -= signs.length
    return { ...piece, text }
  })
  const last = pieces.findLastIndex(piece => piece.text)
  return { ...paragraph, pieces: pieces.map((piece, i) => (i === Math.max(0, last) ? { ...piece, text: `${piece.text.trimEnd()}…` } : piece)) }
}

function shortened(paragraph: Paragraph, width: number, fonts: Fonts): Paragraph {
  const isLow = (p: Paragraph) => {
    const lines = linesOf(p, width, fonts, 0)
    return lines.length < 2 || sum(lines.map(l => l.height)) <= RUNNING_HEIGHT
  }
  const signs = sum(paragraph.pieces.map(piece => signsOf(piece.text.slice(0, LONGEST_RUNNING)).length))
  if (paragraph.pieces.every(piece => piece.text.length < LONGEST_RUNNING) && isLow(paragraph)) return paragraph
  let [low, high] = [0, signs]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (isLow(cutTo(paragraph, middle))) low = middle
    else high = middle - 1
  }
  return cutTo(paragraph, low)
}

const smaller = (p: Paragraph, by: number): Paragraph => {
  const lettersOf = (letters: Letters): Letters => ({ ...letters, size: letters.size * by })
  return { ...p, before: p.before * by, after: p.after * by, letters: lettersOf(p.letters), pieces: p.pieces.map(piece => ({ ...piece, letters: lettersOf(piece.letters) })) }
}

const wider = (a: Edge | null, b: Edge | null) => (!a || (b && b.width > a.width) ? b : a)
const underHeight = (under: Edge | null) => (under ? under.space + under.width : 0)
const isBlank = (block: Block) => block.kind === 'paragraph' && !block.pieces.length && !block.under

const edgesAbove = (table: Table, cells: LaidCell[], above: Row | null) =>
  cells.map(({ cell }, c) => wider(wider(above ? table.inside : table.top, cell.top), above?.cells[c]?.bottom ?? null))
const thickest = (edges: (Edge | null)[]) => Math.max(0, ...edges.map(e => e?.width ?? 0))
const contentHeight = (cells: LaidCell[]) => Math.max(...cells.map(({ cell, strips }) => cell.margin.top + cell.margin.bottom + sum(strips.map(s => s.height))))

const taken = (strips: Strip[], room: number): number => {
  let used = 0
  const count = strips.findIndex(s => (used += s.height) > room + EASE)
  return count < 0 ? strips.length : count
}

function createFlow(pdf: Pdf, word: WordFile, fonts: Fonts) {
  const { page: size, margin } = word
  const paper: Page = { pdf, pictures: createPictures(pdf) }
  const text: Room = { left: margin.left, width: size.width - margin.left - margin.right }
  const headings: { level: number; item: PDFKit.PDFOutline }[] = []
  let page = 0
  let top = 0
  let bottom = 0
  let y = 0
  let open: RowUnit | null = null
  let box: { paragraph: Paragraph; page: number; y: number } | null = null

  const heightOf = (paragraphs: Paragraph[]) => sum(paragraphs.map(p => p.before + p.after + underHeight(p.under) + sum(linesOf(p, text.width, fonts, page).map(l => l.height))))
  const running = (paragraphs: Paragraph[], from: number) => {
    let at = from
    for (const p of paragraphs) {
      at += p.before
      for (const line of linesOf(p, text.width, fonts, page)) { drawLine(paper, line, text.left, at); at += line.height }
      at += p.after
    }
  }
  const frameOf = (kind: 'first' | 'default'): Frame => {
    const [header, footer] = [word.header[kind], word.footer[kind]].map(ps => ps.map(p => shortened(p, text.width, fonts))) as [Paragraph[], Paragraph[]]
    const above = Math.max(margin.top, header.length ? margin.header + heightOf(header) : 0)
    const below = Math.max(margin.bottom, footer.length ? margin.footer + heightOf(footer) : 0)
    const by = Math.min(1, (size.height - LEAST_BODY) / (above + below))
    const within = (paragraphs: Paragraph[], edge: number, room: number) => (edge * by + heightOf(paragraphs) <= room * by + EASE ? paragraphs : paragraphs.map(p => smaller(p, by)))
    const [head, foot] = [within(header, margin.header, above), within(footer, margin.footer, below)]
    return { header: head, footer: foot, headerAt: margin.header * by, footerAt: size.height - margin.footer * by - heightOf(foot), top: above * by, bottom: size.height - below * by }
  }
  const frames = { first: frameOf('first'), default: frameOf('default') }
  const leastBody = Math.min(...Object.values(frames).map(f => f.bottom - f.top))
  const turn = () => {
    if (page >= MAX_PAGES) throw tooLarge()
    if (open) drawEdges(open.cells, open.cells.map(() => open?.table.table.bottom ?? null), y)
    open = null
    pdf.addPage({ size: [size.width, size.height], margin: 0 })
    page++
    const frame = page === 1 ? frames.first : frames.default
    running(frame.header, frame.headerAt)
    running(frame.footer, frame.footerAt)
    ;({ top, bottom } = frame)
    y = top
  }
  const isFresh = () => y <= top + EASE
  const fits = (height: number) => y + height <= bottom + EASE

  let filled = 0
  const checkRoom = (height: number) => { if (filled + height > MAX_PAGES * size.height) throw tooLarge() }

  const stripsOf = (cell: Cell): Strip[] => cell.paragraphs.flatMap((p): Strip[] => [
    { height: p.before, draw: null },
    ...linesOf(p, cell.width - cell.margin.left - cell.margin.right, fonts, page).map((line): Strip => ({ height: line.height, draw: (left, at) => drawLine(paper, line, left, at) })),
    { height: underHeight(p.under), draw: p.under ? (left, at) => p.under && pdf.rect(left + p.left, at + p.under.space, cell.width - cell.margin.left - cell.margin.right - p.left - p.right, p.under.width).fill(p.under.color) : null },
    { height: p.after, draw: null },
  ]).filter(s => s.height > 0 || s.draw)

  function unitsOf(block: Block): Unit[] {
    if (block.kind === 'paragraph') {
      const lines = linesOf(block, text.width, fonts, page)
      const height = sum(lines.map(l => l.height))
      checkRoom(height)
      filled += height
      return [{ kind: 'paragraph', paragraph: block, lines, keepNext: block.keepNext }]
    }
    const laid: LaidTable = { table: block, heads: [], headHeight: 0, shownOn: 0 }
    const rows = block.rows.map((row, index): RowUnit => {
      let left = text.left
      const cells = row.cells.map((cell): LaidCell => {
        const made = { cell, left, strips: stripsOf(cell) }
        left += cell.width
        checkRoom(sum(made.strips.map(s => s.height)))
        return made
      })
      const height = contentHeight(cells) + thickest(edgesAbove(block, cells, index ? block.rows[index - 1] ?? null : null))
      filled += height
      return { kind: 'row', table: laid, cells, index, height, keepNext: index < block.rows.length - 1 && row.cells.some(c => c.paragraphs[0]?.keepNext) }
    })
    const heads = block.rows.findIndex(r => !r.header)
    laid.heads = rows.slice(0, heads < 0 ? 0 : heads)
    laid.headHeight = sum(laid.heads.map(r => r.height))
    if (laid.headHeight > leastBody / 2) { laid.heads = []; laid.headHeight = 0 }
    return rows
  }

  const drawEdges = (cells: LaidCell[], edges: (Edge | null)[], at: number) => cells.forEach(({ cell, left }, c) => {
    const edge = edges[c]
    if (edge) pdf.rect(left, at, cell.width, edge.width).fill(edge.color)
  })

  const drawRow = ({ table: { table } }: RowUnit, cells: LaidCell[], above: Row | null) => {
    const edges = edgesAbove(table, cells, above)
    const start = y + thickest(edges)
    const height = contentHeight(cells)
    for (const { cell, left } of cells) if (cell.fill) pdf.rect(left, start, cell.width, height).fill(cell.fill)
    drawEdges(cells, edges, y)
    for (const { cell, left, strips } of cells) {
      let at = start + cell.margin.top
      for (const strip of strips) { strip.draw?.(left + cell.margin.left, at); at += strip.height }
    }
    y = start + height
  }

  const rowAbove = (row: RowUnit): Row | null => {
    const { table } = row
    const again = table.heads.length > 0 && table.shownOn !== page
    table.shownOn = page
    if (!again || row.index < table.heads.length) return row.index && !isFresh() ? table.table.rows[row.index - 1] ?? null : null
    let above: Row | null = null
    for (const head of table.heads) {
      drawRow(head, head.cells, above)
      above = table.table.rows[head.index] ?? null
    }
    return above
  }

  function placeRow(row: RowUnit, last: boolean) {
    const start = () => y <= top + row.table.headHeight + EASE
    let above = rowAbove(row)
    if (!fits(row.height) && !start()) { turn(); above = rowAbove(row) }
    let { cells } = row
    while (!fits(contentHeight(cells))) {
      const cuts = cells.map(({ cell, strips }) => Math.max(taken(strips, bottom - y - cell.margin.top - cell.margin.bottom), start() ? Math.min(1, strips.length) : 0))
      if (cells.every((c, i) => cuts[i] === c.strips.length)) break
      drawRow(row, cells.map((c, i) => ({ ...c, strips: c.strips.slice(0, cuts[i]) })), above)
      cells = cells.map((c, i) => ({ ...c, strips: c.strips.slice(cuts[i]) }))
      open = row
      turn()
      above = rowAbove(row)
    }
    drawRow(row, cells, above)
    open = last ? null : row
    if (last) drawEdges(cells, cells.map(({ cell }) => wider(row.table.table.bottom, cell.bottom)), y)
  }

  const drawBox = (p: Paragraph, height: number) => {
    if (!p.fill && !p.bar) return
    const joins = box && box.page === page && box.paragraph.fill === p.fill && box.paragraph.left === p.left && box.paragraph.bar?.color === p.bar?.color
    const from = joins && box ? box.y : y
    const reach = p.bar ? p.bar.space : 0
    const [left, right] = [text.left + p.left - reach, text.left + text.width - p.right]
    if (p.fill) pdf.rect(left, from, right - left, y + height - from).fill(p.fill)
    if (p.bar) pdf.rect(left - p.bar.width, from, p.bar.width, y + height - from).fill(p.bar.color)
    box = { paragraph: p, page, y: y + height }
  }

  const addHeading = (p: Paragraph) => {
    const said = p.pieces.map(x => x.text).join('').replace(/\s+/g, ' ').trim()
    if (p.level === null || !said) return
    while ((headings.at(-1)?.level ?? -1) >= p.level) headings.pop()
    headings.push({ level: p.level, item: (headings.at(-1)?.item ?? pdf.outline).addItem(said) })
  }

  function linesThatFit(lines: Line[], whole: boolean, keep: boolean): number {
    let used = 0
    const over = lines.findIndex(l => !fits(used += l.height))
    if (over < 0) return lines.length
    const kept = Math.min(over, lines.length - 2)
    const count = whole && (keep || kept < 2) ? 0 : Math.max(0, kept)
    return count || (isFresh() ? Math.max(1, over) : 0)
  }

  function placeParagraph({ paragraph: p, lines }: Extract<Unit, { kind: 'paragraph' }>) {
    if (!isFresh() || page === 1) y += p.before
    let rest = lines
    while (rest.length) {
      const count = linesThatFit(rest, rest.length === lines.length, p.keepLines)
      if (!count) { turn(); continue }
      if (rest.length === lines.length) addHeading(p)
      drawBox(p, sum(rest.slice(0, count).map(l => l.height)))
      for (const line of rest.slice(0, count)) { drawLine(paper, line, text.left, y); y += line.height }
      rest = rest.slice(count)
      if (rest.length) turn()
    }
    if (p.under) {
      pdf.rect(text.left + p.left, y + p.under.space, text.width - p.left - p.right, p.under.width).fill(p.under.color)
      y += underHeight(p.under)
    }
    y += p.after
  }

  function need(units: Unit[], from: number): number {
    let height = 0
    for (let i = from; i < units.length && height <= bottom - top; i++) {
      const unit = units[i]
      if (!unit) break
      if (unit.kind === 'row') height += unit.height
      else {
        const { before, after, keepLines } = unit.paragraph
        const lines = unit.keepNext || keepLines || unit.lines.length < 4 ? unit.lines : unit.lines.slice(0, 2)
        height += before + sum(lines.map(l => l.height)) + (unit.keepNext ? after : 0)
      }
      if (!unit.keepNext) break
    }
    return height
  }

  return () => {
    turn()
    const last = word.blocks.findLastIndex(b => !isBlank(b))
    const units = word.blocks.slice(0, last + 1).flatMap(unitsOf)
    units.forEach((unit, i) => {
      if (!units[i - 1]?.keepNext && !isFresh()) {
        const height = need(units, i)
        if (!fits(height) && height <= bottom - top) turn()
      }
      if (unit.kind === 'row') placeRow(unit, unit.index === unit.table.table.rows.length - 1)
      else placeParagraph(unit)
    })
    return page
  }
}

async function pdfOf(bytes: Uint8Array, at: Date, lang: string): Promise<{ bytes: Uint8Array; pages: number }> {
  const word = await readWord(bytes)
  const settings = {
    autoFirstPage: false, ignoreOrientation: true, font: null as unknown as string, pdfVersion: '1.7' as const, lang, displayTitle: true,
    info: { Title: word.title, Creator: 'Legan', Producer: 'Legan', CreationDate: at, ModDate: at },
  }
  const pdf = new PDFDocument(settings) as Pdf
  const chunks: Buffer[] = []
  const done = new Promise<void>((resolve, reject) => { pdf.on('data', (chunk: Buffer) => chunks.push(chunk)); pdf.on('end', resolve); pdf.on('error', reject) })
  const pages = createFlow(pdf, word, createFonts())()
  pdf.end()
  await done
  return { bytes: new Uint8Array(Buffer.concat(chunks)), pages }
}

export const wordToPdf = async (bytes: Uint8Array, at: Date, lang: string = LANGUAGE_MARK.vi): Promise<Uint8Array> => (await pdfOf(bytes, at, lang)).bytes

function opens(jpg: Uint8Array): boolean {
  try {
    return Boolean((new PDFDocument({ autoFirstPage: false, font: null as unknown as string }) as Pdf).openImage(jpg).colorSpace)
  } catch {
    return false
  }
}

const since = (began: number) => () => performance.now() - began

type PdfOptions = { at: Date; limits?: DecodeLimits; spent?: () => number }

async function fromDocument(document: ExportableDocument, { at, limits = DECODE_LIMITS, spent = since(performance.now()) }: PdfOptions): ReturnType<typeof pdfOf> {
  if (tooManyPdfCells(document.body)) throw tooLarge()
  const word = await exportDocx({ ...document, body: forPdf(document.body, { limits, spent, opens }) }, { at })
  return pdfOf(word.bytes, at, LANGUAGE_MARK[languageOf(document)])
}

export const pagesOf = async (document: ExportableDocument, options: PdfOptions): Promise<number> => (await fromDocument(document, options)).pages

export async function exportPdf(document: ExportableDocument, options: PdfOptions): Promise<ExportedFile> {
  return { fileName: fileNameFor(document.title, 'Untitled', 'pdf'), contentType: PDF_TYPE, bytes: (await fromDocument(document, options)).bytes }
}
