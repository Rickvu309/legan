import { available } from './available.js'
import { addDays, isoDay, today } from './today.js'

export { todayISO } from './today.js'

export const canAgentRead = issue => !issue.importedPrivate || !!issue.project

function daySort(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return (y - 2027) * 372 + (m - 1) * 31 + d
}
export const todayDay = (day = today()) => daySort(isoDay(day))
export const weekEnd = (day = today()) => daySort(isoDay(addDays(day, (7 - day.getDay()) % 7)))

export const dueChoices = (day = today()) => [
  ['Today', day],
  ['Tomorrow', addDays(day, 1)],
  ['Friday', addDays(day, (12 - day.getDay()) % 7 || 7)],
  ['Next week', addDays(day, 7)],
].map(([label, date]) => ({ label, iso: isoDay(date), due: dueFields(isoDay(date)).due }))
  .filter((choice, n, all) => all.findIndex(other => other.iso === choice.iso) === n)

export function reviewIndex(reviews, sessions, me) {
  const index = new Map()
  const entry = id => {
    if (!index.has(id)) index.set(id, { states: new Set(), by: null })
    return index.get(id)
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
    if (session.issue && ['queued', 'running'].includes(session.runs.at(-1)?.state)) entry(session.issue).states.add('drafting')
  }
  return index
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MON = MONTHS.map(m => m.slice(0, 3))

export function dueISO(issue) {
  if (!issue) return null
  if (issue.dueDate) return issue.dueDate
  const m = /^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?$/.exec(issue.due || '')
  if (!m) return null
  const mo = MON.indexOf(m[1])
  if (mo < 0) return null
  return `${m[3] || 2027}-${String(mo + 1).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`
}

export function dueFields(iso) {
  if (!iso) return { due: null, dueFull: null, dueSort: null, dueDate: null }
  const [y, m, d] = iso.split('-').map(Number)
  const label = `${MON[m - 1]} ${d}` + (y !== today().getFullYear() ? `, ${y}` : '')
  return { due: label, dueFull: available('demoCalendar') ? `${label}, 9:00 AM ICT` : label, dueSort: daySort(iso), dueDate: iso }
}

export function issueIdSource({ issues, teams, retiredIssues = [] }) {
  const keys = new Map(teams.map(t => [t.id, t.key]))
  const last = new Map()
  for (const id of [...issues.map(i => i.id), ...retiredIssues]) {
    const match = /^(.+)-(\d+)$/.exec(id)
    if (match) last.set(match[1], Math.max(last.get(match[1]) || 0, Number(match[2])))
  }
  return team => {
    const key = keys.get(team) || 'ISS'
    const next = (last.get(key) || 0) + 1
    last.set(key, next)
    return key + '-' + next
  }
}
