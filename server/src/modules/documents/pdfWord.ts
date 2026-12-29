import JSZip from 'jszip'

export type Align = 'left' | 'center' | 'right' | 'both'
export type Edge = { width: number; color: string; space: number }
export type Letters = { font: string; size: number; bold: boolean; italic: boolean; underline: boolean; strike: boolean; caps: boolean; color: string }
export type Picture = { bytes: Uint8Array; width: number; height: number }
export type Piece = { text: string; letters: Letters; href: string | null; page?: boolean; picture?: Picture }
export type Paragraph = {
  kind: 'paragraph'
  pieces: Piece[]
  letters: Letters
  label: string | null
  before: number
  after: number
  line: number
  left: number
  right: number
  first: number
  align: Align
  keepNext: boolean
  keepLines: boolean
  level: number | null
  fill: string | null
  bar: Edge | null
  under: Edge | null
}
export type Cell = { width: number; paragraphs: Paragraph[]; fill: string | null; top: Edge | null; bottom: Edge | null; margin: { top: number; bottom: number; left: number; right: number } }
export type Row = { header: boolean; cells: Cell[] }
export type Table = { kind: 'table'; rows: Row[]; top: Edge | null; bottom: Edge | null; inside: Edge | null }
export type Block = Paragraph | Table
type Running = { default: Paragraph[]; first: Paragraph[] }
export type WordFile = {
  title: string
  page: { width: number; height: number }
  margin: { top: number; bottom: number; left: number; right: number; header: number; footer: number }
  header: Running
  footer: Running
  blocks: Block[]
}

type Element = { name: string; attributes: Record<string, string>; children: Element[]; text: string }

const TOKEN = /<\?[^>]*\?>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>|[^<]+/g
const ATTRIBUTE = /([\w:.-]+)="([^"]*)"/g
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decoded = (text: string) => (text.includes('&')
  ? text.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(\w+));/g, (whole, hex: string | undefined, ten: string | undefined, name: string | undefined) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : ten ? String.fromCodePoint(Number(ten)) : NAMED[name ?? ''] ?? whole))
  : text)

function parseXml(xml: string): Element {
  const root: Element = { name: '', attributes: {}, children: [], text: '' }
  const open = [root]
  for (const [whole, close, name, attributes, empty] of xml.matchAll(TOKEN)) {
    const parent = open.at(-1) ?? root
    if (name === undefined) {
      if (!whole.startsWith('<?')) parent.text += decoded(whole)
    } else if (close) open.pop()
    else {
      const element: Element = { name, attributes: Object.fromEntries([...(attributes ?? '').matchAll(ATTRIBUTE)].map(m => [m[1] ?? '', decoded(m[2] ?? '')])), children: [], text: '' }
      parent.children.push(element)
      if (!empty) open.push(element)
    }
  }
  const [top] = root.children
  if (!top || open.length !== 1) throw new Error('The Word file is not whole.')
  return top
}

export class UnknownWordPart extends Error {
  constructor(name: string) {
    super(`The PDF does not know the Word part ${name}`)
    this.name = 'UnknownWordPart'
  }
}

const unknown = (element: Element): never => { throw new UnknownWordPart(element.name) }
const child = (element: Element | undefined, name: string) => element?.children.find(c => c.name === name)
const value = (element: Element) => element.attributes['w:val'] ?? ''
const isOn = (element: Element) => !['off', '0', 'false', 'none'].includes(value(element))
const EMU_PER_POINT = 12_700
const within = (element: Element, path: readonly string[]): Element => path.reduce((at, name) => child(at, name) ?? unknown(at), element)
const points = (twentieths: string | undefined) => Number(twentieths ?? 0) / 20
const colorOf = (color: string | undefined) => `#${color && color !== 'auto' ? color : '000000'}`

function edge(element: Element): Edge | null {
  const { 'w:val': kind, 'w:sz': size, 'w:color': color, 'w:space': space } = element.attributes
  if (kind === 'none') return null
  return kind === 'single' ? { width: Number(size) / 8, color: colorOf(color), space: Number(space ?? 0) } : unknown(element)
}

const noEdge = (element: Element) => { if (edge(element)) unknown(element) }

type Shape = Omit<Paragraph, 'kind' | 'pieces' | 'letters' | 'label'> & { number: string | null }

const LETTERS: Letters = { font: 'Times New Roman', size: 10, bold: false, italic: false, underline: false, strike: false, caps: false, color: '#000000' }
const SHAPE: Shape = { before: 0, after: 0, line: 1, left: 0, right: 0, first: 0, align: 'left', keepNext: false, keepLines: false, level: null, fill: null, bar: null, under: null, number: null }
const CELL_MARGIN = { top: 0, bottom: 0, left: 5.4, right: 5.4 }
const ALIGNS: readonly string[] = ['left', 'center', 'right', 'both'] satisfies Align[]

function withLetters(from: Letters, properties: Element | undefined, style: (id: string) => Element | undefined): Letters {
  const to = { ...from }
  for (const p of properties?.children ?? []) {
    switch (p.name) {
      case 'w:rStyle': Object.assign(to, withLetters(to, child(style(value(p)), 'w:rPr'), style)); break
      case 'w:rFonts': to.font = p.attributes['w:ascii'] ?? to.font; break
      case 'w:sz': to.size = Number(value(p)) / 2; break
      case 'w:b': to.bold = isOn(p); break
      case 'w:i': to.italic = isOn(p); break
      case 'w:u': to.underline = isOn(p); break
      case 'w:strike': to.strike = isOn(p); break
      case 'w:caps': to.caps = isOn(p); break
      case 'w:color': to.color = colorOf(value(p)); break
      case 'w:bCs': case 'w:iCs': case 'w:szCs': case 'w:lang': break
      default: unknown(p)
    }
  }
  return to
}

function indented(to: Shape, { attributes: a }: Element) {
  if (a['w:left'] !== undefined) to.left = points(a['w:left'])
  if (a['w:right'] !== undefined) to.right = points(a['w:right'])
  if (a['w:hanging'] !== undefined) to.first = -points(a['w:hanging'])
  if (a['w:firstLine'] !== undefined) to.first = points(a['w:firstLine'])
}

function spaced(to: Shape, element: Element) {
  const a = element.attributes
  if (a['w:before'] !== undefined) to.before = points(a['w:before'])
  if (a['w:after'] !== undefined) to.after = points(a['w:after'])
  if (a['w:line'] !== undefined) to.line = a['w:lineRule'] === 'auto' ? Number(a['w:line']) / 240 : unknown(element)
}

function withShape(from: Shape, properties: Element | undefined, indentOf: (number: string) => Element | undefined): Shape {
  const to = { ...from }
  for (const p of properties?.children ?? []) {
    switch (p.name) {
      case 'w:keepNext': to.keepNext = isOn(p); break
      case 'w:keepLines': to.keepLines = isOn(p); break
      case 'w:spacing': spaced(to, p); break
      case 'w:ind': indented(to, p); break
      case 'w:jc': to.align = ALIGNS.includes(value(p)) ? value(p) as Align : unknown(p); break
      case 'w:outlineLvl': to.level = Number(value(p)); break
      case 'w:shd': to.fill = colorOf(p.attributes['w:fill']); break
      case 'w:numPr': {
        const [level, number] = [child(p, 'w:ilvl'), child(p, 'w:numId')]
        if (!level || !number || value(level) !== '0') return unknown(p)
        to.number = value(number)
        const indent = indentOf(to.number)
        if (indent) indented(to, indent)
        break
      }
      case 'w:pBdr':
        for (const side of p.children) {
          if (side.name === 'w:left') to.bar = edge(side)
          else if (side.name === 'w:bottom') to.under = edge(side)
          else noEdge(side)
        }
        break
      case 'w:pStyle': case 'w:rPr': break
      default: unknown(p)
    }
  }
  return to
}

const withLargerSpace = <T extends Paragraph | Table>(blocks: T[]): T[] => blocks.map((block, i) => {
  const above = blocks[i - 1]
  return block.kind === 'paragraph' && above?.kind === 'paragraph' ? { ...block, before: Math.max(0, block.before - above.after) } : block
})

export async function readWord(bytes: Uint8Array): Promise<WordFile> {
  const zip = await JSZip.loadAsync(bytes)
  const part = async (path: string) => {
    const file = zip.file(path)
    if (!file) throw new Error(`The Word file has no ${path}.`)
    return parseXml(await file.async('string'))
  }
  const [document, styles, numbering, relations, core] = await Promise.all(['word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml'].map(part)) as [Element, Element, Element, Element, Element]
  const targets = new Map(relations.children.map(r => [r.attributes['Id'], r.attributes['Target'] ?? '']))
  const media = new Map<string | undefined, Uint8Array>()
  for (const [id, target] of targets) {
    const file = target.startsWith('media/') ? zip.file(`word/${target}`) : null
    if (file) media.set(id, await file.async('uint8array'))
  }
  const named = new Map(styles.children.filter(s => s.name === 'w:style').map(s => [s.attributes['w:styleId'], s]))
  const defaults = child(styles, 'w:docDefaults')
  const style = (id: string) => named.get(id)

  const levels = new Map(numbering.children.filter(n => n.name === 'w:abstractNum').map(n => [n.attributes['w:abstractNumId'], n.children.find(l => l.name === 'w:lvl' && l.attributes['w:ilvl'] === '0')]))
  const numbers = new Map(numbering.children.filter(n => n.name === 'w:num').map(n => [n.attributes['w:numId'], levels.get(value(child(n, 'w:abstractNumId') ?? n))]))
  const counted = new Map<string, number>()
  const labelOf = (number: string): string => {
    const level = numbers.get(number)
    const [format, text] = [child(level, 'w:numFmt'), child(level, 'w:lvlText')]
    if (!format || !text) throw new UnknownWordPart(`w:num ${number}`)
    if (value(format) === 'bullet') return value(text)
    if (value(format) !== 'decimal') return unknown(format)
    const from = child(level, 'w:start')
    const n = (counted.get(number) ?? (from ? Number(value(from)) : 1) - 1) + 1
    counted.set(number, n)
    return value(text).replace('%1', String(n))
  }
  const indentOf = (number: string) => child(child(numbers.get(number), 'w:pPr'), 'w:ind')

  const looks = new Map<string, { shape: Shape; letters: Letters }>()
  const lookOf = (id: string): { shape: Shape; letters: Letters } => {
    const known = looks.get(id)
    if (known) return known
    const element = style(id)
    const based = child(element, 'w:basedOn')
    const under = based ? lookOf(value(based)) : {
      shape: withShape(SHAPE, child(child(defaults, 'w:pPrDefault'), 'w:pPr'), indentOf),
      letters: withLetters(LETTERS, child(child(defaults, 'w:rPrDefault'), 'w:rPr'), style),
    }
    const look = { shape: withShape(under.shape, child(element, 'w:pPr'), indentOf), letters: withLetters(under.letters, child(element, 'w:rPr'), style) }
    looks.set(id, look)
    return look
  }

  const pictureOf = (drawing: Element): Picture => {
    const inline = within(drawing, ['wp:inline'])
    const size = within(inline, ['wp:extent']).attributes
    const blip = within(inline, ['a:graphic', 'a:graphicData', 'pic:pic', 'pic:blipFill', 'a:blip'])
    return { bytes: media.get(blip.attributes['r:embed']) ?? unknown(blip), width: Number(size['cx']) / EMU_PER_POINT, height: Number(size['cy']) / EMU_PER_POINT }
  }

  const paragraph = (element: Element): Paragraph => {
    const properties = child(element, 'w:pPr')
    const styled = child(properties, 'w:pStyle')
    const look = lookOf(styled ? value(styled) : 'Normal')
    const { number, ...shape } = withShape(look.shape, properties, indentOf)
    const pieces: Piece[] = []
    const run = (r: Element, href: string | null) => {
      const letters = withLetters(look.letters, child(r, 'w:rPr'), style)
      for (const c of r.children) {
        switch (c.name) {
          case 'w:t': pieces.push({ text: letters.caps ? c.text.toUpperCase() : c.text, letters, href }); break
          case 'w:br': pieces.push({ text: c.attributes['w:type'] ? unknown(c) : '\n', letters, href }); break
          case 'w:instrText': pieces.push({ text: c.text.trim() === 'PAGE' ? '' : unknown(c), letters, href, page: true }); break
          case 'w:drawing': pieces.push({ text: '', letters, href, picture: pictureOf(c) }); break
          case 'w:rPr': case 'w:fldChar': break
          default: unknown(c)
        }
      }
    }
    for (const c of element.children) {
      switch (c.name) {
        case 'w:pPr': break
        case 'w:r': run(c, null); break
        case 'w:hyperlink': for (const r of c.children) { if (r.name === 'w:r') run(r, targets.get(c.attributes['r:id']) ?? null); else unknown(r) } break
        default: unknown(c)
      }
    }
    const letters = pieces.length ? look.letters : withLetters(look.letters, child(properties, 'w:rPr'), style)
    return { kind: 'paragraph', ...shape, pieces, letters, label: number === null ? null : labelOf(number) }
  }

  const cell = (element: Element, width: number): Cell => {
    const made: Cell = { width, paragraphs: [], fill: null, top: null, bottom: null, margin: { ...CELL_MARGIN } }
    for (const p of child(element, 'w:tcPr')?.children ?? []) {
      switch (p.name) {
        case 'w:tcW': break
        case 'w:shd': made.fill = colorOf(p.attributes['w:fill']); break
        case 'w:tcBorders':
          for (const side of p.children) {
            if (side.name === 'w:top') made.top = edge(side)
            else if (side.name === 'w:bottom') made.bottom = edge(side)
            else noEdge(side)
          }
          break
        case 'w:tcMar':
          for (const side of p.children) made.margin[side.name.slice(2) as keyof Cell['margin']] = points(side.attributes['w:w'])
          break
        default: unknown(p)
      }
    }
    for (const c of element.children) if (c.name !== 'w:tcPr') made.paragraphs.push(c.name === 'w:p' ? paragraph(c) : unknown(c))
    made.paragraphs = withLargerSpace(made.paragraphs)
    return made
  }

  const table = (element: Element): Table => {
    const made: Table = { kind: 'table', rows: [], top: null, bottom: null, inside: null }
    const widths = child(element, 'w:tblGrid')?.children.map(c => points(c.attributes['w:w'])) ?? []
    for (const c of element.children) {
      if (c.name === 'w:tblGrid') continue
      if (c.name === 'w:tr') {
        const kind = child(c, 'w:trPr')
        for (const p of kind?.children ?? []) if (p.name !== 'w:cantSplit' && p.name !== 'w:tblHeader') unknown(p)
        const heads = child(kind, 'w:tblHeader')
        const cells = c.children.filter(x => x.name !== 'w:trPr')
        made.rows.push({ header: !!heads && isOn(heads), cells: cells.map((x, i) => (x.name === 'w:tc' ? cell(x, widths[i] ?? 0) : unknown(x))) })
      } else if (c.name === 'w:tblPr') {
        for (const p of c.children) {
          if (p.name === 'w:tblW' || p.name === 'w:tblLayout') continue
          if (p.name !== 'w:tblBorders') unknown(p)
          for (const side of p.children) {
            if (side.name === 'w:top') made.top = edge(side)
            else if (side.name === 'w:bottom') made.bottom = edge(side)
            else if (side.name === 'w:insideH') made.inside = edge(side)
            else noEdge(side)
          }
        }
      } else unknown(c)
    }
    return made
  }

  const body = child(document, 'w:body') ?? unknown(document)
  const section = child(body, 'w:sectPr') ?? unknown(body)
  const blocks = withLargerSpace(body.children.filter(c => c !== section).map(c => (c.name === 'w:p' ? paragraph(c) : c.name === 'w:tbl' ? table(c) : unknown(c))))

  const running = async (name: 'header' | 'footer'): Promise<Running> => {
    const of = async (type: 'default' | 'first') => {
      const reference = section.children.find(c => c.name === `w:${name}Reference` && c.attributes['w:type'] === type)
      if (!reference) return []
      return withLargerSpace((await part(`word/${targets.get(reference.attributes['r:id'])}`)).children.map(c => (c.name === 'w:p' ? paragraph(c) : unknown(c))))
    }
    const usual = await of('default')
    return { default: usual, first: child(section, 'w:titlePg') ? await of('first') : usual }
  }
  const size = child(section, 'w:pgSz')?.attributes ?? {}
  const margin = child(section, 'w:pgMar')?.attributes ?? {}
  return {
    title: child(core, 'dc:title')?.text ?? '',
    page: { width: points(size['w:w']), height: points(size['w:h']) },
    margin: { top: points(margin['w:top']), bottom: points(margin['w:bottom']), left: points(margin['w:left']), right: points(margin['w:right']), header: points(margin['w:header']), footer: points(margin['w:footer']) },
    header: await running('header'),
    footer: await running('footer'),
    blocks,
  }
}
