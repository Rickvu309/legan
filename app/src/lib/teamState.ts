import type { Doc, Team } from '../../../shared/index.ts'
import { available } from './available.ts'
import type { AppState } from './store.ts'

type TeamAccessFields = Pick<Team, 'access' | 'archived' | 'joined'>

export const privateTeam = (team: { access?: string | undefined }): boolean => team.access === 'invite' || team.access === 'private'
export const teamVisibility = (team: { access?: string | undefined }): 'Private' | 'Workspace' => privateTeam(team) ? 'Private' : 'Workspace'
export const availableTeam = (team: TeamAccessFields): boolean => !team.archived && (!privateTeam(team) || team.joined)

export function canInvite(state: Pick<AppState, 'people' | 'session' | 'settings'>): boolean {
  if (!available('members')) return false
  const me = state.people.find(p => p.id === state.session.me)
  return me?.role === 'Admin' || (state.settings.security.invite === 'Members' && me?.role === 'Member')
}

export const withoutPlace = ({ visibility, pinnedToTeam }: Pick<Doc, 'visibility' | 'pinnedToTeam'>) => ({ project: undefined, team: undefined, visibility: visibility === 'Only you' ? visibility : 'Restricted', ...(pinnedToTeam && { pinnedToTeam: null }) })
