import { slugText } from '../../lib/address.ts'
import { availableTeam } from '../../lib/teamState.ts'

export function issueDefaults(state, { path, query }, options = {}) {
  const [, section, id, child] = path.split('/')
  const view = section === 'view' && state.savedViews.find(v => v.id === id && v.spec)
  const team = section === 'team' ? id : view?.team
  const teamIssues = (section === 'team' && child === 'issues') || view?.team
  const assigned = section === 'issues' || (view && !team)
  const layout = query.view || state.issuesList?.prefs?.[view ? 'view:' + id : 'team:' + team]?.view || view?.prefs?.view
  const tab = query.tab || view?.tab || (assigned ? 'assigned' : layout === 'board' ? 'active' : 'all')
  const teams = state.teams.filter(availableTeam)
  const project = state.projects.find(p => teams.some(t => t.id === p.team) && p.id === (options.project ?? (section === 'project' ? id : null)))
  const issue = section === 'issue' && state.issues.find(i => i.id === id)
  const person = section === 'person' && state.people.find(p => p.id === id)
  const preferred = options.team || project?.team || team || issue?.team
  const solo = state.people.length === 1 && state.people[0].id === state.session.me
  return {
    assignee: assigned && tab === 'assigned' ? state.session.me : person?.id || (solo ? state.session.me : null),
    status: teamIssues && tab === 'active' ? 'todo' : 'backlog',
    ...options,
    project: project?.id || null,
    team: teams.find(t => t.id === preferred)?.id || teams.find(t => t.joined)?.id || teams[0]?.id,
  }
}

const freshId = (name, taken, word) => {
  const base = slugText(name) || word
  let id = base, n = 2
  while (taken.some(r => r.id === id)) id = base + '-' + n++
  return id
}

export const labelId = (name, labels) => freshId(name, labels, 'label')
export const projectId = (name, projects) => freshId(name, projects, 'project')
