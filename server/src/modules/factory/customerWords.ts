import type { Block, Feedback } from '../../../../shared/index.ts'

const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/
export const INVISIBLE = /[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu

const MOST_QUOTES = 20

const linesOf = (text: string): string[] => text.split(LINE_BREAK).map(line => line.replace(/\t/g, ' ').replace(INVISIBLE, '').trim()).filter(Boolean)

export const oneLine = (text: string): string => linesOf(text).join(' ').replace(/\s+/g, ' ')

export const blocksOfWords = (text: string): Block[] => linesOf(text).map((line, i) => ({ id: `w${i + 1}`, type: 'p', text: line }))

const wordsOf = (body: readonly Block[]): string => body.map(block => ('text' in block && typeof block.text === 'string' ? block.text : '')).join('\n')

const quoteLines = (text: string, id: string): Block[] => linesOf(text).map((line, i) => ({ id: i ? `${id}-${i + 1}` : id, type: 'quote', text: line }))

export const keepQuotesClosed = (body: readonly Block[]): Block[] =>
  body.flatMap(block => (block.type === 'quote' ? quoteLines(typeof block.text === 'string' ? block.text : '', block.id) : [block]))

type Said = Pick<Feedback, 'key' | 'body' | 'title' | 'quote'>

export function quoteOf({ body, title, quote }: Said): string {
  const words = wordsOf(body)
  return quote && oneLine(words).includes(oneLine(quote)) ? quote : words.trim() || title
}

export function quotedBody(intro: readonly Block[], said: readonly Said[], source: string): Block[] {
  if (!said.length) return [...intro]
  const shown = said.slice(0, MOST_QUOTES)
  return [
    ...intro,
    { id: 'said', type: 'h', text: 'What customers said' },
    ...shown.flatMap((one, i): Block[] => [...quoteLines(quoteOf(one), `said-${i + 1}`), { id: `said-${i + 1}-from`, type: 'p', text: one.key, html: `<a href="#/feedback/${one.key}">${one.key}</a>` }]),
    ...(said.length > shown.length ? [{ id: 'said-more', type: 'p' as const, text: `${said.length - shown.length} more in ${source}.` }] : []),
  ]
}
