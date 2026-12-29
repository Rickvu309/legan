import type { Block } from '../../../../../shared/index.ts'
import type { Drawn } from '../channel.ts'

type RichText = string | RichText[] | { type: string; text: RichText }

type Item = { blocks: RichBlock[]; has_checkbox?: true; is_checked?: true; value?: number }

type Cell = { text: RichText; align: 'left'; valign: 'top'; is_header?: true }

export type RichBlock =
  | { type: 'paragraph' | 'pre'; text: RichText }
  | { type: 'heading'; text: RichText; size: number }
  | { type: 'blockquote'; blocks: RichBlock[] }
  | { type: 'list'; items: Item[] }
  | { type: 'table'; cells: Cell[][]; is_bordered: true }

export type Page = { blocks: RichBlock[]; text: string }

type Unit = { block: RichBlock; plain: string; chars: number; count: number }

const MOST_CHARS = 30_000
const MOST_BLOCKS = 450
const MOST_COLUMNS = 20
const STYLES: Readonly<Record<string, string>> = { b: 'bold', i: 'italic', u: 'underline', s: 'strikethrough', code: 'code' }
const ENTITIES: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' }

function rich(text: string, html?: string | null): RichText {
  if (!html) return text
  const levels: { tag: string; parts: RichText[] }[] = [{ tag: '', parts: [] }]
  for (const [whole, close, tag] of html.matchAll(/<(\/?)([a-z]+)[^>]*>|[^<]+/g)) {
    const top = levels.at(-1)
    if (!top) break
    if (tag === undefined) top.parts.push(whole.replace(/&(?:amp|lt|gt|quot);/g, entity => ENTITIES[entity] ?? entity))
    else if (!close) levels.push({ tag, parts: [] })
    else if (levels.length > 1) {
      levels.pop()
      const type = STYLES[top.tag]
      levels.at(-1)?.parts.push(type ? { type, text: top.parts } : top.parts)
    }
  }
  return levels[0]?.parts ?? text
}

const paragraph = (text: string, html?: string | null): RichBlock => ({ type: 'paragraph', text: rich(text, html) })

const unit = (block: RichBlock, plain: string, count = 1): Unit => ({ block, plain, chars: plain.length, count })

function tableUnit({ rows, cellHtml }: Extract<Block, { type: 'table' }>): Unit {
  const plain = rows.map(row => row.join(' | ')).join('\n')
  if (rows.some(row => row.length > MOST_COLUMNS)) return unit({ type: 'pre', text: plain }, plain)
  const cells = rows.map((row, r) => row.map((text, c): Cell => ({ text: rich(text, cellHtml?.[r]?.[c]), align: 'left', valign: 'top', ...(r === 0 && { is_header: true as const }) })))
  return unit({ type: 'table', cells, is_bordered: true }, plain, rows.length + 1)
}

function unitOf(block: Block, number: number): Unit | null {
  if (block.type === 'table') return tableUnit(block)
  if (block.type === 'issue' || block.type === 'doc') return unit(paragraph(block.ref), block.ref)
  if (block.type === 'picture') return unit(paragraph(`Picture: ${block.alt || 'no description'}`), `Picture: ${block.alt || 'no description'}`)
  if (!block.text) return null
  if (block.type === 'code') return unit({ type: 'pre', text: block.text }, block.text)
  const said = paragraph(block.text, block.html)
  if (block.type === 'h') return unit({ type: 'heading', text: rich(block.text, block.html), size: (block.level ?? 2) + 1 }, block.text)
  if (block.type === 'quote' || block.type === 'callout') return unit({ type: 'blockquote', blocks: [said] }, block.text.replace(/^/gm, '> '), 2)
  if (block.type === 'li') return unit({ type: 'list', items: [{ blocks: [said] }] }, `• ${block.text}`, 3)
  if (block.type === 'ol') return unit({ type: 'list', items: [{ blocks: [said], value: number }] }, `${number}. ${block.text}`, 3)
  if (block.type === 'check') return unit({ type: 'list', items: [{ blocks: [said], has_checkbox: true, ...(block.done && { is_checked: true }) }] }, `${block.done ? '☑' : '☐'} ${block.text}`, 3)
  return unit(said, block.text)
}

const isList = (block: Block): boolean => block.type === 'li' || block.type === 'ol' || block.type === 'check'

function joins(last: RichBlock | undefined, next: RichBlock): boolean {
  if (last?.type === 'blockquote' && next.type === 'blockquote') return last.blocks.push(...next.blocks) > 0
  if (last?.type !== 'list' || next.type !== 'list' || (last.items[0]?.value === undefined) !== (next.items[0]?.value === undefined)) return false
  return last.items.push(...next.items) > 0
}

function add(page: Page, { block, plain }: Unit): void {
  const joined = joins(page.blocks.at(-1), block)
  if (!joined) page.blocks.push(block)
  page.text += `${page.text && (joined ? '\n' : '\n\n')}${plain}`
}

export function pagesOf({ quoted, blocks }: Drawn, source: string): Page[] | null {
  let number = 0
  const units = [
    ...(quoted.length ? [unit(paragraph(quoted.join('\n')), quoted.join('\n'))] : []),
    ...blocks.flatMap((block, i) => {
      number = block.type === 'ol' ? (blocks[i - 1]?.type !== 'ol' && block.start) || number + 1 : isList(block) ? number : 0
      return unitOf(block, number) ?? []
    }),
  ]
  const pages: Page[] = []
  let chars = 0
  let count = 0
  for (const one of units) {
    if (one.chars > MOST_CHARS || one.count > MOST_BLOCKS) return null
    let page = pages.at(-1)
    if (!page || chars + one.chars > MOST_CHARS || count + one.count > MOST_BLOCKS) {
      page = { blocks: [], text: '' }
      pages.push(page)
      chars = 0
      count = 0
    }
    chars += one.chars
    count += one.count
    add(page, one)
  }
  const [only, second] = pages
  return !only || (!second && only.text === source.trim()) ? null : pages
}
