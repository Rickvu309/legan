import { HttpError, type AccountId } from '../../platform/index.ts'
import { activeTeamIncludes } from '../workspace/index.ts'
import { manageActions, mayManageComputer, type AudienceChoice, type AudienceRequest, type ComputerReader, type ManageAction } from './audience.ts'
import { sharingBlock, sharingSourceReady, sharingSourcesSql, type SharedComputer, type SharingSource } from './shared.ts'

export type AudienceRow = {
  owner: AccountId
  audience: AudienceChoice['kind']
  audience_team: string | null
  audience_request: string | null
  audience_requested_at: Date | null
  plan_person_id: AccountId | null
}

export type PageRow = AudienceRow & {
  reader_role: ComputerReader['role']
  share_sources: SharingSource[]
  collaboration: boolean
  audience_team_name: string | null
  request_team_name: string | null
<<<<<<< HEAD
=======
  sees_audience_team: boolean
  sees_request_team: boolean
>>>>>>> origin/leg-1132-manage-computers
}
export type AudienceChange = AudienceChoice | { yes: boolean; requestedAt: string }

export const AUDIENCE_COLUMNS = 'audience, audience_team, audience_request, audience_requested_at, plan_person_id'
export const privatePersonSql = (c: string) => `coalesce(${c}.plan_person_id, ${c}.owner_id, ${c}.account_id)`
export const collaborationSql = (workspace: string) => `(select identity_workspace_roles(${workspace}) <> jsonb_build_object(${workspace}::text, 'Owner'))`
export const managedColumns = (workspace: string, person: string, collaboration: string) =>
  `${AUDIENCE_COLUMNS}, (select identity_member_role(${workspace}, ${person})) as reader_role, ${collaboration} as collaboration,
   case when c.audience_team is not null then workspace_record_data(${workspace}, 'teams', c.audience_team)->>'name' end as audience_team_name,
   case when c.audience_request <> '' then workspace_record_data(${workspace}, 'teams', c.audience_request)->>'name' end as request_team_name,
<<<<<<< HEAD
=======
   case when c.audience_team is not null then workspace_active_team_includes(${workspace}, c.audience_team, ${person}) is true else false end as sees_audience_team,
   case when c.audience_request <> '' then workspace_active_team_includes(${workspace}, c.audience_request, ${person}) is true else false end as sees_request_team,
>>>>>>> origin/leg-1132-manage-computers
   case when ${collaboration} or c.audience <> 'person' or c.audience_request is not null
        then ${sharingSourcesSql('c.id')} else '{}'::jsonb[] end as share_sources`

export const gone = () => new HttpError(404, 'not_found', 'Nothing is here.')
const KEEPS_SHARING = { code: 'computer_stays_shared', text: 'This computer stays shared. Remove it and connect it again to use it for one person.' }
export const staysShared = () => new HttpError(422, KEEPS_SHARING.code, KEEPS_SHARING.text)

const managed = (row: AudienceRow) => ({ owner: row.owner, kind: row.audience, requested: row.audience_request !== null })

export function sharingRequest(row: AudienceRow): AudienceRequest | null {
  if (!row.audience_requested_at || row.audience_request === null) return null
  return { kind: row.audience_request ? 'team' : 'workspace', team: row.audience_request || null, requestedAt: row.audience_requested_at.toISOString() }
}

export function managementView(row: PageRow, computer: SharedComputer & { pausedAt?: unknown; atOnce?: unknown }, person: AccountId, addresses: boolean) {
  if (!row.collaboration && row.audience === 'person' && row.audience_request === null) return
  const reader = { person, role: row.reader_role }
  const may = Object.fromEntries(manageActions.map(action => [action, mayManageComputer(managed(row), reader, action)]))
  if (!Object.values(may).some(Boolean)) return
  const block = may['share'] || may['answer'] ? sharingBlock(computer, addresses, row.share_sources) : null
  const request = sharingRequest(row)
<<<<<<< HEAD
  return {
    audience: { kind: row.audience, team: row.audience_team, teamName: row.audience_team_name },
    may,
    connectedBy: row.plan_person_id === null ? row.owner : null,
    shareRequest: request && { ...request, teamName: row.request_team_name },
=======
  const manager = reader.role === 'Owner' || reader.role === 'Admin'
  const seesAudience = manager || row.sees_audience_team
  const seesRequest = manager || row.sees_request_team
  return {
    audience: { kind: row.audience, team: seesAudience ? row.audience_team : null, teamName: seesAudience ? row.audience_team_name : null },
    may,
    connectedBy: row.plan_person_id === null ? row.owner : null,
    shareRequest: request && { ...request, team: seesRequest ? request.team : null, teamName: seesRequest ? row.request_team_name : null },
>>>>>>> origin/leg-1132-manage-computers
    shareBlock: block && { code: block.reason, text: block.text },
    ...(may['share'] && {
      mayMakePersonal: row.plan_person_id === null && row.owner === person,
      shareMode: reader.role === 'Member' ? (row.audience === 'person' ? 'request' : null) : 'set',
    }),
    ...(row.plan_person_id && { keepsSharing: KEEPS_SHARING }),
    ...(row.audience !== 'person' && { pausedAt: computer.pausedAt ?? null, atOnce: computer.atOnce ?? null }),
    ...(may['share'] || may['answer'] ? { shareSources: row.share_sources.map(source => ({ agent: source.agent, kind: source.kind, ready: sharingSourceReady(source) })) } : {}),
  }
}

export function checkManagement(row: AudienceRow, reader: ComputerReader, action: ManageAction) {
  if (!mayManageComputer(managed(row), reader, action)) throw gone()
}

<<<<<<< HEAD
export function checkShareTeam(workspace: AccountId, data: Record<string, unknown> | null, member: AccountId | null) {
  if (!data || data['archived'] === true) throw new HttpError(422, 'team_unavailable', 'Choose a team that is open in this workspace.')
=======
export function checkShareTeam(workspace: AccountId, data: Record<string, unknown> | null, member: AccountId | null, canNameTeam = member === null) {
  if (canNameTeam && (!data || data['archived'] === true)) throw new HttpError(422, 'team_unavailable', 'Choose a team that is open in this workspace.')
>>>>>>> origin/leg-1132-manage-computers
  if (member && !activeTeamIncludes(workspace, data, member)) throw new HttpError(422, 'team_not_yours', 'A Member can only ask to share a computer with a team they are on.')
}
