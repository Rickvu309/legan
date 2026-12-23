import type { Block, Feedback } from '../../../../../shared/index.ts'

const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/
const INVISIBLE = /[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu
const TITLE = 80

export const linesOf = (text: string): string[] => text.split(LINE_BREAK).map(line => line.replace(/\t/g, ' ').replace(INVISIBLE, '').trim()).filter(Boolean)

export const oneLine = (text: string): string => linesOf(text).join(' ').replace(/\s+/g, ' ')

export const blocksOfWords = (text: string): Block[] => linesOf(text).map((line, i) => ({ id: `w${i + 1}`, type: 'p', text: line }))

export const wordsOf = (body: readonly Block[]): string => linesOf(body.map(block => 'text' in block && typeof block.text === 'string' ? block.text : '').join('\n')).join('\n')

export function titleFrom(text: string): string {
  const [first = ''] = linesOf(text)
  const sentence = /^.{12,}?[.!?。！？](?=\s|$)/u.exec(first)?.[0].replace(/[.。]$/, '') ?? first
  const letters = Array.from(sentence)
  if (letters.length <= TITLE) return sentence
  const cut = letters.slice(0, TITLE - 1).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space > TITLE / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

type Said = Pick<Feedback, 'title' | 'body' | 'quote'>

export const pickedQuote = ({ body, quote }: Said): string | null => {
  const picked = oneLine(quote ?? '')
  return picked && oneLine(wordsOf(body)).includes(picked) ? picked : null
}

export const quoteOf = (said: Said): string => pickedQuote(said) ?? (wordsOf(said.body) || said.title)

export function around(line: string, picked: string | null): [string, string, string] | null {
  const at = picked ? line.indexOf(picked) : -1
  return at < 0 ? null : [line.slice(0, at), picked!, line.slice(at + picked!.length)]
}

export function quotedBody(intro: readonly Block[], said: readonly (Said & { key: string })[], source: string): Block[] {
  if (!said.length) return [...intro]
  const shown = said.slice(0, 20)
  return [
    ...intro,
    { id: 'said', type: 'h', text: 'What customers said' },
    ...shown.flatMap((one, i): Block[] => [
      ...linesOf(quoteOf(one)).map((text, n): Block => ({ id: n ? `said-${i + 1}-${n + 1}` : `said-${i + 1}`, type: 'quote', text })),
      { id: `said-${i + 1}-from`, type: 'p', text: one.key },
    ]),
    ...(said.length > shown.length ? [{ id: 'said-more', type: 'p' as const, text: `${said.length - shown.length} more in ${source}.` }] : []),
  ]
}
