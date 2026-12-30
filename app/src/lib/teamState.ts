import type { Team } from '../../../shared/index.ts'
import { available } from './available.ts'
import type { AppState } from './store.ts'

type TeamAccessFields = Pick<Team, 'access' | 'archived' | 'joined'>

export const privateTeam = (team: { access?: string | undefined }): boolean => team.access === 'invite' || team.access === 'private'
export const teamVisibility = (team: { access?: string | undefined }): 'Private' | 'Workspace' => privateTeam(team) ? 'Private' : 'Workspace'
export const availableTeam = (team: TeamAccessFields): boolean => !team.archived && (!privateTeam(team) || team.joined)

export function canInvite(state: Pick<AppState, 'people' | 'session' | 'settings' | 'workspaceInvites' | 'workspace'>): boolean {
  if (!available('invites', state)) return false
  if (state.workspaceInvites !== undefined) return state.workspace.role === 'Owner' || state.workspace.role === 'Admin'
  const me = state.people.find(p => p.id === state.session.me)
  return me?.role === 'Admin' || (state.settings.security.invite === 'Members' && me?.role === 'Member')
}

type TeamDetails = Partial<Pick<Team, 'members' | 'lead' | 'joined' | 'archived'>> & { access?: string }

export function teamRights(team: TeamDetails, me: string, role: AppState['workspace']['role']) {
  const closed = privateTeam(team)
  const inside = team.lead === me || !!team.members?.includes(me)
  const owner = role === 'Owner'
  const manage = !!team.members && (!role || team.lead === me || (closed ? inside && (owner || !team.lead) : owner || role === 'Admin'))
  const membership = (id: string) => {
    if (team.archived || team.lead === id) return false
    if (!team.members) return closed && owner && id === me && !team.joined
    if (closed && !inside && role) return owner && id === me
    if (closed && !team.lead && team.members.length === 1 && team.members.includes(id)) return false
    return manage || id === me
  }
  return { manage, membership }
}
