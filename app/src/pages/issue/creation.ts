import { slugText } from '../../lib/address.ts'
import { availableTeam } from '../../lib/teamState.ts'
import type { AppState } from '../../lib/store.ts'
import type { Issue, SavedIssueView, SavedView } from '../../../../shared/index.ts'

type Where = { path: string; query: Record<string, string> }

type Options = { project?: string | null; team?: string | null; [field: string]: unknown }

export function issueDefaults<O extends Options>(state: AppState, { path, query }: Where, options: O = {} as O) {
  const [, section, id, child] = path.split('/')
  const view = (section === 'view' && state.savedViews.find((v: SavedView): v is SavedIssueView => v.id === id && 'spec' in v && !!v.spec)) || undefined
  const team = section === 'team' ? id : view?.team
  const teamIssues = (section === 'team' && child === 'issues') || view?.team
  const assigned = section === 'issues' || (view && !team)
  const layout = query['view'] || state.issuesList?.prefs?.[view ? 'view:' + id : 'team:' + team]?.view || view?.prefs?.view
  const tab = query['tab'] || view?.tab || (assigned ? 'assigned' : layout === 'board' ? 'active' : 'all')
  const teams = state.teams.filter(availableTeam)
  const project = state.projects.find(p => teams.some(t => t.id === p.team) && p.id === (options.project ?? (section === 'project' ? id : null)))
  const issue = (section === 'issue' && state.issues.find(i => i.id === id)) || undefined
  const person = (section === 'person' && state.people.find(p => p.id === id)) || undefined
  const preferred = options.team || project?.team || team || issue?.team
  const solo = state.people.length === 1 && state.people[0]!.id === state.session.me
  return {
    assignee: assigned && tab === 'assigned' ? state.session.me : person?.id || (solo ? state.session.me : null),
    status: teamIssues && tab === 'active' ? 'todo' : 'backlog',
    ...options,
    project: project?.id || null,
    team: teams.find(t => t.id === preferred)?.id || teams.find(t => t.joined)?.id || teams[0]?.id,
  }
}

export const subIssueDefaults = ({ id, team, project }: Pick<Issue, 'id' | 'team' | 'project'>) => ({ parent: id, team, project })

const freshId = (name: string, taken: readonly { id: string }[], word: string): string => {
  const base = slugText(name).slice(0, 100).replace(/-$/, '') || word
  let id = base, n = 2
  while (taken.some(r => r.id === id)) id = base + '-' + n++
  return id
}

export const labelId = (name: string, labels: readonly { id: string }[]): string => freshId(name, labels, 'label')
export const projectId = (name: string, projects: readonly { id: string }[]): string => freshId(name, projects, 'project')

export function branchName(first: string | undefined, id: string, title: string): string {
  const words = slugText(title).slice(0, 40).replace(/-+$/, '')
  return `${slugText(first ?? '') || 'me'}/${id.toLowerCase()}${words && '-' + words}`
}
