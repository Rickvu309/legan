import type { ComputerAudienceFacts } from '../../../../shared/index.ts'
import { activeTeamIncludes } from '../workspace/index.ts'

type ComputerAudience = { owner: string; audience?: ComputerAudienceFacts }
type WorkView = { name: unknown; status: unknown; commands: unknown; agents: { id: string; name: unknown; models: unknown }[] }

export function mayUseComputer({ owner, audience }: ComputerAudience, starter: string): boolean {
  if (!audience) return owner === starter
  if (audience.kind === 'person' && owner !== starter) return false
  const role = audience.roles[starter]
  if (role !== 'Owner' && role !== 'Admin' && role !== 'Member') return false
  return audience.kind !== 'team' || activeTeamIncludes(audience.workspace, audience.team, starter)
}

export function mayUseComputerSql(computer: string, starter: string): string {
  return `machines_may_use(${computer}.audience, ${computer}.audience_team, coalesce(${computer}.owner_id, ${computer}.account_id), ${computer}.account_id, ${starter})`
}

export function audienceFactsSql(computer: string, workspace = `${computer}.account_id`): string {
  const owner = `coalesce(${computer}.owner_id, ${computer}.account_id)`
  return `machines_audience_facts(${computer}.account_id, ${owner}, ${computer}.audience, ${computer}.audience_team, (select identity_workspace_roles(${workspace}))) as audience_facts`
}

export function workView(data: Readonly<Record<string, unknown>>): WorkView {
  const { name, status, commands, agents } = data
  const available = Array.isArray(agents) ? agents.flatMap((agent: unknown) => {
    if (!agent || typeof agent !== 'object' || !('id' in agent) || typeof agent.id !== 'string' || 'problem' in agent) return []
    return [{ id: agent.id, name: 'name' in agent ? agent.name : null, models: 'models' in agent ? agent.models : null }]
  }) : []
  return { name, status, commands, agents: available }
}
