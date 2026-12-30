import type { Team } from '../../../../shared/index.ts'
import { teamVisibility } from '../../lib/teamState.ts'

type Given = Pick<Team, 'id'> & Partial<Pick<Team, 'archived' | 'joined' | 'members'>> & { access?: string }

export const closedTeam = <T extends Given>(teams: readonly T[], id: string | undefined): T | null =>
  teams.find(team => team.id === id && !team.archived && teamVisibility(team) === 'Private' && !team.members) ?? null
