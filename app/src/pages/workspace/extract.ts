const LIMIT = 20000

export async function extractText(file: File, kind: string | null | undefined): Promise<string[] | null> {
  try {
    const lines = kind === 'md' || kind === 'txt' || /\.csv$/i.test(file.name)
      ? (await file.text()).split(/\r?\n/)
      : kind === 'docx' ? await fromZip(file, names => names.filter(n => n === 'word/document.xml'), 'w:p', 'w:t')
      : kind === 'pptx' ? await fromZip(file, slides, 'a:p', 'a:t')
      : kind === 'xlsx' ? await fromSheet(file)
      : null
    return lines && cap(lines)
  } catch {
    return null
  }
}

function cap(lines: string[]): string[] {
  const out: string[] = []
  let size = 0
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line) continue
    if (size + line.length > LIMIT) break
    out.push(line)
    size += line.length
  }
  return out
}

const slides = (names: string[]): string[] => names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b))
const num = (name: string): number => Number(name.match(/(\d+)\.xml$/)![1])

async function fromZip(file: File, pick: (names: string[]) => string[], block: string, run: string): Promise<string[]> {
  const zip = await openZip(file)
  const lines: string[] = []
  for (const name of pick([...zip.keys()])) lines.push(...paragraphs(await zip.get(name)!(), block, run))
  return lines
}

function paragraphs(xml: string, block: string, run: string): string[] {
  const text = new RegExp(`<${run}(?:\\s[^>]*)?>([^<]*)</${run}>`, 'g')
  return xml.split(`</${block}>`).map(part => [...part.matchAll(text)].map(m => decode(m[1]!)).join(''))
}

async function fromSheet(file: File): Promise<string[]> {
  const zip = await openZip(file)
  const shared = zip.has('xl/sharedStrings.xml')
    ? (await zip.get('xl/sharedStrings.xml')!()).split('</si>').map(si => [...si.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(m => decode(m[1]!)).join(''))
    : []
  const sheet = [...zip.keys()].filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b))[0]
  if (!sheet) return []
  return (await zip.get(sheet)!()).split('</row>').map(row => [...row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, attrs, body = '']) => {
    const value = body.match(/<v>([^<]*)<\/v>/)?.[1] ?? body.match(/<t(?:\s[^>]*)?>([^<]*)<\/t>/)?.[1] ?? ''
    return / t="s"/.test(attrs!) ? shared[Number(value)] ?? '' : decode(value)
  }).filter(Boolean).join('\t'))
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }
const decode = (s: string): string => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m)

async function openZip(file: File): Promise<Map<string, () => Promise<string>>> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const view = new DataView(bytes.buffer)
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('Not a zip file')
  const entries = new Map<string, () => Promise<string>>()
  let at = view.getUint32(end + 16, true)
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    if (view.getUint32(at, true) !== 0x02014b50) break
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    entries.set(name, () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      const data = bytes.subarray(start, start + size)
      if (method === 0) return Promise.resolve(new TextDecoder().decode(data))
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
    })
  }
  return entries
}
