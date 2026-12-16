export const canAgentRead = issue => !issue.importedPrivate || !!issue.project

// The demo calendar and its filters use the same reference day, Jan 13 2027.
export const TODAY_DAY = 13
export const WEEK_END = 17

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
  // An agent session whose latest run is still going means Legan is working on the issue.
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
  const label = `${MON[m - 1]} ${d}` + (y !== 2027 ? `, ${y}` : '')
  return { due: label, dueFull: `${label}, 9:00 AM ICT`, dueSort: (y - 2027) * 372 + (m - 1) * 31 + d, dueDate: iso }
}

// Allocate from each team's high water mark once, including for multi-team imports.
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
