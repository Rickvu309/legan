import type { ComputerAudienceFacts } from '../../../../shared/index.ts'
import { activeTeamIncludes } from '../workspace/index.ts'

type ComputerAudience = { owner: string; audience?: ComputerAudienceFacts }

export function mayUseComputer({ owner, audience }: ComputerAudience, starter: string): boolean {
  if (!audience) return owner === starter
  const role = audience.roles[starter]
  if (role !== 'Owner' && role !== 'Admin' && role !== 'Member') return false
  if (audience.kind === 'person') return owner === starter
  if (audience.kind === 'workspace') return true
  return activeTeamIncludes(audience.workspace, audience.team, starter)
}

export function mayUseComputerSql(computer: string, starter: string): string {
  return `machines_may_use(${computer}.audience, ${computer}.audience_team, coalesce(${computer}.owner_id, ${computer}.account_id), ${computer}.account_id, ${starter})`
}

export function audienceFactsSql(computer: string): string {
  const owner = `coalesce(${computer}.owner_id, ${computer}.account_id)`
  return `machines_audience_facts(${computer}.account_id, ${owner}, ${computer}.audience, ${computer}.audience_team) as audience_facts`
}
