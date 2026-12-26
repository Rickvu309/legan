import { setImmediate as nextTurn } from 'node:timers/promises'

const LATIN = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'

const NAMED = new Map<string, string>([
  ...LATIN.split(' ').map((name, i): [string, string] => [name, String.fromCharCode(160 + i)]),
  ...Object.entries({
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
    lsaquo: '‹', rsaquo: '›', hellip: '…', bull: '•', euro: '€', trade: '™', dagger: '†', Dagger: '‡', permil: '‰', minus: '−', le: '≤', ge: '≥', ne: '≠',
    larr: '←', rarr: '→', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '\u200c', zwj: '\u200d', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š',
  }),
])

const windows1252 = new TextDecoder('windows-1252')

function character(code: number): string {
  if (code >= 0x80 && code <= 0x9f) return windows1252.decode(Uint8Array.of(code))
  return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code)
}

const decode = (text: string): string =>
  text.replace(/&(?:#x([0-9a-f]{1,8})|#(\d{1,8})|([a-z]{2,8}\d{0,2}));?/gi, (whole, hex: string | undefined, dec: string | undefined, name: string | undefined) =>
    name ? (NAMED.get(name) ?? whole) : character(hex ? parseInt(hex, 16) : Number(dec)))

const PARAGRAPHS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'table', 'blockquote', 'pre'])
const BLOCKS = new Set(['div', 'li', 'dt', 'dd', 'tr', 'caption', 'section', 'article', 'header', 'footer', 'main', 'aside', 'address', 'center', 'fieldset', 'form', 'figure', 'figcaption', 'body'])
const UNSHOWN = new Set(['script', 'style', 'title'])
const TAG = /<(\/?)([a-z][a-z0-9:]{0,38})/iy
const LAYOUT = /[ \t\r\n\f]+/g
const INVISIBLE = /\u00ad|\u034f|\u200b|\u2060|\ufeff/g

const MAX_ATTRIBUTE_CHARS = 2_600_000

function attribute(tag: string, name: string): string {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
  return decode((found?.[1] ?? found?.[2] ?? found?.[3] ?? '').slice(0, MAX_ATTRIBUTE_CHARS)).trim()
}

function target(href: string): string {
  const mailbox = /^mailto:([^?]+)/i.exec(href)?.[1]
  if (mailbox) return mailbox
  if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) return ''
  const url = new URL(href)
  return (url.hostname.endsWith('.safelinks.protection.outlook.com') && url.searchParams.get('url')) || href
}

export const address = (value: string): string => value.toLowerCase().replace(/^(mailto:|https?:\/\/)/, '').replace(/\/$/, '')

type List = { next: number | null }

const DEEPEST = 10

const quoted = (depth: number): string => '> '.repeat(Math.min(depth, DEEPEST))

const shown = (line: string): string => line.replace(/\u00a0/g, ' ').trimEnd()

class Page {
  private readonly lines: string[] = []
  private line = ''
  private lineEndsInSpace = false
  private lineLength = 0
  private linesLength = 0
  private blanks = 0
  private lineDepth = 0
  private breaks = 0
  private cells = 0
  private atStart = false
  private rowIsEmpty = true
  private tight = false
  private space = false
  private depth = 0
  private lists: List[] = []
  private link: { href: string; text: string } | null = null
  private preformatted = 0
  private readonly linked: (address: string) => string

  constructor(linked: (address: string) => string) {
    this.linked = linked
  }

  isLongerThan(length: number): boolean {
    return this.linesLength + this.lineLength > length + 1
  }

  text(raw: string): void {
    const text = decode(raw).replace(INVISIBLE, '')
    if (this.preformatted) {
      for (const [i, part] of text.replace(/\r\n?/g, '\n').split('\n').entries()) {
        if (i) this.newline()
        if (part) this.write(part)
      }
      return
    }
    const flat = text.replace(LAYOUT, ' ')
    const words = flat.replace(/^ /, '').replace(/ $/, '')
    if (flat.startsWith(' ')) this.space = true
    if (words) this.write(words)
    if (words && flat.endsWith(' ')) this.space = true
  }

  private write(text: string): void {
    this.place()
    if (this.space && this.line && !this.lineEndsInSpace) this.line += ' '
    this.space = false
    const seen = text.trimEnd().length
    if (seen) this.lineLength = this.line.length + seen
    this.line += text
    this.lineEndsInSpace = text.endsWith(' ')
    if (this.link) this.link.text += text
  }

  private place(): void {
    this.atStart = false
    this.rowIsEmpty = false
    if (this.cells && this.line) {
      this.line += ' |'.repeat(this.cells)
      this.lineLength = this.line.length
      this.lineEndsInSpace = false
      this.space = true
    } else if (this.breaks && (this.line || this.lines.length)) this.end(this.breaks)
    this.cells = 0
    this.breaks = 0
    if (!this.line) this.lineDepth = this.depth
  }

  private add(depth: number, text: string): void {
    const line = shown(quoted(depth) + text)
    this.blanks = line ? 0 : this.blanks + 1
    if (line) this.linesLength += line.length + 1
    if (this.blanks <= 2) this.lines.push(line)
  }

  private end(count: number): void {
    this.add(this.lineDepth, this.line)
    this.line = ''
    this.lineLength = 0
    this.space = false
    for (let i = 1; i < count; i++) this.add(Math.min(this.lineDepth, this.depth), '')
  }

  newline(): void {
    this.place()
    this.end(1)
    this.lineDepth = this.depth
  }

  block(breaks: number): void {
    if (!this.atStart) this.breaks = Math.max(this.breaks, breaks)
  }

  paragraph(opens: boolean, tight: boolean): void {
    if (opens) this.tight = tight
    this.block(this.tight || this.lists.length ? 1 : 2)
  }

  row(opens: boolean): void {
    if (!opens) this.breaks = Math.min(this.breaks, 1)
    this.cells = 0
    this.atStart = false
    this.block(1)
    this.rowIsEmpty = true
  }

  cell(): void {
    if (!this.rowIsEmpty) {
      this.cells++
      this.breaks = 0
    }
    this.atStart = true
  }

  quote(by: 1 | -1): void {
    this.depth = Math.max(0, this.depth + by)
  }

  pre(by: 1 | -1): void {
    this.preformatted = Math.max(0, this.preformatted + by)
  }

  list(opens: boolean, numbered: boolean): void {
    if (opens) this.lists.push({ next: numbered ? 1 : null })
    else this.lists.pop()
  }

  item(): void {
    const list = this.lists.at(-1)
    this.write('  '.repeat(Math.min(DEEPEST, Math.max(0, this.lists.length - 1))) + (list?.next ? `${list.next++}.` : '-'))
    this.space = true
    this.atStart = true
  }

  rule(): void {
    this.block(1)
    this.write('----------')
    this.block(1)
  }

  open(href: string): void {
    this.close()
    this.link = { href, text: '' }
  }

  close(): void {
    const link = this.link
    this.link = null
    const text = link?.text.trim()
    if (!link?.href || !text) return
    if (address(text) === address(link.href)) return
    const { space } = this
    this.space = true
    this.write(`(${this.linked(link.href)})`)
    this.space = space
  }

  toString(): string {
    this.close()
    return [...this.lines, shown(quoted(this.lineDepth) + this.line)]
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\n+/, '')
      .trimEnd()
  }
}

function tagEnd(html: string, from: number): number {
  for (let i = from; i >= 0 && i < html.length; i++) {
    const ch = html[i]
    if (ch === '>') return i
    if ((ch === '"' || ch === "'") && /[=\s]/.test(html[i - 1] ?? '')) {
      i = html.indexOf(ch, i + 1)
      if (i < 0) return -1
    }
  }
  return -1
}

const PIECE_CHARS = 16_384
const STEPS = 1000
const TURN_MS = 20

function pieceEnd(html: string, from: number, to: number): number {
  if (to - from <= PIECE_CHARS) return to
  const end = from + PIECE_CHARS
  const cut = html.slice(end - 16, end).search(/&|\r$/)
  return cut < 0 ? end : end - 16 + cut
}

const same = (text: string): string => text

export type Marks = { picture: (alt: string) => string; address: (address: string) => string }

function* reading(html: string, enough: number, { picture, address: linked }: Marks = { picture: same, address: same }): Generator<undefined, string, undefined> {
  const page = new Page(linked)
  const unclosed = new Set<string>()
  let quotesClose = true
  let at = 0
  for (let steps = 1; at < html.length && !page.isLongerThan(enough); steps++) {
    if (steps % STEPS === 0) yield
    const open = html.indexOf('<', at)
    const to = open < 0 ? html.length : open
    while (at < to && !page.isLongerThan(enough)) {
      const end = pieceEnd(html, at, to)
      page.text(html.slice(at, end))
      at = end
      if (at < to) yield
    }
    if (at < to) break
    if (open < 0) break
    if (html.startsWith('<!--', open)) {
      const end = unclosed.has('<!--') ? -1 : html.indexOf('-->', open + 4)
      if (end < 0) unclosed.add('<!--')
      at = end < 0 ? open + 4 : end + 3
      continue
    }
    TAG.lastIndex = open
    const tag = TAG.exec(html)
    if (!tag && !'!?/'.includes(html[open + 1] ?? ' ')) {
      page.text('<')
      at = open + 1
      continue
    }
    let end = quotesClose ? tagEnd(html, open + 1) : -1
    if (end < 0) {
      quotesClose = false
      end = html.indexOf('>', open)
    }
    if (end < 0) break
    at = end + 1
    if (!tag) continue
    const source = html.slice(open, end)
    const closes = tag[1] === '/'
    const name = (tag[2] ?? '').toLowerCase()
    if (UNSHOWN.has(name)) {
      if (closes || unclosed.has(name)) continue
      const closer = new RegExp(`</${name}`, 'gi')
      closer.lastIndex = at
      const found = closer.exec(html)
      if (found) at = found.index
      else unclosed.add(name)
      continue
    }
    if (name === 'br') page.newline()
    else if (name === 'hr') page.rule()
    else if (name === 'a') {
      if (closes) page.close()
      else page.open(target(attribute(source, 'href')))
    } else if (name === 'img') {
      const alt = attribute(source, 'alt').replace(LAYOUT, ' ')
      if (alt) page.text(` [${picture(alt).replace(/&/g, '&amp;')}] `)
    } else if (name === 'td' || name === 'th') {
      if (!closes) page.cell()
    } else if (name === 'tr') page.row(!closes)
    else if (PARAGRAPHS.has(name)) page.paragraph(!closes, /\sclass=["']?Mso/i.test(source))
    else if (BLOCKS.has(name)) page.block(1)
    if (name === 'blockquote') page.quote(closes ? -1 : 1)
    if (name === 'pre') page.pre(closes ? -1 : 1)
    if (name === 'ul' || name === 'ol') page.list(!closes, name === 'ol')
    if (name === 'li' && !closes) page.item()
  }
  return page.toString()
}

export function htmlToText(html: string, marks?: Marks): string {
  const read = reading(html, Infinity, marks)
  let step = read.next()
  while (!step.done) step = read.next()
  return step.value
}

export async function longHtmlToText(html: string, enough: number): Promise<string> {
  const read = reading(html, enough)
  let started = performance.now()
  let step = read.next()
  while (!step.done) {
    if (performance.now() - started > TURN_MS) {
      await nextTurn()
      started = performance.now()
    }
    step = read.next()
  }
  return step.value
}
