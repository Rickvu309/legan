import type { Criterion } from '../../../../../shared/index.ts'

const LEAD = /^\s*(?:(?:[-*•]|\d+[.)])(?:\s+|$))?(?:\[[ xX]?\](?:\s+|$))?\s*/

export const linesOf = (text: string): string[] => text.split(/\r?\n/).map(line => line.replace(LEAD, '').trim()).filter(Boolean)

const filled = (row: Criterion): boolean => row.text.trim() !== ''

export const written = (rows: readonly Criterion[]): Criterion[] => rows.filter(filled)

export function withLastEmpty(rows: readonly Criterion[], newId: () => string): Criterion[] {
  const last = rows.at(-1)
  return last && !filled(last) ? [...rows] : [...rows, { id: newId(), text: '' }]
}

export function rowBelow(rows: readonly Criterion[], id: string, newId: () => string): { rows: Criterion[]; focus: string } {
  const at = rows.findIndex(r => r.id === id)
  const next = rows[at + 1]
  if (next && !filled(next)) return { rows: [...rows], focus: next.id }
  const row = { id: newId(), text: '' }
  return { rows: rows.toSpliced(at + 1, 0, row), focus: row.id }
}

export function moved(rows: readonly Criterion[], id: string, by: 1 | -1): Criterion[] | null {
  const list = written(rows)
  const at = list.findIndex(r => r.id === id)
  const row = list[at]
  const to = at + by
  if (!row || to < 0 || to >= list.length) return null
  return list.toSpliced(at, 1).toSpliced(to, 0, row)
}

export function pasted(rows: readonly Criterion[], id: string, lines: readonly string[], newId: () => string): { rows: Criterion[]; focus: string } {
  const at = rows.findIndex(r => r.id === id)
  const row = rows[at]
  const made = lines.map(text => ({ id: newId(), text }))
  const replaces = row && !filled(row)
  return { rows: rows.toSpliced(replaces ? at : at + 1, replaces ? 1 : 0, ...made), focus: made.at(-1)?.id ?? id }
}
