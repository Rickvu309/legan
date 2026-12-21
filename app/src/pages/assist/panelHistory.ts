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

const ORDER = ['Today', 'Yesterday', 'Earlier']

export function panelHistory(state: HistoryState, { issue = null, document = null, current = null, now = new Date().toISOString(), limit = 12 }: { issue?: string | null; document?: string | null; current?: string | null; now?: string; limit?: number } = {}): HistoryGroup[] {
  const about = new Set<string>()
  const rows: Row[] = []
  for (const s of state.agentSessions ?? []) {
    if (s.id === current || s.archivedAt) continue
    const item = itemFor(state, s.id)
    if (!item) continue
    if ((issue && s.issue === issue) || (document && (s.document === document || s.documents?.includes(document)))) about.add(s.id)
    rows.push({ ...item, icon: 'server' })
  }
  for (const r of state.runs ?? []) {
    if (r.kind !== 'chat' || !r.messages?.length || r.id === current || r.archivedAt) continue
    if (issue && r.issue === issue) about.add(r.id)
    rows.push({ ...itemFor(state, r.id)!, icon: 'chat' })
  }
  rows.sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')))
  const groups: HistoryGroup[] = []
  const add = (label: string, row: Row): void => {
    let group = groups.find(g => g.label === label)
    if (!group) groups.push(group = { label, rows: [] })
    group.rows.push(row)
  }
  for (const row of rows.slice(0, limit)) add(about.has(row.id) ? 'about' : dayLabel(row.time, now), row)
  return groups.sort((a, b) => (a.label === 'about' ? -1 : ORDER.indexOf(a.label)) - (b.label === 'about' ? -1 : ORDER.indexOf(b.label)))
}
