import type { ComputerAudienceFacts, PersonRole } from '../../../../shared/index.ts'
import { activeTeamIncludes } from '../workspace/index.ts'

type ComputerAudience = { owner: string; audience?: ComputerAudienceFacts; planPerson?: string | null }
<<<<<<< HEAD
type WorkView = { name: unknown; status: unknown; commands: unknown; agents: { id: string; name: unknown; models: unknown }[] }
=======
type WorkAudience = { kind: 'team' | 'workspace'; teamName: string | null }
type WorkView = { name: unknown; status: unknown; commands: unknown; agents: { id: string; name: unknown; models: unknown }[]; audience?: WorkAudience }

export type ComputerReader = { person: string; role: PersonRole | 'Owner' | null }
export const manageActions = ['share', 'pause', 'limit', 'remove', 'answer'] as const
export type ManageAction = typeof manageActions[number]
export type AudienceChoice = { kind: ComputerAudienceFacts['kind']; team: string | null }
export type AudienceRequest = AudienceChoice & { requestedAt: string }
export type ManagedComputer = { owner: string; kind: AudienceChoice['kind']; requested: boolean }

export function mayManageComputer(computer: ManagedComputer, reader: ComputerReader, what: ManageAction): boolean {
  const manager = reader.role === 'Owner' || reader.role === 'Admin'
  if (!manager && reader.role !== 'Member') return false
  if (what === 'answer') return manager && computer.requested
  const shared = computer.kind !== 'person'
  if (shared && manager) return true
  if (computer.owner !== reader.person) return false
  return !shared || what !== 'limit'
}

export const detailsBelongTo = (computer: Pick<ComputerAudience, 'owner' | 'planPerson'>, person: string): boolean =>
  (computer.planPerson ?? computer.owner) === person
>>>>>>> origin/leg-1132-manage-computers

export type ComputerReader = { person: string; role: PersonRole | 'Owner' | null }
export const manageActions = ['share', 'pause', 'limit', 'remove', 'answer'] as const
export type ManageAction = typeof manageActions[number]
export type AudienceChoice = { kind: ComputerAudienceFacts['kind']; team: string | null }
export type AudienceRequest = AudienceChoice & { requestedAt: string }
export type ManagedComputer = { owner: string; kind: AudienceChoice['kind']; requested: boolean }

export function mayManageComputer(computer: ManagedComputer, reader: ComputerReader, what: ManageAction): boolean {
  const manager = reader.role === 'Owner' || reader.role === 'Admin'
  if (!manager && reader.role !== 'Member') return false
  if (what === 'answer') return manager && computer.requested
  const shared = computer.kind !== 'person'
  if (shared && manager) return true
  if (computer.owner !== reader.person) return false
  return !shared || what !== 'limit'
}

export const detailsBelongTo = (computer: Pick<ComputerAudience, 'owner' | 'planPerson'>, person: string): boolean =>
  (computer.planPerson ?? computer.owner) === person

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

export function workView(data: Readonly<Record<string, unknown>>, scope?: { kind: AudienceChoice['kind']; teamName: string | null }): WorkView {
  const { name, status, commands, agents } = data
  const available = Array.isArray(agents) ? agents.flatMap((agent: unknown) => {
    if (!agent || typeof agent !== 'object' || !('id' in agent) || typeof agent.id !== 'string' || 'problem' in agent) return []
    return [{ id: agent.id, name: 'name' in agent ? agent.name : null, models: 'models' in agent ? agent.models : null }]
  }) : []
  const audience = scope && scope.kind !== 'person' ? { kind: scope.kind, teamName: scope.teamName } : null
  return { name, status, commands, agents: available, ...(audience && { audience }) }
}
