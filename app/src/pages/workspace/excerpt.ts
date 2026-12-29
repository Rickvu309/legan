const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
const inItsOwnDirection = (text: string) => (RIGHT_TO_LEFT.test(text) ? `\u2068${text}\u2069` : text)
export const quoted = (text: unknown) => `“${inItsOwnDirection(String(text ?? '').trim()) || 'Untitled'}”`

const SHOWN = 140
const BEFORE = 40

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function whole(text: string, at: number): number {
  const found = characters.segment(text).containing(at)
  return found && found.segment.length <= BEFORE ? found.index : /[\uDC00-\uDFFF]/.test(text[at] ?? '') ? at - 1 : at
}

export function excerpt(value: unknown, other: unknown): string {
  const [text, against] = [value, other].map(one => String(one ?? '').replace(/\s+/g, ' ').trim()) as [string, string]
  if (!text) return 'empty'
  if (text.length <= SHOWN) return quoted(text)
  let differs = 0
  while (differs < text.length && text[differs] === against[differs]) differs++
  const from = Math.max(0, Math.min(differs - BEFORE, text.length - SHOWN))
  const word = text.indexOf(' ', from) + 1
  const start = !from ? 0 : word && word <= differs ? word : whole(text, from)
  const space = text.lastIndexOf(' ', start + SHOWN)
  const end = start + SHOWN >= text.length ? text.length : space > Math.max(differs, start + BEFORE) ? space : whole(text, start + SHOWN)
  return quoted(`${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`)
}
