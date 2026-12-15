import { availableTeam } from '../org/teamState.js'

// Apply the same defaults to the header, the sidebar, C and the command menu.
// Explicit choices such as an unassigned column take precedence over the view.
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
  return {
    assignee: assigned && tab === 'assigned' ? state.session.me : person?.id || null,
    status: teamIssues && tab === 'active' ? 'todo' : 'backlog',
    ...options,
    project: project?.id || null,
    team: teams.find(t => t.id === preferred)?.id || teams.find(t => t.joined)?.id || teams[0]?.id,
  }
}
