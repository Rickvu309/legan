import { posix } from 'node:path'
import yauzl from 'yauzl'
import { CUT, DAMAGED, HELD_CHARS, TEXT_LIMITS, cleanText, linesOf, type Cut, type Damage, type ReadLine } from './text.ts'

export const ZIP_LIMITS = { entries: 5000, entryBytes: 64 * 1024 * 1024, totalBytes: 192 * 1024 * 1024 }

type Zip = { names(): string[]; has(name: string): boolean; read(name: string): Promise<string> }

function openZip(bytes: Uint8Array): Promise<Zip> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { lazyEntries: true, autoClose: false, strictFileNames: false, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) return reject(error ?? new Error('zip_unreadable'))
      if (zip.entryCount > ZIP_LIMITS.entries) return reject(new Error('zip_too_many_entries'))
      const entries = new Map<string, yauzl.Entry>()
      let total = 0
      zip.on('error', reject)
      zip.on('entry', (entry: yauzl.Entry) => {
        entries.set(entry.fileName, entry)
        zip.readEntry()
      })
      zip.on('end', () =>
        resolve({
          names: () => [...entries.keys()],
          has: name => entries.has(name),
          read: name =>
            new Promise<string>((done, fail) => {
              const entry = entries.get(name)
              if (!entry) return fail(new Error('zip_entry_missing'))
              if (entry.uncompressedSize > ZIP_LIMITS.entryBytes) return fail(new Error('zip_entry_too_large'))
              total += entry.uncompressedSize
              if (total > ZIP_LIMITS.totalBytes) return fail(new Error('zip_too_large'))
              zip.openReadStream(entry, (openError, stream) => {
                if (openError || !stream) return fail(openError ?? new Error('zip_entry_unreadable'))
                const chunks: Buffer[] = []
                stream.on('data', (chunk: Buffer) => chunks.push(chunk))
                stream.on('error', fail)
                stream.on('end', () => {
                  try {
                    done(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
                  } catch (decodeError) {
                    fail(decodeError)
                  }
                })
              })
            }),
        }),
      )
      zip.readEntry()
    })
  })
}

type Token = { tag: string; close: boolean; selfClose: boolean; attrs: string; bindings: Map<string, string> } | { text: string }

const PIECE = 1_000_000
const ATTR_CHARS = 65_536

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] !== '#') return NAMED[entity] ?? whole
    const code = entity[1] === 'x' || entity[1] === 'X' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
}

function* pieces(text: string): Generator<string> {
  let from = 0
  while (text.length - from > PIECE) {
    const entity = text.lastIndexOf('&', from + PIECE - 1)
    const end = entity > from ? entity : from + PIECE
    yield text.slice(from, end)
    from = end
  }
  yield text.slice(from)
}

function tagEnds(xml: string): (from: number) => number {
  let closable: Uint8Array | null = null
  const fromTheEnd = () => {
    const known = new Uint8Array(xml.length + 1)
    let inDouble = 0
    let inSingle = 0
    for (let at = xml.length - 1; at >= 0; at--) {
      const code = xml.charCodeAt(at)
      const after = known[at + 1] ?? 0
      known[at] = code === CLOSE ? 1 : code === DOUBLE ? inDouble : code === SINGLE ? inSingle : after
      if (code === DOUBLE) inDouble = after
      if (code === SINGLE) inSingle = after
    }
    return known
  }
  return from => {
    if (closable && !closable[from]) return -1
    for (let at = from; at >= 0 && at < xml.length; at++) {
      const code = xml.charCodeAt(at)
      if (code === CLOSE) return at
      if (code !== DOUBLE && code !== SINGLE) continue
      at = xml.indexOf(code === DOUBLE ? '"' : "'", at + 1)
      if (at < 0) break
    }
    closable = fromTheEnd()
    return -1
  }
}

const CLOSE = 62
const DOUBLE = 34
const SINGLE = 39
const SECTIONS = [{ start: '<![CDATA[', end: ']]>', text: true }, { start: '<!--', end: '-->', text: false }, { start: '<?', end: '?>', text: false }]

const runsOver = (attrs: string): boolean => /[<"']|;\S/.test(attrs.replace(/"[^"]*"|'[^']*'/g, ';'))

const PREFIX_LIMIT = 256
const DECLARATION_LIMIT = 512
const namespaces = new Map([['http://schemas.openxmlformats.org/package/2006/relationships', 'pkg:']])
for (const [part, prefix] of Object.entries({ spreadsheetml: '', wordprocessingml: 'w:', drawingml: 'a:', presentationml: 'p:' })) {
  namespaces.set(`http://schemas.openxmlformats.org/${part}/2006/main`, prefix)
  namespaces.set(`http://purl.oclc.org/ooxml/${part}/main`, prefix)
}
for (const uri of ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships']) namespaces.set(uri, 'r:')

const changesTag = (key: string, prefix?: string) => prefix !== undefined && prefix !== (key ? key + ':' : '') &&
  (key === '' || key === 'w' || key === 'a' || key === 'p' || (prefix !== '#' && prefix !== 'r:'))

function qualified(name: string, bindings: Map<string, string>, fallback = ''): string {
  const colon = name.indexOf(':')
  if (colon > PREFIX_LIMIT) return ''
  const prefix = bindings.get(colon < 0 ? '' : name.slice(0, colon))
  if (prefix === undefined) return colon < 0 ? fallback + name : name
  if (prefix === '#' || name.indexOf(':', colon + 1) >= 0) return ''
  return prefix + name.slice(colon + 1)
}

function* tokens(xml: string, damaged: () => void = () => {}, fallback = ''): Generator<Token> {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('xml_dtd_refused')
  const endOf = tagEnds(xml)
  const open = new Set(SECTIONS)
  const name = /<(\/?)([\p{L}_][\p{L}\p{M}\p{N}_.:·-]*)/uy
  const bindings = new Map<string, string>()
  const scopes: { depth: number; key: string; previous: string | undefined }[] = []
  let resolutionCount = fallback ? 1 : 0
  function bind(key: string, prefix?: string) {
    resolutionCount += Number(changesTag(key, prefix)) - Number(changesTag(key, bindings.get(key)))
    if (prefix === undefined) bindings.delete(key)
    else bindings.set(key, prefix)
  }
  let seen = false
  let depth = 0
  for (let at = 0; at < xml.length;) {
    if (xml[at] !== '<') {
      const next = xml.indexOf('<', at)
      const end = next < 0 ? xml.length : next
      for (const text of pieces(xml.slice(at, end))) yield { text: decode(text) }
      at = end
      continue
    }
    name.lastIndex = at
    const mark = xml[at + 1]
    const special = mark === '!' || mark === '?'
    const tag = special ? null : name.exec(xml)
    if (tag) {
      const from = name.lastIndex
      const end = endOf(from)
      if (end >= 0) {
        const selfClose = end > from && xml[end - 1] === '/'
        const close = tag[1] === '/'
        const attrs = from === end ? '' : xml.slice(from, selfClose ? end - 1 : end)
        seen = true
        if (!close) depth++
        if (attrs.length >= 8 && !close && attrs.includes('xmlns')) {
          for (const m of attrs.matchAll(attributePattern())) {
            if (m[1] !== 'xmlns' && !m[1]?.startsWith('xmlns:')) continue
            const key = m[1].slice(6)
            if (key.length > PREFIX_LIMIT || scopes.length >= DECLARATION_LIMIT) throw new Error('xml_namespace_limit')
            scopes.push({ depth, key, previous: bindings.get(key) })
            const uri = attributeValue(m)
            bind(key, uri ? namespaces.get(uri) ?? (depth === 1 ? undefined : '#') : undefined)
          }
        }
        if (attrs && attrs.includes('<') && runsOver(attrs)) damaged()
        const raw = tag[2] ?? ''
        yield { tag: resolutionCount ? qualified(raw, bindings, fallback) : raw, close, selfClose, attrs, bindings }
        if (close || selfClose) {
          while (scopes.length && scopes[scopes.length - 1]?.depth === depth) {
            const scope = scopes.pop()
            if (scope) bind(scope.key, scope.previous)
          }
          if (!close || !selfClose) depth--
        }
        at = end + 1
        continue
      }
    }
    const section = !special ? undefined : SECTIONS.find(({ start }) => xml.startsWith(start, at))
    if (section && open.has(section)) {
      const from = at + section.start.length
      const end = xml.indexOf(section.end, from)
      if (end >= 0) {
        if (section.text) for (const text of pieces(xml.slice(from, end))) yield { text }
        at = end + section.end.length
        continue
      }
      open.delete(section)
    }
    damaged()
    at++
  }
  if (!seen || depth) damaged()
}

const attributePattern = () => /(?<![\p{L}\p{M}\p{N}_.:·-])([\p{L}\p{M}\p{N}_.:·-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu
const attributeValue = (match: RegExpExecArray) => decode((match[2] ?? match[3] ?? '').slice(0, ATTR_CHARS))

function attr(attrs: string, name: string): string | undefined {
  const pattern = attributePattern()
  for (let m = pattern.exec(attrs); m; m = pattern.exec(attrs)) if (m[1] === name) return attributeValue(m)
  return undefined
}

function* paragraphs(xml: string, ns: 'w' | 'a'): Generator<string | Cut | Damage> {
  const stack: string[] = []
  const rows: string[][] = []
  let held = 0
  let inText = false
  let damaged = false
  const p = `${ns}:p`
  const t = `${ns}:t`
  const add = (text: string) => {
    stack[stack.length - 1] += text
    held += text.length
  }
  function* emit(line: string) {
    const cells = rows.at(-1)
    if (cells?.length) {
      const before = cells.at(-1) ?? ''
      const text = line.replace(/\s+/g, ' ').trim()
      if (!text) return
      cells[cells.length - 1] = before ? `${before} ${text}` : text
      held += text.length + (before ? 1 : 0)
    }
    else yield* linesOf(line, false)
  }
  for (const token of tokens(xml, () => { damaged = true })) {
    if (held > HELD_CHARS) {
      yield* linesOf(stack.at(-1) ?? '', false)
      yield CUT
      return
    }
    if ('text' in token) {
      if (inText && stack.length) add(token.text)
      else if (inText && /\S/.test(token.text)) damaged = true
      continue
    }
    if (token.tag === p) {
      if (token.selfClose) continue
      if (!token.close) {
        stack.push('')
        held++
      } else if (stack.length) {
        const line = stack.pop() ?? ''
        held -= line.length + 1
        yield* emit(line)
      }
    } else if (token.tag === `${ns}:tr` && !token.selfClose) {
      if (!token.close) {
        rows.push([])
        held++
      } else if (rows.length) {
        const cells = rows.pop() ?? []
        const line = cells.join('\t')
        held -= line.length + (cells.length ? 2 : 1)
        yield* emit(line)
      }
    } else if (token.tag === `${ns}:tc` && !token.close && rows.length) {
      rows.at(-1)?.push('')
      held++
    } else if (token.tag === t) {
      if (token.close && !inText) damaged = true
      inText = !token.close && !token.selfClose
    } else if (stack.length && !token.close && (token.tag === `${ns}:tab` || token.tag === 'w:tab')) {
      add(' ')
    } else if (stack.length && !token.close && (token.tag === `${ns}:br` || token.tag === 'w:cr')) {
      add('\n')
    }
  }
  if (damaged || stack.length || rows.length) yield DAMAGED
}

function* textLines(xml: string, ns: 'w' | 'a', slide?: number): Generator<ReadLine> {
  for (const text of paragraphs(xml, ns)) yield typeof text !== 'string' ? text : slide === undefined ? { text } : { text, slide }
}

const PART_REFERENCES = 100_000

function relationships(xml: string, from: string, damaged?: () => void): Map<string, string | null> {
  const map = new Map<string, string | null>()
  for (const token of tokens(xml, damaged, 'pkg:')) {
    if ('text' in token || token.tag !== 'pkg:Relationship' || token.close) continue
    const id = attr(token.attrs, 'Id')
    const target = attr(token.attrs, 'Target')
    if (!id || !target) continue
    if (map.size >= PART_REFERENCES) break
    map.set(id, attr(token.attrs, 'TargetMode') === 'External' ? null : target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join(posix.dirname(from), target)))
  }
  return map
}

function relsPath(part: string): string {
  return posix.join(posix.dirname(part), '_rels', `${posix.basename(part)}.rels`)
}

const byNumber = (a: string, b: string) => Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0)

const SHEET_NAME = 200

function* listedParts(xml: string, listTag: string, itemTag: string, damaged: () => void) {
  let inList = false
  for (const token of tokens(xml, damaged)) {
    if ('text' in token) continue
    if (token.tag === listTag) inList = !token.close && !token.selfClose
    else if (inList && token.tag === itemTag && !token.close) {
      let id: string | undefined
      for (const match of token.attrs.matchAll(attributePattern())) {
        if (match[1]?.endsWith(':id') && qualified(match[1], token.bindings) === 'r:id') {
          id = attributeValue(match)
          break
        }
      }
      yield { id, name: attr(token.attrs, 'name') }
    }
  }
}

async function orderedParts(zip: Zip, main: string, listTag: string, itemTag: string, fallback: RegExp, workbook?: string): Promise<{ parts: Array<{ part: string; name?: string }>; lost: boolean }> {
  let missing = false
  let unnamed = false
  let damaged = false
  const mark = () => { damaged = true }
  const links = relsPath(main)
  if (workbook !== undefined || zip.has(links)) {
    const rels = zip.has(links) ? relationships(await zip.read(links), main, mark) : new Map<string, string | null>()
    const parts: Array<{ part: string; name?: string }> = []
    for (const { id, name } of listedParts(workbook ?? await zip.read(main), listTag, itemTag, mark)) {
      const part = rels.get(id ?? '')
      if (!id) unnamed = true
      else if (part !== null && !(part && zip.has(part))) missing = true
      if (part && zip.has(part)) parts.push(name === undefined ? { part } : { part, name: name.slice(0, SHEET_NAME).toWellFormed() })
      if (parts.length >= ZIP_LIMITS.entries) break
    }
    if (parts.length) return { parts, lost: missing || unnamed || damaged }
  }
  return { parts: zip.names().filter(name => fallback.test(name)).toSorted(byNumber).map(part => ({ part })), lost: missing || (workbook !== undefined && (unnamed || damaged)) }
}

export async function* docxLines(bytes: Uint8Array): AsyncGenerator<Iterable<ReadLine>> {
  const zip = await openZip(bytes)
  if (!zip.has('word/document.xml')) throw new Error('docx_missing_document')
  yield textLines(await zip.read('word/document.xml'), 'w')
}

export async function* pptxLines(bytes: Uint8Array): AsyncGenerator<Iterable<ReadLine>> {
  const zip = await openZip(bytes)
  if (!zip.has('ppt/presentation.xml')) throw new Error('pptx_missing_presentation')
  const { parts: slides, lost } = await orderedParts(zip, 'ppt/presentation.xml', 'p:sldIdLst', 'p:sldId', /^ppt\/slides\/slide\d+\.xml$/)
  if (lost) yield [DAMAGED]
  for (const [index, { part }] of slides.entries()) yield textLines(await zip.read(part), 'a', index + 1)
}

const SHARED_STRINGS = 4_000_000
const CELL_FORMATS = 100_000
const room = (text: string, more: string) => (text.length > HELD_CHARS ? text : text + more)

function sharedStrings(xml: string, damaged: () => void): string[] {
  const out: string[] = []
  let current: string | null = null
  let inText = false
  let phonetic = false
  for (const token of tokens(xml, damaged)) {
    if ('text' in token) {
      if (current !== null && inText && !phonetic) current = room(current, token.text)
      continue
    }
    if (token.tag === 'si') {
      if (out.length >= SHARED_STRINGS) throw new Error('xlsx_too_many_strings')
      if (token.selfClose) out.push('')
      else if (!token.close) current = ''
      else {
        out.push(current ?? '')
        current = null
      }
    } else if (token.tag === 'rPh') phonetic = !token.close && !token.selfClose
    else if (token.tag === 't') inText = !token.close && !token.selfClose
  }
  return out
}

type Shown = { date: boolean; clock: boolean }
type Workbook = { shared: string[]; formats: (Shown | null)[]; from1904: boolean; damaged: () => void }
type SheetRow = { row: number; cells: Map<number, string>; last: number }

const LAST_COLUMN = 16_384
const DAY_SECONDS = 86_400
const DATE: Shown = { date: true, clock: false }
const CLOCK: Shown = { date: false, clock: true }
const BUILT_IN_FORMATS = new Map<number, Shown>([
  ...[14, 15, 16, 17, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58].map((id): [number, Shown] => [id, DATE]),
  ...[18, 19, 20, 21, 32, 33].map((id): [number, Shown] => [id, CLOCK]),
  [22, { date: true, clock: true }],
])

function shownBy(formatCode: string): Shown | null {
  const code = (formatCode.replace(/"[^"]*"|[\\_*]./gsu, '').split(';')[0] ?? '').toLowerCase()
  if (/\[(?:h+|m+|s+)\]/.test(code)) return null
  const fields = code.replace(/\[[^[\]]*\]|am\/pm|a\/p/g, '').replace(/s\.0+/g, 's')
  if (/[#?0]/.test(fields)) return null
  const clock = fields.includes('h')
  const date = /[yd]|mmm/.test(fields) || (fields.includes('m') && !clock && !fields.includes('s'))
  return date || clock ? { date, clock } : null
}

function cellFormats(xml: string, damaged: () => void): (Shown | null)[] {
  const custom = new Map<number, Shown | null>()
  const formats: (Shown | null)[] = []
  let inCells = false
  for (const token of tokens(xml, damaged)) {
    if ('text' in token) continue
    if (token.tag === 'cellXfs') inCells = !token.close && !token.selfClose
    else if (token.close) continue
    else if (token.tag === 'numFmt' && custom.size < CELL_FORMATS) custom.set(Number(attr(token.attrs, 'numFmtId')), shownBy(attr(token.attrs, 'formatCode') ?? ''))
    else if (inCells && token.tag === 'xf' && formats.length < CELL_FORMATS) {
      const id = Number(attr(token.attrs, 'numFmtId') ?? 0)
      formats.push(custom.get(id) ?? (custom.has(id) ? null : BUILT_IN_FORMATS.get(id) ?? null))
    }
  }
  return formats
}

function startsIn1904(xml: string, damaged: () => void): boolean {
  for (const token of tokens(xml, damaged)) if (!('text' in token) && token.tag === 'workbookPr' && !token.close) return ['1', 'true'].includes(attr(token.attrs, 'date1904') ?? '')
  return false
}

function calendarDay(day: number, from1904: boolean): string {
  if (!from1904 && day === 60) return '1900-02-29'
  const epoch = from1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, day < 60 ? 31 : 30)
  return new Date(epoch + day * DAY_SECONDS * 1000).toISOString().slice(0, 10)
}

function moment(value: string, shown: Shown, from1904: boolean): string {
  const serial = Number(value)
  if (!(serial >= 0 && serial <= (from1904 ? 2_957_003 : 2_958_465))) return value
  const seconds = Math.round(serial * DAY_SECONDS)
  const day = Math.floor(seconds / DAY_SECONDS)
  const hasDay = shown.date && (from1904 || day >= 1)
  if (!hasDay && !shown.clock) return value
  const time = new Date((seconds % DAY_SECONDS) * 1000).toISOString().slice(11, seconds % 60 ? 19 : 16)
  return [hasDay && calendarDay(day, from1904), shown.clock && time].filter(Boolean).join(' ')
}

function cellText(value: string, type: string, style: number, { shared, formats, from1904, damaged }: Workbook): string {
  if (!value.trim()) return ''
  if (type === 's') {
    const text = shared[Number(value)]
    if (text === undefined) damaged()
    return text ?? ''
  }
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE'
  if (type === 'd') return value.replace(/T00:00(?::00(?:\.0+)?)?Z?$/, '').replace('T', ' ')
  const shown = type === 'n' ? formats[style] : null
  if (shown === undefined && style !== 0 && style < CELL_FORMATS) damaged()
  return shown ? moment(value, shown, from1904) : value
}

function columnOf(reference: string | undefined): number | null {
  const letters = /^([A-Z]{1,3})\d+$/.exec(reference ?? '')?.[1]
  if (!letters) return null
  const column = [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0)
  return column <= LAST_COLUMN ? column : null
}

function sheetRows(xml: string, book: Workbook, left: { chars: number; lines: number }): { rows: SheetRow[]; tooWide: boolean } {
  const rows: SheetRow[] = []
  let row: SheetRow | null = null
  let column = 0
  let type = ''
  let style = 0
  let value: string | null = null
  let capture = false
  let rowCount = 0
  let chars = 0
  let tooWide = false
  for (const token of tokens(xml, book.damaged)) {
    if ('text' in token) {
      if (capture && value !== null) value = room(value, token.text)
      continue
    }
    if (token.tag === 'row') {
      if (!token.close) {
        rowCount = Number(attr(token.attrs, 'r') ?? rowCount + 1)
        row = { row: rowCount, cells: new Map(), last: 0 }
        column = 0
        if (token.selfClose) row = null
      } else if (row) {
        if (row.last) rows.push(row)
        if (chars > left.chars || rows.length > left.lines) return { rows, tooWide }
        row = null
      }
    } else if (token.tag === 'c') {
      if (!token.close) {
        column = columnOf(attr(token.attrs, 'r')) ?? column + 1
        type = attr(token.attrs, 't') ?? 'n'
        style = Number(attr(token.attrs, 's') ?? 0)
        value = token.selfClose ? null : ''
      } else if (row && value !== null && column > LAST_COLUMN) tooWide = true
      else if (row && value !== null) {
        const text = cleanText(cellText(value, type, style, book)).replaceAll('\t', ' ')
        if (text) {
          row.cells.set(column, text)
          chars += text.length
          row.last = Math.max(row.last, column)
          if (chars > left.chars) return { rows: [...rows, row], tooWide }
        }
        value = null
      }
    } else if (token.tag === 'v' || token.tag === 't') {
      capture = !token.close && !token.selfClose
    }
  }
  return { rows, tooWide }
}

export async function* xlsxLines(bytes: Uint8Array): AsyncGenerator<Iterable<ReadLine>> {
  const zip = await openZip(bytes)
  if (!zip.has('xl/workbook.xml')) throw new Error('xlsx_missing_workbook')
  let damaged = false
  const mark = () => { damaged = true }
  const workbook = await zip.read('xl/workbook.xml')
  const book: Workbook = {
    shared: zip.has('xl/sharedStrings.xml') ? sharedStrings(await zip.read('xl/sharedStrings.xml'), mark) : [],
    formats: zip.has('xl/styles.xml') ? cellFormats(await zip.read('xl/styles.xml'), mark) : [],
    from1904: startsIn1904(workbook, mark),
    damaged: mark,
  }
  const { parts: sheets, lost } = await orderedParts(zip, 'xl/workbook.xml', 'sheets', 'sheet', /^xl\/worksheets\/sheet\d+\.xml$/, workbook)
  if (lost || damaged) yield [DAMAGED]
  let chars = 0
  let count = 0
  let cut = false
  for (const [index, { part, name }] of sheets.entries()) {
    const sheet = name ?? `Sheet${index + 1}`
    damaged = false
    const { rows, tooWide } = sheetRows(await zip.read(part), book, { chars: TEXT_LIMITS.chars - chars, lines: TEXT_LIMITS.lines - count })
    if (damaged) yield [DAMAGED]
    cut ||= tooWide
    const filled = new Set<number>()
    for (const { cells } of rows) for (const column of cells.keys()) filled.add(column)
    const used = [...filled].toSorted((a, b) => a - b)
    const lines = function* (): Generator<ReadLine> {
      for (const { row, cells, last } of rows) {
        let text = ''
        for (const column of used) {
          if (column > last) break
          text += cells.get(column) ?? ''
          if (column < last) text += '\t'
        }
        chars += text.length
        count++
        yield { text, sheet, row }
        if (chars > TEXT_LIMITS.chars || count > TEXT_LIMITS.lines) return
      }
    }
    yield lines()
    if (chars > TEXT_LIMITS.chars || count > TEXT_LIMITS.lines) {
      yield [CUT]
      return
    }
  }
  if (cut) yield [CUT]
}
