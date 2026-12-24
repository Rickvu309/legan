import { itemFor } from './workList.ts'

type HistoryState = Parameters<typeof itemFor>[0]

type Row = NonNullable<ReturnType<typeof itemFor>>

type HistoryGroup = { label: string; rows: Row[] }

const dayOf = (at: string): number => {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function dayLabel(at: string | null, now: string): string {
  if (!at) return 'Earlier'
  const days = Math.round((dayOf(now) - dayOf(at)) / 86400000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return 'Earlier'
}

export function panelHistory(state: HistoryState, { issue = null, document = null, project = null, current = null, now = new Date().toISOString(), limit = 12 }: { issue?: string | null; document?: string | null; project?: string | null; current?: string | null; now?: string; limit?: number } = {}): HistoryGroup[] {
  const item = !!(issue || document || project)
  const about = (s: { issue?: string | null; document?: string | null; documents?: readonly string[]; project?: string | null }): boolean =>
    issue || document ? (!!issue && s.issue === issue) || (!!document && (s.document === document || !!s.documents?.includes(document))) : s.project === project
  const rows: Row[] = []
  for (const s of state.agentSessions ?? []) {
    if (s.id === current || s.archivedAt || (item && !about(s))) continue
    const row = itemFor(state, s.id)
    if (row) rows.push({ ...row, icon: 'server' })
  }
  for (const r of state.runs ?? []) {
    if (r.kind !== 'chat' || !r.messages?.length || r.id === current || r.archivedAt || (item && !about(r))) continue
    rows.push({ ...itemFor(state, r.id)!, icon: 'chat' })
  }
  rows.sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')))
  const shown = rows.slice(0, limit)
  if (item) return shown.length ? [{ label: 'about', rows: shown }] : []
  const groups: HistoryGroup[] = []
  for (const row of shown) {
    const label = dayLabel(row.time, now)
    const group = groups.find(g => g.label === label)
    if (group) group.rows.push(row)
    else groups.push({ label, rows: [row] })
  }
  return groups
}
