import type { z } from 'zod'
import type { PaintedChart } from '../../../../shared/index.ts'
import { DeckSchema, DocumentBodySchema } from './schemas.ts'

export { LIMITS } from './limits.ts'
export { LAYOUTS } from './schemas.ts'

export type Problem = { path: (string | number)[]; where: string; message: string }
export type Result<T> = { ok: true; value: T } | { ok: false; problems: Problem[] }

type Inline = { id: string; text: string; html?: string | undefined; by?: string | undefined }

export type Block =
  | { type: 'p'; id: string; text: string; html?: string | undefined; by?: string | undefined }
  | { type: 'h'; level?: 1 | 2 | 3 | undefined; id: string; text: string; html?: string | undefined; by?: string | undefined }
  | { type: 'li'; id: string; text: string; html?: string | undefined; by?: string | undefined }
  | { type: 'ol'; start?: number | undefined; id: string; text: string; html?: string | undefined; by?: string | undefined }
  | { type: 'check'; done: boolean; id: string; text: string; html?: string | undefined; by?: string | undefined }
  | { type: 'quote'; id: string; text: string; html?: string | undefined; by?: string | undefined }
  | { type: 'callout'; id: string; text: string; html?: string | undefined; by?: string | undefined }
  | { type: 'code'; id: string; text: string; by?: string | undefined }
  | { type: 'table'; id: string; chartKind?: PaintedChart['kind'] | undefined; rows: string[][]; cellHtml?: (string | null)[][] | undefined; text?: '' | undefined; by?: string | undefined }
  | { type: 'picture'; id: string; file: string; alt: string; width: number; height: number; by?: string | undefined }
  | { type: 'issue'; id: string; ref: string; by?: string | undefined }
  | { type: 'doc'; id: string; ref: string; by?: string | undefined }
export type BlockType = Block['type']
export type TextBlock = Extract<Block, Inline>
export type DocumentBody = Block[]

export type Layout = 'title' | 'action' | 'chart' | 'twoColumn' | 'table' | 'section'
export type Chart = { label: string; unit: string; series: { label: string; value: number }[] }
export type Column = { heading: string; text: string }
export type SlideTable = { columns: string[]; rows: string[][] }
export type Slide = {
  id: string
  layout: Layout
  title: string
  body: string
  notes: string
  source: string
  chart?: Chart | undefined
  columns?: Column[] | undefined
  table?: SlideTable | undefined
}
export type Deck = { slides: Slide[] }
export type DeckFile = {
  slides: {
    id?: string | undefined
    layout: Layout
    title?: string | undefined
    body?: string | undefined
    notes?: string | undefined
    source?: string | undefined
    chart?: Chart | undefined
    columns?: Column[] | undefined
    table?: SlideTable | undefined
  }[]
}

export const MAX_PROBLEMS = 20

const CHART_PARTS: Readonly<Record<string, string>> = { categories: 'category', series: 'series', values: 'value' }

function placeOf(path: (string | number)[], subject: 'block' | 'slide'): string {
  const parts: string[] = []
  let i = 0
  const top = subject === 'slide' ? 'slides' : null
  if (top && path[0] === top && typeof path[1] === 'number') { parts.push(`slide ${path[1] + 1}`); i = 2 }
  else if (!top && typeof path[0] === 'number') { parts.push(`block ${path[0] + 1}`); i = 1 }
  const field: string[] = []
  for (; i < path.length; i++) {
    const key = path[i]
    const next = path[i + 1]
    const chartPart = subject === 'block' ? CHART_PARTS[String(key)] : key === 'series' ? 'point' : undefined
    if (chartPart && typeof next === 'number') { field.push(`${chartPart} ${next + 1}`); i++ }
    else if (key === 'columns' && typeof next === 'number') { field.push(path[i - 1] === 'table' ? `heading ${next + 1}` : `column ${next + 1}`); i++ }
    else if (key === 'rows' && typeof next === 'number') {
      const cell = path[i + 2]
      field.push(typeof cell === 'number' ? `row ${next + 1}, cell ${cell + 1}` : `row ${next + 1}`)
      i += typeof cell === 'number' ? 2 : 1
    }
    else field.push(String(key))
  }
  const head = parts.join('')
  const tail = field.join(' ')
  return head && tail ? `${head}: ${tail}` : head || tail || (subject === 'slide' ? 'deck' : 'document')
}

export const itemLimit = (maximum: number | bigint) => `is too long: at most ${maximum.toLocaleString('en-US')} items`

function messageOf(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type': return `must be ${issue.expected === 'array' ? 'a list' : issue.expected === 'object' ? 'an object' : `a ${issue.expected}`}`
    case 'unrecognized_keys': return `has unknown field${issue.keys.length > 1 ? 's' : ''} ${issue.keys.map(k => `"${k}"`).join(', ')}`
    case 'too_small': return issue.origin === 'string' ? 'must not be empty' : `needs at least ${String(issue.minimum)} ${issue.origin === 'array' ? 'items' : ''}`.trim()
    case 'too_big': return issue.origin === 'array' ? itemLimit(issue.maximum) : `is too long: at most ${issue.maximum.toLocaleString('en-US')} ${issue.origin === 'string' ? 'characters' : ''}`.trim()
    case 'invalid_value': return `must be one of ${issue.values.map(v => JSON.stringify(v)).join(', ')}`
    case 'invalid_union': return 'note' in issue && issue.note === 'No matching discriminator' ? 'has an unknown type' : 'is not valid'
    default: return issue.message
  }
}

export function problemsOf(error: z.ZodError, subject: 'block' | 'slide', within: readonly number[] = []): Problem[] {
  return error.issues.slice(0, MAX_PROBLEMS).map(issue => {
    const path = [...within, ...issue.path.map(p => (typeof p === 'symbol' ? String(p) : p))]
    const where = placeOf(path, subject)
    return { path, where, message: `${where} ${messageOf(issue)}`.replace(/^(slide \d+|block \d+) /, '$1: ') }
  })
}

export function problem(where: string, message: string): Problem {
  return { path: [], where, message: `${where}: ${message}` }
}

export function parseDocumentBody(input: unknown): Result<DocumentBody> {
  const parsed = DocumentBodySchema.safeParse(input)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, problems: problemsOf(parsed.error, 'block') }
}

export function parseDeck(input: unknown): Result<Deck> {
  const parsed = DeckSchema.safeParse(input)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, problems: problemsOf(parsed.error, 'slide') }
}
