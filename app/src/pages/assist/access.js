import { availableTeam } from '../../lib/teamState.js'
import { available } from '../../lib/available.js'
import { canAgentRead } from '../../lib/issueFields.js'
import { documentRole, documentTeam } from '../workspace/documents/documentState.js'

export function canAssign(s, teamId) {
  const agent = available('agentAccess') ? s.settings.agent : null
  if (agent && !agent.enabled) return false
  const me = s.people.find(p => p.id === s.session.me)
  if (!me || me.role === 'Guest' || (agent?.assigners === 'Admins only' && me.role !== 'Admin')) return false
  if (!teamId) return true
  const team = s.teams.find(t => t.id === teamId)
  return !!team && availableTeam(team) && (!agent || agent.teams.includes(teamId) &&
    (agent.assigners !== 'Team members' || team.members.includes(me.id)))
}

export const agentIssue = (s, issue) => canAssign(s, issue.team) && canAgentRead(issue)

export function agentDocument(s, doc) {
  const team = documentTeam(doc, s.projects)
  return !!documentRole(doc, s.session.me) && canAssign(s, team)
}
