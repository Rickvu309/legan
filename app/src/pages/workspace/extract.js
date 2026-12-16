// The text Legan reads from an uploaded file: its paragraphs, one per line.
// Plain text reads as is. DOCX, PPTX and XLSX are zip archives of XML, read with the browser's own inflater.
// PDF and images give no text, so Legan sees only their names.

const LIMIT = 20000

export async function extractText(file, kind) {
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

function cap(lines) {
  const out = []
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

const slides = names => names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b))
const num = name => Number(name.match(/(\d+)\.xml$/)[1])

async function fromZip(file, pick, block, run) {
  const zip = await openZip(file)
  const lines = []
  for (const name of pick([...zip.keys()])) lines.push(...paragraphs(await zip.get(name)(), block, run))
  return lines
}

// Each <w:p> or <a:p> is one line, made of its <w:t> or <a:t> runs.
function paragraphs(xml, block, run) {
  const text = new RegExp(`<${run}(?:\\s[^>]*)?>([^<]*)</${run}>`, 'g')
  return xml.split(`</${block}>`).map(part => [...part.matchAll(text)].map(m => decode(m[1])).join(''))
}

// The first sheet, one row per line, cells separated by tabs.
async function fromSheet(file) {
  const zip = await openZip(file)
  const shared = zip.has('xl/sharedStrings.xml')
    ? (await zip.get('xl/sharedStrings.xml')()).split('</si>').map(si => [...si.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(m => decode(m[1])).join(''))
    : []
  const sheet = [...zip.keys()].filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b))[0]
  if (!sheet) return []
  return (await zip.get(sheet)()).split('</row>').map(row => [...row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, attrs, body = '']) => {
    const value = body.match(/<v>([^<]*)<\/v>/)?.[1] ?? body.match(/<t(?:\s[^>]*)?>([^<]*)<\/t>/)?.[1] ?? ''
    return / t="s"/.test(attrs) ? shared[Number(value)] ?? '' : decode(value)
  }).filter(Boolean).join('\t'))
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }
const decode = s => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m)

// A map from entry name to a function that inflates that entry to text.
async function openZip(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const view = new DataView(bytes.buffer)
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('Not a zip file')
  const entries = new Map()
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
