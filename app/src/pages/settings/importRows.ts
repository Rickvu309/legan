import type { ImportError, ImportField, ImportRow, ImportSkippedRow, NewIssueInput } from '../../../../shared/index.ts'
import { cutTitle } from '../../lib/titles/titles.ts'
import { dueFields, issueIdSource } from '../../lib/issueFields.ts'

type Column = ImportField | 'Skip column'
type Match = { id: string; key?: string; name?: string; email?: string }
type MatchField = keyof Match

export class ImportEncodingError extends Error {}

function decodeImport(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
      : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch (cause) {
    throw new ImportEncodingError('Legan can’t read the letters in this file. Save your sheet again as CSV in UTF-8 (in Excel: “CSV UTF-8”), then choose the new file.', { cause })
  }
}

export function parseCsv(input: string | Uint8Array): string[][] {
  const text = typeof input === 'string' ? input : decodeImport(input)
  const out: string[][] = []
  let separator: string | undefined
  let row: string[] = [], cur = '', q = false
  const finishRow = () => {
    row.push(cur)
    if (row.some(cell => cell.trim())) out.push(row)
    else if (!out.length) separator = undefined
    row = []
    cur = ''
  }
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c }
    else if (c === '"') q = true
    else if (c === separator || (!separator && !out.length && (c === ',' || c === ';' || c === '\t'))) {
      separator = c
      row.push(cur)
      cur = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      finishRow()
    } else cur += c
  }
  if (q) throw new Error("A quoted value is missing its closing quote")
  finishRow()
  return out
}

function guess(header: string): Column {
  const h = header.toLowerCase()
  if (/(^|[^a-z])creat(ed|ion)/.test(h) && !h.includes('by')) return 'Creation date'
  if (/title|task|name|subject|summary/.test(h)) return 'Title'
  if (/desc|note|detail/.test(h)) return 'Description'
  if (/owner|assign/.test(h)) return 'Owner'
  if (/team|group/.test(h)) return 'Team'
  if (/due|deadline|date/.test(h)) return 'Due date'
  if (/priority/.test(h)) return 'Priority'
  return 'Skip column'
}
export function guessAll(headers: readonly string[]): Column[] {
  const used = new Set<Column>()
  return headers.map(h => { const g = guess(h); if (g !== 'Skip column' && used.has(g)) return 'Skip column'; used.add(g); return g })
}

const normalize = (text: string | null | undefined): string => (text || '').trim().toLowerCase().normalize('NFC')
const matches = <T extends Match>(items: readonly T[], fields: readonly MatchField[], value: string): T | null => {
  const key = normalize(value)
  if (!key) return null
  for (const field of fields) {
    const hits = items.filter(item => normalize(item[field]) === key)
    if (hits.length) return hits.length === 1 ? hits[0]! : null
  }
  return null
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function creationTime(value: string): string | null {
  const day = value.slice(0, 10), time = value.slice(10)
  if (!validDate(day) || (time && !/^T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(time))) return null
  const at = new Date(time ? value : `${day}T00:00:00`)
  return Number.isFinite(at.getTime()) ? at.toISOString() : null
}

type MapContext<T extends Match> = { people: readonly Match[]; teams: readonly T[]; defaultTeam?: T | undefined }

export function mapRows<T extends Match>(rows: readonly (readonly string[])[], columns: readonly string[], { people, teams, defaultTeam }: MapContext<T>): { ready: ImportRow[]; skipped: ImportSkippedRow[]; undated: number } {
  const ready: ImportRow[] = [], skipped: ImportSkippedRow[] = []
  let undated = 0
  rows.forEach((cells, i) => {
    const read = (name: Column): string => (cells[columns.indexOf(name)] || '').trim()
    const team = read('Team') ? matches(teams, ['id', 'key', 'name'], read('Team')) : defaultTeam
    const owner = matches(people, ['id', 'email', 'name'], read('Owner'))
    const date = read('Due date')
    const created = read('Creation date')
    const createdAt = creationTime(created)
    const priority = normalize(read('Priority')) || 'none'
    const item: ImportRow = {
      row: i + 1, title: read('Title'), description: read('Description'),
      team: team?.id, assignee: owner?.id ?? null, dueDate: date || null, ...(createdAt && { createdAt }),
      priority: priority === 'no priority' ? 'none' : priority,
    }
    let error: ImportError | '' = ''
    if (!item.title) error = 'Missing title'
    else if (!team) error = 'Unknown team'
    else if (date && !validDate(date)) error = 'Use YYYY-MM-DD for the due date'
    else if (!['none', 'urgent', 'high', 'medium', 'low'].includes(item.priority)) error = 'Unknown priority'
    else if (columns.includes('Owner') && !owner) error = read('Owner') ? 'Unknown owner' : 'Missing owner'
    if (error) skipped.push({ ...item, error })
    else {
      ready.push(item)
      if (created && !createdAt) undated++
    }
  })
  return { ready, skipped, undated }
}

export const needsOwner = (row: Pick<ImportSkippedRow, 'error'>): boolean => row.error === 'Missing owner' || row.error === 'Unknown owner'

const issueRef = (id: string | null | undefined): string | null => id as string | null

export function importedIssues(state: Parameters<typeof issueIdSource>[0], rows: readonly ImportRow[], creator: string | null): NewIssueInput[] {
  const next = issueIdSource(state)
  return rows.map(({ team, title, description, priority, assignee, dueDate, createdAt }) => ({
    id: next(team), team: issueRef(team), title: cutTitle(title), description, creator, assignee: issueRef(assignee), priority, ...dueFields(dueDate),
    project: null, status: 'backlog', subscribed: true, labels: [], parent: null, importedPrivate: true, ...(createdAt && { createdAt }),
  }))
}
