import { todayDay, todayISO, weekEnd } from '../../lib/issueFields.ts'

type ViewRow = { dueSort?: number | null; status?: string; [field: string]: unknown }

const CLOSED: readonly (string | undefined)[] = ['done', 'canceled']

export function matchingRows<T extends ViewRow>(rows: readonly T[], rules: readonly string[], me: string, isWaiting?: (row: T) => boolean | undefined): T[] {
  const values = new Map<string, Set<unknown>>()
  for (const rule of rules) {
    const [field = '', value] = rule.split(':')
    if (field === 'group') continue
    if (!values.has(field)) values.set(field, new Set())
    values.get(field)?.add(value)
  }
  return rows.filter(row => {
    for (const [field, choices] of values) {
      if (field === 'due') {
        const day = row.dueSort
        const now = todayDay()
        const monthStart = now - Number(todayISO().slice(8)) + 1
        if (choices.has('week') && Number(day) >= now && Number(day) <= weekEnd()) continue
        if (day != null && ((choices.has('before') && day < 19) || (choices.has('january') && day >= 1 && day <= 31))) continue
        if (day != null && ((choices.has('overdue') && day < now && !CLOSED.includes(row.status)) || (choices.has('month') && day >= monthStart && day < monthStart + 31))) continue
      } else if (field === 'review') {
        if (choices.has('waiting') && isWaiting!(row)) continue
      } else if (field === 'status' && choices.has('open')) {
        if (!CLOSED.includes(row.status)) continue
      } else if (choices.has(row[field] ?? 'none') || (choices.has('me') && row[field] === me)) continue
      return false
    }
    return true
  })
}
