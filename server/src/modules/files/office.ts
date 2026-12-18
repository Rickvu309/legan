import { posix } from 'node:path'
import yauzl from 'yauzl'
import { cleanText, type TextLine } from './text.ts'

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

type Token = { tag: string; close: boolean; selfClose: boolean; attrs: string } | { text: string }

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] !== '#') return NAMED[entity] ?? whole
    const code = entity[1] === 'x' || entity[1] === 'X' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
}

function* tokens(xml: string): Generator<Token> {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('xml_dtd_refused')
  const pattern = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g
  for (const m of xml.matchAll(pattern)) {
    if (m[1] !== undefined) yield { text: m[1] }
    else if (m[3] !== undefined) yield { tag: m[3], close: m[2] === '/', selfClose: m[5] === '/', attrs: m[4] ?? '' }
    else if (m[6] !== undefined) yield { text: decode(m[6]) }
  }
}

function attr(attrs: string, name: string): string | undefined {
  for (const m of attrs.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if (m[1] === name) return decode(m[2] ?? m[3] ?? '')
  return undefined
}

function paragraphs(xml: string, ns: 'w' | 'a'): string[] {
  const out: string[] = []
  const stack: string[] = []
  const rows: string[][] = []
  let inText = false
  const p = `${ns}:p`
  const t = `${ns}:t`
  const emit = (line: string) => {
    const cells = rows.at(-1)
    if (cells?.length) cells[cells.length - 1] = [cells.at(-1), line.replace(/\s+/g, ' ').trim()].filter(Boolean).join(' ')
    else out.push(line)
  }
  for (const token of tokens(xml)) {
    if ('text' in token) {
      if (inText && stack.length) stack[stack.length - 1] += token.text
      continue
    }
    if (token.tag === p) {
      if (token.selfClose) continue
      if (!token.close) stack.push('')
      else if (stack.length) emit(stack.pop() ?? '')
    } else if (token.tag === `${ns}:tr` && !token.selfClose) {
      if (!token.close) rows.push([])
      else if (rows.length) emit((rows.pop() ?? []).join('\t'))
    } else if (token.tag === `${ns}:tc` && !token.close && rows.length) {
      rows.at(-1)?.push('')
    } else if (token.tag === t) {
      inText = !token.close && !token.selfClose
    } else if (stack.length && !token.close && (token.tag === `${ns}:tab` || token.tag === 'w:tab')) {
      stack[stack.length - 1] += ' '
    } else if (stack.length && !token.close && (token.tag === `${ns}:br` || token.tag === 'w:cr')) {
      stack[stack.length - 1] += '\n'
    }
  }
  return out.flatMap(line => line.split('\n'))
}

function relationships(xml: string, from: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const token of tokens(xml)) {
    if ('text' in token || token.tag !== 'Relationship' || token.close) continue
    const id = attr(token.attrs, 'Id')
    const target = attr(token.attrs, 'Target')
    if (!id || !target || attr(token.attrs, 'TargetMode') === 'External') continue
    map.set(id, target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join(posix.dirname(from), target)))
  }
  return map
}

function relsPath(part: string): string {
  return posix.join(posix.dirname(part), '_rels', `${posix.basename(part)}.rels`)
}

const byNumber = (a: string, b: string) => Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0)

async function orderedParts(zip: Zip, main: string, listTag: string, itemTag: string, fallback: RegExp): Promise<Array<{ part: string; name?: string }>> {
  if (zip.has(main) && zip.has(relsPath(main))) {
    const rels = relationships(await zip.read(relsPath(main)), main)
    const parts: Array<{ part: string; name?: string }> = []
    let inList = false
    for (const token of tokens(await zip.read(main))) {
      if ('text' in token) continue
      if (token.tag === listTag) inList = !token.close && !token.selfClose
      else if (inList && token.tag === itemTag && !token.close) {
        const part = rels.get(attr(token.attrs, 'r:id') ?? '')
        const name = attr(token.attrs, 'name')
        if (part && zip.has(part)) parts.push(name === undefined ? { part } : { part, name })
      }
    }
    if (parts.length) return parts
  }
  return zip.names().filter(name => fallback.test(name)).toSorted(byNumber).map(part => ({ part }))
}

export async function docxLines(bytes: Uint8Array): Promise<TextLine[]> {
  const zip = await openZip(bytes)
  if (!zip.has('word/document.xml')) throw new Error('docx_missing_document')
  return paragraphs(await zip.read('word/document.xml'), 'w').map(text => ({ text }))
}

export async function pptxLines(bytes: Uint8Array): Promise<TextLine[]> {
  const zip = await openZip(bytes)
  if (!zip.has('ppt/presentation.xml')) throw new Error('pptx_missing_presentation')
  const slides = await orderedParts(zip, 'ppt/presentation.xml', 'p:sldIdLst', 'p:sldId', /^ppt\/slides\/slide\d+\.xml$/)
  const lines: TextLine[] = []
  for (const [index, { part }] of slides.entries()) {
    for (const text of paragraphs(await zip.read(part), 'a')) lines.push({ text, slide: index + 1 })
  }
  return lines
}

function sharedStrings(xml: string): string[] {
  const out: string[] = []
  let current: string | null = null
  let inText = false
  let phonetic = false
  for (const token of tokens(xml)) {
    if ('text' in token) {
      if (current !== null && inText && !phonetic) current += token.text
      continue
    }
    if (token.tag === 'si') {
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

function sheetRows(xml: string, shared: string[]): Array<{ row: number; cells: string[] }> {
  const rows: Array<{ row: number; cells: string[] }> = []
  let row: { row: number; cells: string[] } | null = null
  let cellType = ''
  let value: string | null = null
  let capture = false
  let rowCount = 0
  for (const token of tokens(xml)) {
    if ('text' in token) {
      if (capture && value !== null) value += token.text
      continue
    }
    if (token.tag === 'row') {
      if (!token.close) {
        rowCount = Number(attr(token.attrs, 'r') ?? rowCount + 1)
        row = { row: rowCount, cells: [] }
        if (token.selfClose) row = null
      } else if (row) {
        rows.push(row)
        row = null
      }
    } else if (token.tag === 'c') {
      if (!token.close) {
        cellType = attr(token.attrs, 't') ?? 'n'
        value = token.selfClose ? null : ''
      } else if (row && value !== null) {
        const cell = cellType === 's' ? (shared[Number(value)] ?? '') : cellType === 'b' ? (value === '1' ? 'TRUE' : 'FALSE') : value
        row.cells.push(cell)
        value = null
      }
    } else if (token.tag === 'v' || token.tag === 't') {
      capture = !token.close && !token.selfClose
    }
  }
  return rows
}

export async function xlsxLines(bytes: Uint8Array): Promise<TextLine[]> {
  const zip = await openZip(bytes)
  if (!zip.has('xl/workbook.xml')) throw new Error('xlsx_missing_workbook')
  const shared = zip.has('xl/sharedStrings.xml') ? sharedStrings(await zip.read('xl/sharedStrings.xml')) : []
  const sheets = await orderedParts(zip, 'xl/workbook.xml', 'sheets', 'sheet', /^xl\/worksheets\/sheet\d+\.xml$/)
  const lines: TextLine[] = []
  for (const [index, { part, name }] of sheets.entries()) {
    const sheet = name ?? `Sheet${index + 1}`
    for (const { row, cells } of sheetRows(await zip.read(part), shared)) lines.push({ text: cells.map(cleanText).filter(Boolean).join('\t'), sheet, row })
  }
  return lines
}
