import type { AgentSession, Issue, Review } from '../../../shared/index.ts'
import { available } from './available.ts'
import { addDays, isoDay, today } from './today.ts'

export { todayISO } from './today.ts'

type DueFields = { due: string | null; dueFull: string | null; dueSort: number | null; dueDate: string | null }

type DueChoice = { label: string; iso: string; due: string | null }

type ReviewState = 'approved' | 'ready' | 'input' | 'waiting' | 'drafting'

type ReviewEntry = { states: Set<ReviewState>; by: string | null }

export const canAgentRead = (issue: Pick<Issue, 'importedPrivate' | 'project'>): boolean => !issue.importedPrivate || !!issue.project

function daySort(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return (y - 2027) * 372 + (m - 1) * 31 + d
}
export const todayDay = (day: Date = today()): number => daySort(isoDay(day))
export const weekEnd = (day: Date = today()): number => daySort(isoDay(addDays(day, (7 - day.getDay()) % 7)))

export const dueChoices = (day: Date = today()): DueChoice[] => ([
  ['Today', day],
  ['Tomorrow', addDays(day, 1)],
  ['Friday', addDays(day, (12 - day.getDay()) % 7 || 7)],
  ['Next week', addDays(day, 7)],
] as [string, Date][]).map(([label, date]) => ({ label, iso: isoDay(date), due: dueFields(isoDay(date)).due }))
  .filter((choice, n, all) => all.findIndex(other => other.iso === choice.iso) === n)

const STARTED_RUNS: readonly (string | undefined)[] = ['queued', 'running']

export function reviewIndex(reviews: readonly Review[], sessions: readonly Pick<AgentSession, 'issue' | 'runs'>[], me: string): Map<string, ReviewEntry> {
  const index = new Map<string, ReviewEntry>()
  const entry = (id: string): ReviewEntry => {
    if (!index.has(id)) index.set(id, { states: new Set(), by: null })
    return index.get(id)!
  }
  for (const review of reviews) {
    if (!review.issue || ['discarded', 'canceled'].includes(review.status)) continue
    const record = entry(review.issue)
    record.by = review.revisions?.find(rev => rev.n === review.rev)?.by || review.creator
    const owner = review.owner === me
    const pending = review.reviewers.some(p => p.person === me && p.requested && !p.decision && p.role !== 'Observer')
    if (['approved', 'sent'].includes(review.status)) {
      record.states.add('approved')
      continue
    }
    const input = ['needs-input', 'failed', 'changes-requested', 'changes', 'partial'].includes(review.status)
    const ready = ['draft', 'ready', 'waiting', 'audience-approved', 'recovered'].includes(review.status)
    if (ready) record.states.add('ready')
    if (input && owner) record.states.add('input')
    if ((pending && ready) || (owner && (input || (ready && review.status !== 'waiting')))) record.states.add('waiting')
  }
  for (const session of sessions) {
    if (session.issue && STARTED_RUNS.includes(session.runs.at(-1)?.state)) entry(session.issue).states.add('drafting')
  }
  return index
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MON = MONTHS.map(m => m.slice(0, 3))

export function dueISO(issue: Pick<Issue, 'dueDate' | 'due'> | null | undefined): string | null {
  if (!issue) return null
  if (issue.dueDate) return issue.dueDate
  const m = /^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?$/.exec(issue.due || '')
  if (!m) return null
  const mo = MON.indexOf(m[1]!)
  if (mo < 0) return null
  return `${m[3] || 2027}-${String(mo + 1).padStart(2, '0')}-${String(m[2]!).padStart(2, '0')}`
}

export function dueFields(from: string | Partial<DueFields> | null | undefined): DueFields {
  const stored = typeof from === 'object' ? from : null
  const iso = typeof from === 'string' ? from : stored?.dueDate
  if (!iso) return { due: stored?.due ?? null, dueFull: stored?.dueFull || (stored?.due ?? null), dueSort: stored?.dueSort ?? null, dueDate: null }
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  const label = `${MON[m - 1]} ${d}` + (y !== today().getFullYear() ? `, ${y}` : '')
  return { due: label, dueFull: available('demoCalendar') ? `${label}, 9:00 AM ICT` : label, dueSort: daySort(iso), dueDate: iso }
}

type IdSourceState = { issues: readonly Pick<Issue, 'id'>[]; teams: readonly { id: string; key: string }[]; retiredIssues?: readonly string[] | undefined; issueNumbers?: Readonly<Record<string, number>> | undefined; askedChanges?: readonly { collection: string; record: string; stays?: { issues: readonly string[] } | undefined }[] | undefined }

export function issueIdSource({ issues, teams, retiredIssues = [], issueNumbers = {}, askedChanges = [] }: IdSourceState): (team: string | null | undefined) => string {
  const keys = new Map<string | null | undefined, string>(teams.map(t => [t.id, t.key]))
  const last = new Map(Object.entries(issueNumbers))
  const inQuestion = askedChanges.flatMap(ask => (ask.collection === 'issues' ? [ask.record, ...ask.stays?.issues ?? []] : []))
  for (const id of [...issues.map(i => i.id), ...retiredIssues, ...inQuestion]) {
    const match = /^(.+)-(\d+)$/.exec(id)
    if (match) last.set(match[1]!, Math.max(last.get(match[1]!) || 0, Number(match[2])))
  }
  return team => {
    const key = keys.get(team) || 'ISS'
    const next = (last.get(key) || 0) + 1
    last.set(key, next)
    return key + '-' + next
  }
}
