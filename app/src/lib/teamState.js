import { available } from './available.js'

export const privateTeam = team => team.access === 'invite' || team.access === 'private'
export const teamVisibility = team => privateTeam(team) ? 'Private' : 'Workspace'
export const availableTeam = team => !team.archived && (!privateTeam(team) || team.joined)

export function canInvite(state) {
  if (!available('members')) return false
  const me = state.people.find(p => p.id === state.session.me)
  return me?.role === 'Admin' || (state.settings.security.invite === 'Members' && me?.role === 'Member')
}
