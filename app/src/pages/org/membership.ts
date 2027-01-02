import type { Person, Team, Project } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { teamVisibility } from '../../lib/teamState.ts'

type Role = 'Owner' | 'Admin' | 'Member' | undefined

export function canInvite(state: Pick<AppState, 'people' | 'session' | 'settings' | 'workspaceInvites' | 'workspace'>): boolean {
  if (!available('invites', state)) return false
  if (state.workspaceInvites !== undefined) return state.workspace.role === 'Owner' || state.workspace.role === 'Admin'
  const me = state.people.find(p => p.id === state.session.me)
  return me?.role === 'Admin' || (state.settings.security.invite === 'Members' && me?.role === 'Member')
}

export function memberAction(role: Role, me: string, person: string) {
  if (!role || person === 'mv' || (person === me && role === 'Owner')) return 'none'
  if (person === me) return 'leave'
  return role === 'Member' ? 'none' : 'manage'
}

export function leavingBehind(person: string, teams: Pick<Team, 'name' | 'lead' | 'access' | 'members'>[], projects: Pick<Project, 'name' | 'lead'>[]) {
  return {
    teams: teams.filter(t => t.lead === person).map(t => t.name),
    projects: projects.filter(p => p.lead === person).map(p => p.name),
    empty: teams.filter(t => teamVisibility(t) === 'Private' && t.members?.includes(person) && t.members.every(id => id === person)).map(t => t.name),
  }
}

export function membershipError(error: unknown) {
  const status = error && typeof error === 'object' && 'status' in error && error.status
  const code = error && typeof error === 'object' && 'code' in error && error.code
  if (code === 'factory_closed') return 'Members of this workspace can’t have Factory yet.'
  if (code === 'factory_for_members') return 'The Owner and Admins always have Factory.'
  if (status === 403) return 'You can’t make this change.'
  if (status === 404) return 'Member not found. Reload the page.'
  if (status === 412) return 'Their profile changed. Check and try again.'
  if (status === 503) return 'Nothing changed. Try again.'
  return 'Couldn’t confirm the change. Reload to check.'
}

export function memberContact(p: Pick<Person, 'name' | 'username' | 'email'> & { title?: string }) {
  const email = p.email ?? ''
  return {
    detail: p.username ?? email.split('@')[0] ?? '',
    matches: (t: string) => !t || p.name.toLowerCase().includes(t) || email.toLowerCase().includes(t) || (p.username || '').includes(t),
    email,
    profile: [p.title, email].filter(Boolean).join(', '),
    canCopy: !!email,
  }
}

export function hasMemberAddress(people: readonly Pick<Person, 'email'>[], email: string) {
  return people.some(p => p.email?.toLowerCase() === email)
}

const ROLE_WORDS: Record<string, string> = {
  Owner: 'Owns the workspace. Only the Owner changes workspace settings.',
  Admin: 'Can invite people, change roles, remove members and manage teams.',
  Member: 'Can work in open teams and in the teams they are on.',
  Guest: 'Sees only projects they are a member of, with their issues, and documents shared with them.',
}

export const roleWords = (role: string): string | undefined => ROLE_WORDS[role]
