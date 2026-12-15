import { TODAY_DAY, WEEK_END } from '../issue/fields.js'

// Rule IDs survive team and project renames. Choices in the same field are alternatives.
export function viewChoices(kind, teams, projects) {
  const options = kind === 'projects'
    ? [
        ['lead:me', 'I lead'], ['status:active', 'In progress'], ['status:planned', 'Planned'],
        ['health:At risk', 'At risk'], ['health:Off track', 'Off track'],
      ]
    : [
        ['assignee:me', 'Assignee is me'], ['assignee:none', 'No assignee'], ['status:open', 'Not done'],
        ['due:week', 'Due this week'], ['due:before', 'Due before Jan 19'], ['due:january', 'Due in January'], ['review:waiting', 'Review state is Waiting on me'],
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
        if (choices.has('week') && day >= TODAY_DAY && day <= WEEK_END) continue
        if (day != null && ((choices.has('before') && day < 19) || (choices.has('january') && day >= 1 && day <= 31))) continue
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
