import type { Team } from '../../../../shared/index.ts'
import { confirmDialog, toast } from '../../design-system/index.ts'
import { getState, patch } from '../../lib/store.ts'
import { teamRights } from '../../lib/teamState.ts'
import { whenSaved } from '../../lib/saved/saved.ts'

export const staysOpen = 'Projects without a team stay open to everyone in the workspace.'

export function changeVisibility(team: Team, value: string) {
  const change = () => {
    const s = getState()
    const current = s.teams.find(t => t.id === team.id)
    if (!current) return
    const rights = teamRights(current, s.session.me, s.workspace.role)
    const changes = value === 'Private' ? rights.privacy : { access: 'open' as const }
    if (!rights.manage || !changes) return
    whenSaved(() => patch('teams', team.id, changes), () => toast(value === 'Private' ? 'Team is now private' : 'Team is visible to everyone'))
  }
  const s = getState()
  if (value !== 'Private' || s.workspaceInvites === undefined) return change()
  const joins = teamRights(team, s.session.me, s.workspace.role).privacy?.joined
  return confirmDialog({
    title: 'Make ' + team.name + ' private?', confirm: 'Make private', width: 520,
    body: (joins ? 'You’ll join this team. ' : '') + 'Only its members can open its issues and projects. ' + staysOpen,
    onConfirm: change,
  })
}
