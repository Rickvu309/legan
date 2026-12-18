import { available } from '../../lib/available.js'
import { todayDay, todayISO, weekEnd } from '../../lib/issueFields.js'

const DEMO_DUE = [['due:before', 'Due before Jan 19'], ['due:january', 'Due in January']]
const SAVED_DEMO_DUE = [['due:before', 'Due before Jan 19, 2027'], ['due:january', 'Due in January 2027']]
const REAL_DUE = [['due:overdue', 'Overdue'], ['due:month', 'Due this month']]

export function viewChoices(kind, teams, projects, { saved = false } = {}) {
  const demo = available('demoCalendar')
  const due = demo ? DEMO_DUE : saved ? [...REAL_DUE, ...SAVED_DEMO_DUE] : REAL_DUE
  const options = kind === 'projects'
    ? [
        ['lead:me', 'I lead'], ['status:active', 'In progress'], ['status:planned', 'Planned'],
        ['health:At risk', 'At risk'], ['health:Off track', 'Off track'],
      ]
    : [
        ['assignee:me', 'Assignee is me'], ['assignee:none', 'No assignee'], ['status:open', 'Not done'],
        ['due:week', 'Due this week'], ...due, ...(available('reviews') ? [['review:waiting', 'Review state is Waiting on me']] : []),
        ...projects.map(p => ['project:' + p.id, 'Project is ' + p.name]),
      ]
  return [...options, ...teams.map(t => ['team:' + t.id, 'Team is ' + t.name]), ['group:owner', 'Grouped by owner']]
}

export function matchingRows(rows, rules, me, isWaiting) {
  const values = new Map()
  for (const rule of rules) {
    const [field, value] = rule.split(':')
    if (field === 'group') continue
    if (!values.has(field)) values.set(field, new Set())
    values.get(field).add(value)
  }
  return rows.filter(row => {
    for (const [field, choices] of values) {
      if (field === 'due') {
        const day = row.dueSort
        const now = todayDay()
        const monthStart = now - Number(todayISO().slice(8)) + 1
        if (choices.has('week') && day >= now && day <= weekEnd()) continue
        if (day != null && ((choices.has('before') && day < 19) || (choices.has('january') && day >= 1 && day <= 31))) continue
        if (day != null && ((choices.has('overdue') && day < now && !['done', 'canceled'].includes(row.status)) || (choices.has('month') && day >= monthStart && day < monthStart + 31))) continue
      } else if (field === 'review') {
        if (choices.has('waiting') && isWaiting(row)) continue
      } else if (field === 'status' && choices.has('open')) {
        if (!['done', 'canceled'].includes(row.status)) continue
      } else if (choices.has(row[field] ?? 'none') || (choices.has('me') && row[field] === me)) continue
      return false
    }
    return true
  })
}
