const UNITS = 'đồng|triệu|tỷ|nghìn|ngàn|VND|USD|EUR|million|billion|thousand|trillion'
const SPACE_BEFORE = /(?<=\S)[ \u00a0]+([,.;:!?)%])(?=[\s,.;:!?)]|$)/gu
const SPACE_AFTER_OPEN = /\([ \u00a0]+/g
const NUMBER_UNIT = new RegExp(`(\\d)[ ]+(${UNITS})(?=[\\s,.;:!?)]|$)`, 'gu')
const CURRENCY_NUMBER = /\b(VND|USD|EUR)[ ]+(?=\d)/gu

export function typeset(text: string): string {
  return text
    .replace(SPACE_BEFORE, '$1')
    .replace(SPACE_AFTER_OPEN, '(')
    .replace(NUMBER_UNIT, '$1\u00a0$2')
    .replace(CURRENCY_NUMBER, '$1\u00a0')
}

const VIETNAMESE = /[ăâđêôơưĂÂĐÊÔƠƯàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/u

export function isVietnamese(text: string): boolean {
  const words = text.split(/\s+/).filter(w => /\p{L}/u.test(w))
  return words.filter(w => VIETNAMESE.test(w)).length > words.length * 0.35
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function monthOf(at: Date, vietnamese: boolean): string {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: 'numeric' }).formatToParts(at)
    .filter(p => p.type === 'year' || p.type === 'month').map(p => Number(p.value))
  return vietnamese ? `Tháng ${month} năm ${year}` : `${MONTHS[(month ?? 1) - 1]} ${year}`
}

const UNIT = '%|‰|x|k|m|b|bn|tỷ|triệu|nghìn|lần|ngày|tháng|năm|giờ|đồng|vnd|usd|days|months|years|hours|million|billion'
const NUMBER = new RegExp(`^[(+\\-−]*(?:[$€£¥]|(?:vnd|usd|eur)\\s)?[+\\-−]?\\d[\\d.,\\s]*(?:(?:${UNIT})\\s*){0,2}\\)?$`, 'iu')
const NO_VALUE = /^(?:[-–—]|n\/a)?$/iu
const MOSTLY = 0.75
const TOTAL = /^(?:(?:tổng|total|grand total)(?=[\s:]|$)|cộng\s*:?$)/iu

export function numericColumns(rows: string[][]): boolean[] {
  return (rows[0] ?? []).map((_, c) => {
    const values = rows.slice(1).map(r => (r[c] ?? '').trim()).filter(v => !NO_VALUE.test(v))
    return c > 0 && values.length > 0 && values.filter(v => NUMBER.test(v)).length >= values.length * MOSTLY
  })
}

export const isTotalRow = (row: string[]): boolean => TOTAL.test(row[0]?.trim() ?? '')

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

const plain = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

export function withoutTitle<B extends AnyBlock>(blocks: B[], title: string): B[] {
  const at = blocks.findIndex(b => b.type !== 'p' || b.text?.trim())
  const first = blocks[at]
  return first?.type === 'h' && plain(first.text ?? '') === plain(title) ? blocks.slice(at + 1) : blocks
}

export const wordsIn = (blocks: AnyBlock[]): number =>
  blocks.flatMap(b => (b.rows?.flat() ?? [b.text ?? '']).flatMap(t => t.split(/\s+/))).filter(Boolean).length

export const hasCover = (blocks: AnyBlock[], rule: { fromWords: number; fromHeadings: number }): boolean =>
  wordsIn(blocks) >= rule.fromWords && blocks.filter(b => b.type === 'h').length >= rule.fromHeadings
