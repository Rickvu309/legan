import type { FeedbackType } from '../../../../../shared/index.ts'
import { linesOf, oneLine, titleFrom } from './words.ts'

export const MOST_AT_ONCE = 200
export const MAX_WORDS = 20_000
const MAX_FROM = 320
const MAX_SOURCE = 120

export type PastedItem = { title: string; text: string; from: string; source: string; type: FeedbackType; receivedAt: string | null }

export type PastedRow = { n: number; item: PastedItem; problem: string | null }

export type Pasted = { rows: PastedRow[]; asTable: boolean; skipped: number }

type Field = 'title' | 'text' | 'from' | 'source' | 'type' | 'receivedAt'

const HEADS: Record<Field, readonly string[]> = {
  text: ['text', 'feedback', 'message', 'comment', 'comments', 'description', 'content', 'body', 'quote', 'nội dung', 'góp ý', 'phản hồi'],
  title: ['title', 'subject', 'summary', 'tiêu đề'],
  from: ['from', 'email', 'e-mail', 'name', 'customer', 'user', 'end user', 'person', 'khách hàng', 'người gửi'],
  source: ['source', 'channel', 'via', 'nguồn', 'kênh'],
  type: ['type', 'kind', 'category', 'loại'],
  receivedAt: ['received', 'date', 'created', 'created at', 'received at', 'time', 'ngày'],
}

const TYPES: Record<string, FeedbackType> = {
  bug: 'bug', issue: 'bug', problem: 'bug', lỗi: 'bug',
  request: 'request', 'feature request': 'request', feature: 'request', idea: 'request', enhancement: 'request', 'yêu cầu': 'request',
  question: 'question', 'câu hỏi': 'question', praise: 'praise', 'lời khen': 'praise', other: 'other',
}

export function tableOf(text: string, separator: string): string[][] {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  const endCell = () => {
    rows.at(-1)!.push(cell)
    cell = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (c === '"' && !cell.trim()) {
      quoted = true
      cell = ''
    } else if (c === separator) endCell()
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      endCell()
      rows.push([])
    } else cell += c
  }
  endCell()
  return rows.filter(row => row.some(value => value.trim()))
}

const fieldOf = (head: string): Field | null => {
  const name = head.trim().toLowerCase().replaceAll('_', ' ')
  return (Object.keys(HEADS) as Field[]).find(field => HEADS[field].includes(name)) ?? null
}

const dayOf = (text: string): string | null => {
  const day = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/.exec(text)
  if (!day) return null
  const date = `${day[1]}-${day[2]!.padStart(2, '0')}-${day[3]!.padStart(2, '0')}`
  const noon = new Date(`${date}T12:00:00Z`)
  if (noon.getUTCDate() !== Number(day[3])) return null
  const at = /T\d/.test(text) ? new Date(text.trim()) : noon
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

function problemOf({ text, from, source, receivedAt }: PastedItem, received: string): string | null {
  if (!text) return 'No text'
  if (text.length > MAX_WORDS) return `Over ${MAX_WORDS.toLocaleString('en-US')} characters`
  if (from.length > MAX_FROM) return 'The name or email is too long'
  if (source.length > MAX_SOURCE) return 'The source is too long'
  return received.trim() && !receivedAt ? 'Write the date as 2027-01-31' : null
}

function separatorOf(text: string): { separator: string; fields: (Field | null)[] } | null {
  const first = text.replace(/^\uFEFF/, '').trimStart().split(/\r?\n|\r/, 1)[0] ?? ''
  for (const separator of ['\t', ',', ';']) {
    const fields = (tableOf(first, separator)[0] ?? []).map(fieldOf)
    if (fields.includes('text') || (fields.length > 1 && fields.includes('title'))) return { separator, fields }
  }
  return null
}

export function readPasted(pasted: string, source = ''): Pasted {
  const text = pasted.replace(/^\uFEFF/, '').trimStart()
  const table = separatorOf(text)
  const found: PastedRow[] = table
    ? tableOf(text, table.separator).slice(1).map((cells, i) => {
      const cell = (field: Field) => cells[table.fields.indexOf(field)] ?? ''
      const title = oneLine(cell('title'))
      const words = linesOf(cell('text')).join('\n') || title
      const item: PastedItem = {
        title: title ? titleFrom(title) : titleFrom(words), text: words, from: oneLine(cell('from')), source: oneLine(cell('source')) || source,
        type: TYPES[oneLine(cell('type')).toLowerCase()] ?? 'other', receivedAt: dayOf(cell('receivedAt')),
      }
      return { n: i + 1, item, problem: problemOf(item, cell('receivedAt')) }
    })
    : linesOf(text).map(line => line.replace(/^(?:[-*•]|\d+[.)])\s+/, '')).filter(Boolean).map((line, i) => {
      const item: PastedItem = { title: titleFrom(line), text: line, from: '', source, type: 'other', receivedAt: null }
      return { n: i + 1, item, problem: problemOf(item, '') }
    })
  return { rows: found.slice(0, MOST_AT_ONCE), asTable: !!table, skipped: Math.max(0, found.length - MOST_AT_ONCE) }
}
