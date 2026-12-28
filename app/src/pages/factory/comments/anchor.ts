import type { Block, FactoryComment } from '../../../../../shared/index.ts'
import type { DocContent } from '../kit/spec.ts'

export type Quote = NonNullable<FactoryComment['quote']>

export type Span = { block: string; start: number; end: number }

type Piece = { id: string; text: string; whole: boolean; from: number }

type Flat = { pieces: Piece[]; text: string; at: { piece: number; offset: number }[] }

const SURE_LENGTH = 12
const EDGE_LENGTH = 4
const KEPT = 0.8

const bare = (text: string) => text.replaceAll('\u200b', '')
const flat = (text: string) => text.replace(/[\n\u200b]/g, '')

export const isWhole = (block: Block): boolean => block.type === 'code' || block.type === 'table' || block.type === 'picture' || block.type === 'issue' || block.type === 'doc'

export function plainText(block: Block): string {
  if (block.type === 'table') return block.rows.map(row => row.join('\t')).join('\n')
  if (block.type === 'picture') return bare(block.alt).trim() || 'Picture'
  return 'text' in block ? bare(block.text ?? '') : ''
}

const flats = new WeakMap<readonly Block[], Flat>()

function flatten(body: readonly Block[]): Flat {
  const known = flats.get(body)
  if (known) return known
  const made: Flat = { pieces: [], text: '', at: [] }
  for (const [piece, block] of body.entries()) {
    const text = plainText(block)
    made.pieces.push({ id: block.id, text, whole: isWhole(block), from: made.at.length })
    for (let offset = 0; offset < text.length; offset++) if (text[offset] !== '\n') made.at.push({ piece, offset })
    made.text += flat(text)
  }
  flats.set(body, made)
  return made
}

function occurrences(text: string, words: string, from: number, to: number): number[] {
  const found: number[] = []
  for (let i = text.indexOf(words, from); i >= 0 && i < to; i = text.indexOf(words, i + 1)) found.push(i)
  return found
}

const nearest = (found: readonly number[], to: number) => found.reduce((best, i) => Math.abs(i - to) < Math.abs(best - to) ? i : best)

function reworded(text: string, words: string): { from: number; length: number } | null {
  if (words.length < SURE_LENGTH) return null
  let best = { from: 0, length: 0, kept: 0 }
  for (const from of occurrences(text, words.slice(0, EDGE_LENGTH), 0, text.length)) {
    let head = EDGE_LENGTH
    while (head < words.length && text[from + head] === words[head]) head++
    for (const last of occurrences(text, words.slice(-EDGE_LENGTH), from + EDGE_LENGTH, text.length)) {
      const to = last + EDGE_LENGTH
      let tail = EDGE_LENGTH
      while (tail < words.length - head && to - tail - 1 >= from + head && text[to - tail - 1] === words[words.length - tail - 1]) tail++
      const length = to - from
      if (length <= 2 * words.length && head + tail > best.kept) best = { from, length, kept: head + tail }
    }
  }
  return best.kept >= KEPT * words.length ? best : null
}

function spansOf({ pieces, at }: Flat, from: number, length: number): Span[] {
  const spans: Span[] = []
  for (const { piece, offset } of at.slice(from, from + length)) {
    const { id, whole, text } = pieces[piece]!
    const last = spans.at(-1)
    if (last?.block === id) last.end = whole ? text.length : offset + 1
    else spans.push(whole ? { block: id, start: 0, end: text.length } : { block: id, start: offset, end: offset + 1 })
  }
  return spans
}

const criterionOf = (quote: Quote, { body, criteria }: Pick<DocContent, 'body' | 'criteria'>) =>
  body.some(block => block.id === quote.block) ? undefined : criteria.find(one => one.id === quote.block)

export function place(quote: Quote, content: Pick<DocContent, 'body' | 'criteria'>): Span[] | null {
  const criterion = criterionOf(quote, content)
  if (criterion) return [{ block: criterion.id, start: 0, end: criterion.text.length }]
  const doc = flatten(content.body)
  const words = flat(quote.text)
  const n = doc.pieces.findIndex(piece => piece.id === quote.block)
  const home = doc.pieces[n]
  const wanted = home ? home.from + flat(home.text.slice(0, quote.start)).length : 0
  if (home && words) {
    if (doc.text.startsWith(words, wanted)) return spansOf(doc, wanted, words.length)
    const inside = occurrences(doc.text, words, home.from, doc.pieces[n + 1]?.from ?? doc.text.length)
    if (inside.length) return spansOf(doc, nearest(inside, wanted), words.length)
  }
  if (home?.whole) return [{ block: home.id, start: 0, end: home.text.length }]
  const near = home && reworded(flat(home.text), words)
  if (words.length < SURE_LENGTH) return null
  const found = occurrences(doc.text, words, 0, doc.text.length)
  if (!found.length && near) return spansOf(doc, home.from + near.from, near.length)
  if (!found.length || (!home && found.length > 1)) return null
  return spansOf(doc, nearest(found, wanted), words.length)
}

export function isEdited(quote: Quote, content: Pick<DocContent, 'body' | 'criteria'>): boolean {
  const criterion = criterionOf(quote, content)
  if (criterion) return criterion.text !== quote.text
  const block = content.body.find(one => one.id === quote.block)
  if (block?.type !== 'table' && block?.type !== 'code') return !flatten(content.body).text.includes(flat(quote.text))
  return !flat(plainText(block)).includes(flat(quote.text)) && !flat(quote.text).startsWith(flat(plainText(block)))
}

function wholeText(id: string, { body, criteria }: Pick<DocContent, 'body' | 'criteria'>) {
  const block = body.find(one => one.id === id)
  return { block, text: block ? plainText(block) : criteria.find(one => one.id === id)?.text }
}

export function quoteOf(spans: readonly Span[], { body, criteria }: Pick<DocContent, 'body' | 'criteria'>, shown = ''): Quote | null {
  const first = spans[0]
  if (!first) return null
  const texts = spans.map(span => {
    const { block, text } = wholeText(span.block, { body, criteria })
    return block && !isWhole(block) ? text?.slice(span.start, span.end) ?? '' : text ?? ''
  })
  const text = texts.join('\n')
  return text.trim() ? { block: first.block, text, start: first.start } : shown.trim() ? { block: first.block, text: shown.trim(), start: 0 } : null
}

export function wholeOf(id: string, content: Pick<DocContent, 'body' | 'criteria'>): Span | null {
  const { text } = wholeText(id, content)
  return text === undefined ? null : { block: id, start: 0, end: text.length }
}

export function orderOf(at: readonly Span[], { body, criteria }: Pick<DocContent, 'body' | 'criteria'>): number {
  const first = at[0]
  if (!first) return -1
  const n = body.findIndex(one => one.id === first.block)
  if (n < 0) return body.length + criteria.findIndex(one => one.id === first.block)
  return n + first.start / (first.start + 1)
}
