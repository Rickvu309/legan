import { availableTeam } from '../../lib/teamState.ts'
import { available } from '../../lib/available.ts'
import { canAgentRead } from '../../lib/issueFields.ts'
import { documentRole, documentTeam } from '../workspace/documents/documentState.ts'
import type { Doc, Issue } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

type AssignState = Pick<AppState, 'settings' | 'people' | 'session' | 'teams'>

export function canAssign(s: AssignState, teamId?: string | null): boolean {
  const agent = available('agentAccess') ? s.settings.agent : null
  if (agent && !agent.enabled) return false
  const me = s.people.find(p => p.id === s.session.me)
  if (!me || me.role === 'Guest' || (agent?.assigners === 'Admins only' && me.role !== 'Admin')) return false
  if (!teamId) return true
  const team = s.teams.find(t => t.id === teamId)
  return !!team && availableTeam(team) && (!agent || agent.teams.includes(teamId) &&
    (agent.assigners !== 'Team members' || team.members.includes(me.id)))
}

export const agentIssue = (s: AssignState, issue: Pick<Issue, 'team' | 'importedPrivate' | 'project'>): boolean => canAssign(s, issue.team) && canAgentRead(issue)

export function agentDocument(s: AssignState & Pick<AppState, 'projects'>, doc: Doc): boolean {
  const team = documentTeam(doc, s.projects)
  return !!documentRole(doc, s.session.me) && canAssign(s, team)
}

type Readable = Parameters<typeof documentRole>[0]

export const readableDocuments = <D extends Readable>(documents: readonly D[], me: string | null | undefined): D[] => documents.filter(doc => documentRole(doc, me))
