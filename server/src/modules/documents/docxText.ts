import type { DocumentLanguage } from './documentLanguage.ts'

const UNITS = 'đồng|triệu|tỷ|nghìn|ngàn|VND|USD|EUR|million|billion|thousand|trillion'
const SPACE_BEFORE = /(?<=\S)[ \u00a0]+([,.;:!?)%])(?=[\s,.;:!?)]|$)/gu
const SPACE_AFTER_OPEN = /\([ \u00a0]+/g
const NUMBER_UNIT = new RegExp(`(\\d)[ ]+(${UNITS})(?=[\\s,.;:!?)]|$)`, 'gu')
const CURRENCY_NUMBER = /\b(VND|USD|EUR)[ ]+(?=\d)/gu

export function typeset(text: string): string {
  if (!text.includes(' ') && !text.includes('\u00a0')) return text
  return text
    .replace(SPACE_BEFORE, '$1')
    .replace(SPACE_AFTER_OPEN, '(')
    .replace(NUMBER_UNIT, '$1\u00a0$2')
    .replace(CURRENCY_NUMBER, '$1\u00a0')
}

const UNIT = '%|‰|x|k|m|b|bn|tỷ|triệu|nghìn|lần|ngày|tháng|năm|giờ|đồng|vnd|usd|days|months|years|hours|million|billion'
const NUMBER = new RegExp(`^[(+\\-−]*(?:[$€£¥]|(?:vnd|usd|eur)\\s)?[+\\-−]?\\d[\\d.,\\s]*(?:(?:${UNIT})\\s*){0,2}\\)?$`, 'iu')
const NO_VALUE = /^(?:\p{Pd}|n\/a)?$/iu
const MOSTLY = 0.75
const TOTAL = /^(?:(?:tổng(?!\s+(?:giám đốc|công ty|cục|thầu|biên tập|thư ký|lãnh sự))|total|grand total)(?=[\s:]|$)|cộng\s*:?$)/iu
const WHOLE = /^toàn(?=\s)/iu

export function numericColumns(rows: string[][]): boolean[] {
  return (rows[0] ?? []).map((_, c) => {
    const values = rows.slice(1).map(r => (r[c] ?? '').trim()).filter(v => !NO_VALUE.test(v))
    return c > 0 && values.length > 0 && values.filter(v => NUMBER.test(v)).length >= values.length * MOSTLY
  })
}

function amountOf(cell: string, decimal: ',' | '.'): number | null {
  const text = cell.trim()
  if (!NUMBER.test(text) || text.includes('%')) return null
  const digits = text.replace(/[^\d.,()\-−]/g, '')
  const plainDigits = digits.replaceAll(decimal === ',' ? '.' : ',', '').replace(decimal, '.').replace(/[()\-−]/g, '')
  const amount = Number(plainDigits)
  if (!plainDigits || Number.isNaN(amount)) return null
  return /^[(\-−]/.test(digits) ? -amount : amount
}

function sumsAbove(rows: string[][], columns: number[], decimal: ',' | '.'): boolean {
  const last = rows.length - 1
  let summable = 0
  let matching = 0
  for (const c of columns) {
    const amounts = rows.slice(1).map(r => amountOf(r[c] ?? '', decimal))
    const total = amounts[last - 1]
    const above = amounts.slice(0, -1)
    if (total === null || total === undefined || total === 0 || above.some(a => a === null)) continue
    summable++
    const sum = above.reduce<number>((a, b) => a + (b ?? 0), 0)
    if (Math.abs(sum - total) <= Math.abs(total) * 0.002) matching++
  }
  return matching > 0 && matching * 2 >= summable && last >= 3
}

export function endsInTotal(rows: string[][]): boolean {
  const columns = numericColumns(rows).flatMap((numeric, c) => (numeric ? [c] : []))
  if (rows.length < 2 || !columns.length) return false
  const label = rows.at(-1)?.[0]?.trim() ?? ''
  return TOTAL.test(label) || (WHOLE.test(label) && (sumsAbove(rows, columns, ',') || sumsAbove(rows, columns, '.')))
}

const CELL_PADDING = 200
const CHAR_WIDTH = 130
const LONGEST_LINE = 36

const longest = (parts: string[]) => parts.reduce((most, part) => Math.max(most, [...part].length), 1)

export function columnWidths(rows: string[][], total: number): number[] {
  const columns = (rows[0] ?? []).map((_, c) => {
    const cells = rows.map(r => r[c] ?? '')
    const word = Math.min(LONGEST_LINE, longest(cells.flatMap(cell => cell.split(/\s+/))))
    const line = Math.min(LONGEST_LINE, longest(cells))
    return { least: CELL_PADDING + word * CHAR_WIDTH, wants: line - word + 1 }
  })
  const least = columns.reduce((sum, c) => sum + c.least, 0)
  const wants = columns.reduce((sum, c) => sum + c.wants, 0)
  const spare = Math.max(0, total - least)
  const squeeze = Math.min(1, total / least)
  return columns.map(c => Math.floor(c.least * squeeze + (spare * c.wants) / wants))
}

type AnyBlock = { type: string; text?: string | undefined; rows?: string[][] | undefined }

export const nextNumber = (before: number, block: { type: string; start?: number | undefined }): number => (block.type !== 'ol' ? 0 : before ? before + 1 : block.start ?? 1)

const plain = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

export function withoutTitle<B extends AnyBlock>(blocks: B[], title: string): B[] {
  const at = blocks.findIndex(b => b.type !== 'p' || b.text?.trim())
  const first = blocks[at]
  return first?.type === 'h' && plain(first.text ?? '') === plain(title) ? blocks.slice(at + 1) : blocks
}

const PROJECT = 'dự án|project'
const FACTS = new RegExp(`^(?:kính gửi|gửi|từ|người gửi|người nhận|khách hàng|ngày|về|v/v|to|from|for|prepared for|prepared by|attention|client|date|subject|re|${PROJECT})\\s*:`, 'iu')
const DATE_LINE = /^(?:[^,:]{2,40},\s*)?ngày\s+\d{1,2}\s*(?:\/|tháng)\s*\d{1,2}\s*(?:\/|năm)\s*\d{4}\.?$/iu
const LONGEST_FACT = 400

const isFact = (b: AnyBlock): boolean => {
  const text = b.type === 'p' ? b.text?.trim() ?? '' : ''
  return text.length <= LONGEST_FACT && (FACTS.test(text) || DATE_LINE.test(text))
}

export function openingOf<B extends AnyBlock>(blocks: B[]): { opening: B[]; rest: B[] } {
  const isBlank = (b: B) => b.type === 'p' && !b.text?.trim()
  const end = blocks.findIndex(b => !isBlank(b) && !isFact(b))
  const facts = end < 0 ? blocks : blocks.slice(0, end)
  const last = facts.findLastIndex(isFact)
  return { opening: facts.slice(0, last + 1).filter(isFact), rest: last < 0 ? blocks : blocks.slice(last + 1) }
}

const PROJECT_LINE = new RegExp(`^(?:${PROJECT})\\s*:`, 'imu')

export function namesProject(title: string, opening: AnyBlock[], project: string): boolean {
  const said = opening.map(b => b.text ?? '')
  return !plain(project) || said.some(text => PROJECT_LINE.test(text)) || [title, ...said].some(text => plain(text).includes(plain(project)))
}

const KEPT_TABLE_ROWS = 6

export const keepsTogether = (rows: string[][]): boolean => rows.length <= KEPT_TABLE_ROWS

const LED_INTO = new Set(['table', 'li', 'ol', 'check', 'quote', 'code'])

export const leadsInto = (block: AnyBlock, next: AnyBlock | undefined): boolean => block.type === 'p' && !!block.text?.trim() && LED_INTO.has(next?.type ?? '')

export type FormattedTable = { rows: string[][]; cellHtml?: (string | null)[][] | undefined }

export function cellHtmlOf(table: FormattedTable): (row: number, column: number) => string | undefined {
  const { rows, cellHtml } = table
  const fits = !!cellHtml && cellHtml.length <= rows.length && cellHtml.every((cells, r) => cells.length <= (rows[r]?.length ?? 0))
  return (row, column) => (fits ? cellHtml[row]?.[column] ?? undefined : undefined)
}

type ChartRows = { chartKind?: string | undefined; rows: string[][] }

const VIETNAMESE = new Intl.NumberFormat('vi-VN', { useGrouping: false, maximumFractionDigits: 20 })
const amountInVietnamese = (cell: string): string =>
  cell.trim() && Number.isFinite(Number(cell)) ? VIETNAMESE.format(Number(cell)) : cell

export function chartInLanguage<T extends ChartRows>(table: T, language: DocumentLanguage): T {
  if (!table.chartKind || language !== 'vi') return table
  return { ...table, rows: table.rows.map((row, r) => row.map((cell, c) => (r && c ? amountInVietnamese(cell) : cell))) }
}
